/**
 * Sprint 9 — lógica pura da importação das usinas do Jestor para o Solo Pro
 * (usada por import-jestor-usinas.ts). Sem banco: dá para testar e rodar --dry-run em qualquer lugar.
 *
 * Seleção: usinas "Ativo" + projetos Concluído do tipo Usina (ou sem tipo) sem linha em Usinas.
 *
 * Fontes: export "Usinas" (Nome, Cliente, Status, Potência Instalada (kWp), Data de Início,
 * Data de Ativação, Drive) e export "Projetos" (Tipo, Status do Projeto, Cliente, Usina).
 */
export type Row = Record<string, string>;

export type JestorPlant = {
  clientName: string;
  plantName: string;
  kwp: number | null;
  tipo: string | null;
  status: string;
  dataInicio: string | null;
  dataAtivacao: string | null;
  driveUrl: string | null;
  monitoramentoUrl: string | null;
  source: "usina" | "projeto";
};

export type ExistingClient = { id: number; name: string; phoneNormalized: string | null };
export type ExistingPlant = { id: number; clientId: number | null; name: string | null };

export type ImportPlan = {
  createClients: { key: string; name: string }[];
  createPlants: { clientId: number | null; clientKey: string; plant: JestorPlant }[];
  existing: { plant: JestorPlant; plantId: number }[];
  ambiguous: { plant: JestorPlant; candidates: number[] }[];
};

// Só usina gerando. "Execução" (obra) e "Option 2" (lixo do Jestor) ficam fora.
const USINA_STATUSES = new Set(["Ativo"]);
const PROJECT_TYPES_WITH_PLANT = new Set(["", "Usina"]);

/** CSV do Jestor: vírgula, aspas duplas com "" de escape, quebra de linha dentro de aspas. */
export function parseJestorCsv(text: string): Row[] {
  const records: string[][] = [];
  let field = "";
  let record: string[] = [];
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ",") { record.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      record.push(field); field = "";
      if (record.some((f) => f !== "")) records.push(record);
      record = [];
    } else field += ch;
  }
  record.push(field);
  if (record.some((f) => f !== "")) records.push(record);

  const [header, ...rows] = records;
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? "").trim()])));
}

export function selectPlants(usinas: Row[], projetos: Row[]): JestorPlant[] {
  const out: JestorPlant[] = [];
  const seenPlant = new Set<string>();
  const clientsWithPlant = new Set<string>();

  for (const u of usinas) {
    if (!USINA_STATUSES.has(u["Status"])) continue;
    const plantName = u["Nome"];
    const clientName = u["Cliente"] || plantName.replace(/\s*-\s*[\d.,]+\s*kwp?\s*$/i, "");
    const key = normKey(plantName);
    if (!hasLetters(plantName) || !hasLetters(clientName) || seenPlant.has(key)) continue;
    seenPlant.add(key);
    clientsWithPlant.add(normKey(clientName));
    out.push({
      clientName,
      plantName,
      kwp: num(u["Potência Instalada (kWp)"]) ?? kwpFromName(plantName),
      tipo: u["Tipo de Usina"] || null,
      status: u["Status"],
      dataInicio: isoDate(u["Data de Início"]),
      dataAtivacao: isoDate(u["Data de Ativação"]),
      driveUrl: u["Drive"] || null,
      monitoramentoUrl: u["Monitoramento"] || null,
      source: "usina",
    });
  }

  for (const p of projetos) {
    if (p["Status do Projeto"] !== "Concluído" || !PROJECT_TYPES_WITH_PLANT.has(p["Tipo"] ?? "")) continue;
    const clientName = p["Cliente"] || p["Nome"];
    if (!hasLetters(clientName) || clientsWithPlant.has(normKey(clientName))) continue;
    const usina = (p["Usina"] ?? "").replace(/^'/, "");
    const plantName = hasLetters(usina) ? usina : clientName;
    if (seenPlant.has(normKey(plantName))) continue;
    seenPlant.add(normKey(plantName));
    clientsWithPlant.add(normKey(clientName));
    out.push({
      clientName,
      plantName,
      kwp: num(p["Potência (kWp)"]) ?? kwpFromName(plantName),
      tipo: null,
      status: "Concluído",
      dataInicio: null,
      dataAtivacao: isoDate(p["Data de ativação"]),
      driveUrl: null,
      monitoramentoUrl: null,
      source: "projeto",
    });
  }
  return out;
}

export function planImport(plants: JestorPlant[], existing: { clients: ExistingClient[]; plants: ExistingPlant[] }): ImportPlan {
  const plan: ImportPlan = { createClients: [], createPlants: [], existing: [], ambiguous: [] };
  const clientsByKey = new Map<string, ExistingClient[]>();
  for (const c of existing.clients) {
    const k = normKey(c.name);
    clientsByKey.set(k, [...(clientsByKey.get(k) ?? []), c]);
  }
  const plantByName = new Map(existing.plants.filter((p) => p.name).map((p) => [normKey(p.name!), p]));
  const newClientKeys = new Set<string>();

  for (const plant of plants) {
    const found = plantByName.get(normKey(plant.plantName));
    if (found) {
      plan.existing.push({ plant, plantId: found.id });
      continue;
    }
    const key = normKey(plant.clientName);
    const matches = clientsByKey.get(key) ?? [];
    if (matches.length > 1) {
      plan.ambiguous.push({ plant, candidates: matches.map((c) => c.id) });
      continue;
    }
    if (matches.length === 1) {
      plan.createPlants.push({ clientId: matches[0].id, clientKey: key, plant });
      continue;
    }
    if (!newClientKeys.has(key)) {
      newClientKeys.add(key);
      plan.createClients.push({ key, name: plant.clientName.trim() });
    }
    plan.createPlants.push({ clientId: null, clientKey: key, plant });
  }
  return plan;
}

/** Chave de comparação: minúsculas, sem acento, espaços colapsados. */
export function normKey(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** "'-", "-", "" etc. não são nome de gente nem de usina. */
function hasLetters(s: string | undefined): boolean {
  return /\p{L}/u.test(s ?? "");
}

function num(v: string | undefined): number | null {
  if (!v) return null;
  const n = Number(v.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function kwpFromName(name: string): number | null {
  const m = name.match(/([\d]+(?:[.,]\d+)?)\s*kwp?\b/i);
  return m ? num(m[1]) : null;
}

/** "17/02/2024" → "2024-02-17"; já ISO passa direto; vazio → null. */
function isoDate(v: string | undefined): string | null {
  if (!v) return null;
  const br = v.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
}
