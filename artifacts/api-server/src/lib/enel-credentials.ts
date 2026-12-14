/**
 * Sprint 9 — senha Enel cifrada no banco do Pro (AES-256-GCM).
 * Chave: ENEL_CREDENTIALS_KEY = 32 bytes em hex (64 caracteres): `openssl rand -hex 32`.
 * Formato guardado: "v1:<iv b64>:<tag b64>:<dados b64>".
 * A senha só existe em claro dentro do payload enviado ao Solo App; nunca em log ou resposta de API.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function key(): Buffer {
  const hex = process.env.ENEL_CREDENTIALS_KEY ?? "";
  const buf = /^[0-9a-fA-F]{64}$/.test(hex) ? Buffer.from(hex, "hex") : null;
  if (!buf) throw new Error("ENEL_CREDENTIALS_KEY ausente ou inválida (precisa de 64 caracteres hex)");
  return buf;
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

export function decryptSecret(stored: string): string {
  const [version, iv, tag, data] = stored.split(":");
  if (version !== "v1" || !iv || !tag || !data) throw new Error("Senha Enel guardada em formato desconhecido");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}

/** Usina como pode sair numa resposta de API: sem a senha cifrada, só se ela existe. */
export function publicPlant<T extends { enelPasswordEnc?: string | null }>(plant: T): Omit<T, "enelPasswordEnc"> & { enelPasswordSet: boolean } {
  const { enelPasswordEnc, ...rest } = plant;
  return { ...rest, enelPasswordSet: Boolean(enelPasswordEnc) };
}
