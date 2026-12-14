/**
 * Sprint 9 — cliente HTTP da API de integração do Solo App.
 * Env: SOLOAPP_URL (ex.: https://soloapp.com.br) e SOLOAPP_API_TOKEN (= SOLO_PRO_API_TOKEN do Solo App).
 */
import type { ImportPayload } from "./soloapp-payload";
import type { InventoryPlant } from "./migracao-sync";

export type InventoryResult = { generatedAt: string; plants: InventoryPlant[]; errors: { provider: string; message: string }[] };

export type ImportResult = {
  clientId: string;
  clientCreated: boolean;
  plantId: string;
  inverterIds: string[];
  consumerUnitId: string | null;
  faturapi: "connected" | "credentials_updated" | "already_connected" | "skipped" | "error";
  faturapiError?: string;
  backfill: Record<string, "queued" | "unsupported">;
};

export class SoloAppError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
    this.name = "SoloAppError";
  }
}

type Options = { baseUrl: string; token: string; fetchImpl?: typeof fetch };

export function createSoloAppClient({ baseUrl, token, fetchImpl = fetch }: Options) {
  if (!baseUrl || !token) throw new Error("SOLOAPP_URL e SOLOAPP_API_TOKEN precisam estar configurados");
  const root = baseUrl.replace(/\/+$/, "");

  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetchImpl(`${root}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers as Record<string, string> | undefined) },
    });
    const body = (await res.json().catch(() => null)) as { message?: string; details?: unknown; issues?: unknown } | null;
    if (!res.ok) throw new SoloAppError(res.status, body?.message ?? `Solo App respondeu ${res.status}`, body?.details ?? body?.issues);
    return body as T;
  }

  return {
    fetchProviderPlants: (opts: { force?: boolean } = {}) =>
      call<InventoryResult>(`/api/integration/provider-plants${opts.force ? "?force=1" : ""}`),
    importClient: (payload: ImportPayload) =>
      call<ImportResult>("/api/integration/clients/import", { method: "POST", body: JSON.stringify(payload) }),
  };
}

export function soloAppFromEnv() {
  return createSoloAppClient({ baseUrl: process.env.SOLOAPP_URL ?? "", token: process.env.SOLOAPP_API_TOKEN ?? "" });
}
