import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { OAuth2Client } from "google-auth-library";
import { and, eq, gt } from "drizzle-orm";
import { db, homologacaoGmailSettingsTable } from "@workspace/db";
import { getPortalUrl } from "./messaging";

const SETTINGS_ID = 1;
const OAUTH_SCOPES = ["https://www.googleapis.com/auth/gmail.readonly"];
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

export interface GmailConnectionStatus {
  connected: boolean;
  connectedEmail: string | null;
  senderAddress: string;
  syncEnabled: boolean;
  lastSyncAt: string | null;
  lastSyncStatus: string;
  lastSyncError: string | null;
  oauthConfigured: boolean;
  callbackUri: string;
}

function getOAuthCredentials() {
  const clientId = process.env.GMAIL_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GMAIL_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("Configure o ID e o segredo OAuth do Gmail nos Secrets do Replit.");
  }
  return { clientId, clientSecret };
}

export function getGmailOAuthCallbackUri(): string {
  const explicitUri = process.env.GMAIL_OAUTH_REDIRECT_URI?.trim();
  if (explicitUri) return explicitUri;
  return `${getPortalUrl()}/api/internal/homologacao/gmail/callback`;
}

function createOAuthClient(redirectUri = getGmailOAuthCallbackUri()): OAuth2Client {
  const { clientId, clientSecret } = getOAuthCredentials();
  return new OAuth2Client(clientId, clientSecret, redirectUri);
}

function deriveEncryptionKey(): Buffer {
  const sessionSecret = process.env.SESSION_SECRET;
  if (!sessionSecret) throw new Error("A chave do servidor não está configurada.");
  return createHmac("sha256", sessionSecret)
    .update("solo-homologacao-gmail-refresh-token:v1")
    .digest();
}

function encryptRefreshToken(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

function decryptRefreshToken(input: {
  ciphertext: string | null;
  iv: string | null;
  tag: string | null;
}): string {
  if (!input.ciphertext || !input.iv || !input.tag) {
    throw new Error("A conexão Gmail precisa ser refeita.");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    deriveEncryptionKey(),
    Buffer.from(input.iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(input.tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(input.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

function hashOAuthState(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export async function getOrCreateGmailSettings() {
  let [settings] = await db
    .select()
    .from(homologacaoGmailSettingsTable)
    .where(eq(homologacaoGmailSettingsTable.id, SETTINGS_ID))
    .limit(1);
  if (settings) return settings;
  await db.insert(homologacaoGmailSettingsTable)
    .values({ id: SETTINGS_ID })
    .onConflictDoNothing();
  [settings] = await db
    .select()
    .from(homologacaoGmailSettingsTable)
    .where(eq(homologacaoGmailSettingsTable.id, SETTINGS_ID))
    .limit(1);
  if (!settings) throw new Error("Não foi possível preparar a conexão Gmail.");
  return settings;
}

export function getGmailConnectionStatus(settings: Awaited<ReturnType<typeof getOrCreateGmailSettings>>): GmailConnectionStatus {
  return {
    connected: Boolean(settings.connectedEmail && settings.refreshTokenCiphertext),
    connectedEmail: settings.connectedEmail,
    senderAddress: settings.senderAddress,
    syncEnabled: settings.syncEnabled,
    lastSyncAt: settings.lastSyncAt?.toISOString() ?? null,
    lastSyncStatus: settings.lastSyncStatus,
    lastSyncError: settings.lastSyncError,
    oauthConfigured: Boolean(process.env.GMAIL_OAUTH_CLIENT_ID && process.env.GMAIL_OAUTH_CLIENT_SECRET),
    callbackUri: getGmailOAuthCallbackUri(),
  };
}

export async function createGmailAuthorizationUrl(): Promise<string> {
  const settings = await getOrCreateGmailSettings();
  const state = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + OAUTH_STATE_TTL_MS);
  await db.update(homologacaoGmailSettingsTable)
    .set({
      oauthStateHash: hashOAuthState(state),
      oauthStateExpiresAt: expiresAt,
      updatedAt: new Date(),
    })
    .where(eq(homologacaoGmailSettingsTable.id, settings.id));
  return createOAuthClient().generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: true,
    scope: OAUTH_SCOPES,
    state,
  });
}

export async function clearGmailOAuthState(): Promise<void> {
  await db.update(homologacaoGmailSettingsTable)
    .set({ oauthStateHash: null, oauthStateExpiresAt: null, updatedAt: new Date() })
    .where(eq(homologacaoGmailSettingsTable.id, SETTINGS_ID));
}

async function fetchGoogleJson<T>(url: string, accessToken: string): Promise<T> {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error(`O Google recusou a solicitação (${response.status}).`);
  }
  return await response.json() as T;
}

export async function completeGmailAuthorization(code: string, state: string): Promise<string> {
  const now = new Date();
  const stateHash = hashOAuthState(state);
  const [claim] = await db.update(homologacaoGmailSettingsTable)
    .set({ oauthStateHash: null, oauthStateExpiresAt: null, updatedAt: now })
    .where(and(
      eq(homologacaoGmailSettingsTable.id, SETTINGS_ID),
      eq(homologacaoGmailSettingsTable.oauthStateHash, stateHash),
      gt(homologacaoGmailSettingsTable.oauthStateExpiresAt, now),
    ))
    .returning({ id: homologacaoGmailSettingsTable.id });
  if (!claim) throw new Error("A autorização expirou ou já foi usada. Inicie a conexão novamente.");

  const client = createOAuthClient();
  const { tokens } = await client.getToken(code);
  if (!tokens.access_token) throw new Error("O Google não retornou um token de acesso.");
  client.setCredentials(tokens);
  const profile = await fetchGoogleJson<{ emailAddress?: string }>(
    "https://gmail.googleapis.com/gmail/v1/users/me/profile",
    tokens.access_token,
  );
  const connectedEmail = profile.emailAddress?.trim().toLowerCase();
  if (!connectedEmail) throw new Error("O Google não informou qual caixa Gmail foi autorizada.");

  const [current] = await db.select()
    .from(homologacaoGmailSettingsTable)
    .where(eq(homologacaoGmailSettingsTable.id, SETTINGS_ID))
    .limit(1);
  const refreshToken = tokens.refresh_token
    ?? (current?.connectedEmail === connectedEmail
      ? decryptRefreshToken({
          ciphertext: current.refreshTokenCiphertext,
          iv: current.refreshTokenIv,
          tag: current.refreshTokenTag,
        })
      : null);
  if (!refreshToken) {
    throw new Error("O Google não forneceu a autorização offline necessária. Remova o acesso antigo e conecte novamente.");
  }
  const encrypted = encryptRefreshToken(refreshToken);
  await db.update(homologacaoGmailSettingsTable)
    .set({
      connectedEmail,
      refreshTokenCiphertext: encrypted.ciphertext,
      refreshTokenIv: encrypted.iv,
      refreshTokenTag: encrypted.tag,
      syncEnabled: true,
      lastSyncAt: now,
      lastSyncStatus: "connected",
      lastSyncError: null,
      updatedAt: now,
    })
    .where(eq(homologacaoGmailSettingsTable.id, SETTINGS_ID));
  return connectedEmail;
}

export async function disconnectGmail(): Promise<void> {
  const settings = await getOrCreateGmailSettings();
  await db.update(homologacaoGmailSettingsTable)
    .set({
      connectedEmail: null,
      refreshTokenCiphertext: null,
      refreshTokenIv: null,
      refreshTokenTag: null,
      oauthStateHash: null,
      oauthStateExpiresAt: null,
      syncEnabled: false,
      lastSyncStatus: "not_connected",
      lastSyncError: null,
      syncLeaseUntil: null,
      updatedAt: new Date(),
    })
    .where(eq(homologacaoGmailSettingsTable.id, settings.id));
}

export async function updateGmailMonitorSettings(input: {
  senderAddress: string;
  syncEnabled: boolean;
}) {
  const settings = await getOrCreateGmailSettings();
  const [updated] = await db.update(homologacaoGmailSettingsTable)
    .set({ ...input, updatedAt: new Date() })
    .where(eq(homologacaoGmailSettingsTable.id, settings.id))
    .returning();
  return updated;
}

export async function getAuthorizedGmailAccessToken(settings: Awaited<ReturnType<typeof getOrCreateGmailSettings>>): Promise<string> {
  if (!settings.connectedEmail || !settings.refreshTokenCiphertext) {
    throw new Error("Conecte uma conta Gmail antes de sincronizar.");
  }
  const client = createOAuthClient();
  client.setCredentials({
    refresh_token: decryptRefreshToken({
      ciphertext: settings.refreshTokenCiphertext,
      iv: settings.refreshTokenIv,
      tag: settings.refreshTokenTag,
    }),
  });
  const { token } = await client.getAccessToken();
  if (!token) throw new Error("Não foi possível renovar o acesso ao Gmail.");
  return token;
}

export async function fetchGmailJson<T>(path: string, accessToken: string): Promise<T> {
  return fetchGoogleJson<T>(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, accessToken);
}
