/**
 * Sprint 9 — monta o payload de POST /api/integration/clients/import do Solo App
 * (espelha ProImportPayloadSchema em Solo-App-V.1-TS/src/backend/integration/import-client.schema.ts).
 *
 * Bloqueia o envio: CPF/CNPJ, e-mail, nenhum inversor confirmado.
 * Só pendente (dá para completar depois): login Enel, nº da instalação, data de ativação, kWp.
 */
import { decryptSecret } from "./enel-credentials";

export type PayloadInput = {
  client: { id: number; name: string; cpfCnpj: string | null; email: string | null; phone: string | null; address: string | null; soloappId: string | null };
  plant: {
    id: number; name: string | null; potenciaInstaladaKwp: number | null; enderecoInstalacao: string | null; city: string | null; state: string | null;
    dataAtivacao: string | null; enelInstallationNumber: string | null; enelLogin: string | null; enelPasswordEnc: string | null;
  };
  /** Casamentos confirmados desta usina (um por usina de provedor). */
  matches: { provider: string; providerPlantId: string; providerName: string | null; kwp: number | null }[];
};

export type ImportPayload = {
  source: { proClientId: string; proPlantId: string };
  client: { name: string; cpfCnpj: string; email: string; phone?: string; address?: string; soloappId?: string };
  plant: { name: string; installedPowerKw?: number; address?: string; city?: string; state?: string; activatedAt?: string };
  inverters: { provider: string; providerId: string; providerPlantId: string; providerPlantName?: string; nominalPowerKw?: number }[];
  consumerUnit?: { installationNumber: string; accountHolder: string; distributor: string };
  enel?: { login: string; password: string; source: "pessoa" | "empresa" };
};

const digits = (s: string | null) => (s ?? "").replace(/\D/g, "");
const cleanEmail = (s: string | null) => (s ?? "").trim().toLowerCase();

export function pendencias(input: PayloadInput): { bloqueantes: string[]; pendentes: string[] } {
  const bloqueantes: string[] = [];
  const pendentes: string[] = [];
  const doc = digits(input.client.cpfCnpj);
  if (doc.length !== 11 && doc.length !== 14) bloqueantes.push("CPF/CNPJ");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail(input.client.email))) bloqueantes.push("E-mail");
  if (!input.matches.length) bloqueantes.push("Inversor confirmado");

  if (!input.plant.enelLogin || !input.plant.enelPasswordEnc) pendentes.push("Login Enel");
  if (!input.plant.enelInstallationNumber) pendentes.push("Nº da instalação");
  if (!isoDate(input.plant.dataAtivacao)) pendentes.push("Data de ativação");
  if (!input.plant.potenciaInstaladaKwp) pendentes.push("kWp");
  return { bloqueantes, pendentes };
}

export function buildImportPayload(input: PayloadInput): ImportPayload {
  const { bloqueantes } = pendencias(input);
  if (bloqueantes.length) throw new Error(`Falta para enviar: ${bloqueantes.join(", ")}`);
  const { client, plant } = input;
  const doc = digits(client.cpfCnpj);

  const payload: ImportPayload = {
    source: { proClientId: String(client.id), proPlantId: String(plant.id) },
    client: compact({ name: client.name.trim(), cpfCnpj: doc, email: cleanEmail(client.email), phone: client.phone ?? undefined, address: client.address ?? undefined, soloappId: client.soloappId ?? undefined }),
    plant: compact({
      name: plant.name?.trim() || client.name.trim(),
      installedPowerKw: plant.potenciaInstaladaKwp ?? undefined,
      address: plant.enderecoInstalacao ?? undefined,
      city: plant.city ?? undefined,
      state: plant.state ?? undefined,
      activatedAt: isoDate(plant.dataAtivacao) ?? undefined,
    }),
    inverters: input.matches.map((m) =>
      // O id da usina no inventário é o mesmo que o cadastro manual do Solo App usa como providerId.
      compact({ provider: m.provider, providerId: m.providerPlantId, providerPlantId: m.providerPlantId, providerPlantName: m.providerName ?? undefined, nominalPowerKw: m.kwp ?? undefined }),
    ),
  };
  if (plant.enelInstallationNumber) {
    payload.consumerUnit = { installationNumber: plant.enelInstallationNumber.trim(), accountHolder: client.name.trim(), distributor: "Enel CE" };
  }
  if (plant.enelLogin && plant.enelPasswordEnc) {
    payload.enel = { login: plant.enelLogin.trim(), password: decryptSecret(plant.enelPasswordEnc), source: doc.length === 14 ? "empresa" : "pessoa" };
  }
  return payload;
}

/** "17/02/2024" ou "2024-02-17..." → "2024-02-17"; o resto → null. */
export function isoDate(v: string | null): string | null {
  if (!v) return null;
  const br = v.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  const iso = v.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return iso ? iso[1] : null;
}

function compact<T extends Record<string, unknown>>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== "")) as T;
}
