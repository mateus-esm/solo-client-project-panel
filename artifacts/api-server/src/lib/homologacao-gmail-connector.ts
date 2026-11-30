import { ReplitConnectors } from "@replit/connectors-sdk";
import { eq } from "drizzle-orm";
import { db, homologacaoGmailSettingsTable } from "@workspace/db";

const CONNECTOR_NAME = "google-mail";
const connectors = new ReplitConnectors();

export interface GmailConnectionStatus {
  connected: boolean;
  connectedEmail: string | null;
  senderAddress: string;
  syncEnabled: boolean;
  lastSyncAt: string | null;
  lastSyncStatus: string;
  lastSyncError: string | null;
}

interface GmailProfile {
  emailAddress?: string;
}

async function requestGmailJson<T>(path: string): Promise<T> {
  const response = await connectors.proxy(CONNECTOR_NAME, path, { method: "GET" });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error("A autorização do Gmail não está disponível. Reconecte Gmail nas integrações do Replit.");
    }
    throw new Error(`A consulta ao Gmail falhou (HTTP ${response.status}).`);
  }
  return await response.json() as T;
}

export async function getGmailProfile(): Promise<GmailProfile> {
  const profile = await requestGmailJson<GmailProfile>("/gmail/v1/users/me/profile");
  if (!profile.emailAddress?.trim()) {
    throw new Error("O conector do Replit não informou a conta Gmail autorizada.");
  }
  return profile;
}

export async function getGmailConnectionStatus(
  settings: Awaited<ReturnType<typeof getOrCreateGmailSettings>>,
): Promise<GmailConnectionStatus> {
  let connectedEmail: string | null = null;
  let connectionError: string | null = null;
  try {
    connectedEmail = (await getGmailProfile()).emailAddress!.trim().toLowerCase();
  } catch (error) {
    connectionError = error instanceof Error ? error.message : "Não foi possível acessar o Gmail do Replit.";
  }

  const connected = Boolean(connectedEmail);
  return {
    connected,
    connectedEmail,
    senderAddress: settings.senderAddress,
    syncEnabled: settings.syncEnabled,
    lastSyncAt: settings.lastSyncAt?.toISOString() ?? null,
    lastSyncStatus: connected ? settings.lastSyncStatus : "not_connected",
    lastSyncError: connected ? settings.lastSyncError : connectionError,
  };
}

export async function getOrCreateGmailSettings() {
  let [settings] = await db
    .select()
    .from(homologacaoGmailSettingsTable)
    .where(eq(homologacaoGmailSettingsTable.id, 1))
    .limit(1);
  if (settings) return settings;
  await db.insert(homologacaoGmailSettingsTable)
    .values({ id: 1 })
    .onConflictDoNothing();
  [settings] = await db
    .select()
    .from(homologacaoGmailSettingsTable)
    .where(eq(homologacaoGmailSettingsTable.id, 1))
    .limit(1);
  if (!settings) throw new Error("Não foi possível preparar a conexão Gmail.");
  return settings;
}

export async function fetchGmailJson<T>(path: string): Promise<T> {
  return requestGmailJson<T>(`/gmail/v1/users/me/${path}`);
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
