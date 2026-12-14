/**
 * Sprint 9 — sugestão de casamento entre uma usina de provedor (inventário do Solo App) e uma
 * usina/cliente do Solo Pro. Só SUGERE: quem confirma é uma pessoa na tela /interno/migracao.
 *
 * Score 0–100: nome até 60 (tokens normalizados, Jaro-Winkler por token, token < 0,92 não conta),
 * potência ±10 % = 25 (±20 % = 10), cidade igual = 15. Se o Solo App já liga a usina ao mesmo
 * cliente (soloappId), 100. Abaixo de 50 não há sugestão.
 */
export type Candidate = {
  plantId: number;
  clientName: string;
  plantName: string | null;
  kwp: number | null;
  city: string | null;
  soloappId: string | null;
};

export type ProviderSide = {
  name: string;
  kwp: number | null;
  city: string | null;
  soloappLinkedClientId: string | null;
};

export const MIN_SUGGESTION_SCORE = 50;

// Token só conta com semelhança ≥ 0,92: "samia"≈"samira" (0,94) entra, "marcelo"≈"marcos" (0,91) não.
const TOKEN_MIN_SIMILARITY = 0.92;

const FILLER = new Set(["residencia", "residencial", "usina", "casa", "ltda", "me", "eireli", "da", "de", "do", "das", "dos", "e"]);

export function normalizeName(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\d+(?:[.,]\d+)?\s*kwp?\b/g, " ")
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t && !FILLER.has(t))
    .join(" ");
}

export function scoreMatch(p: ProviderSide, c: Candidate): { score: number; reason: string } {
  if (p.soloappLinkedClientId && c.soloappId && p.soloappLinkedClientId === c.soloappId) {
    return { score: 100, reason: "já vinculado no Solo App" };
  }

  const reasons: string[] = [];
  const provName = normalizeName(p.name);
  const name = Math.max(nameSimilarity(provName, normalizeName(c.clientName)), c.plantName ? nameSimilarity(provName, normalizeName(c.plantName)) : 0);
  let score = 60 * name;
  if (name > 0) reasons.push(`nome ${Math.round(name * 100)}%`);

  if (p.kwp && c.kwp) {
    const diff = Math.abs(p.kwp - c.kwp) / c.kwp;
    if (diff <= 0.1) {
      score += 25;
      reasons.push(`kWp ±${Math.round(diff * 100)}%`);
    } else if (diff <= 0.2) {
      score += 10;
      reasons.push(`kWp ±${Math.round(diff * 100)}%`);
    }
  }

  if (p.city && c.city && normalizeName(p.city) === normalizeName(c.city)) {
    score += 15;
    reasons.push("cidade");
  }

  return { score: Math.round(score), reason: reasons.join(", ") || "sem semelhança" };
}

export function bestMatch(p: ProviderSide, cs: Candidate[]): { plantId: number; score: number; reason: string } | null {
  let best: { plantId: number; score: number; reason: string; kwpDiff: number } | null = null;
  for (const c of cs) {
    const { score, reason } = scoreMatch(p, c);
    const kwpDiff = p.kwp && c.kwp ? Math.abs(p.kwp - c.kwp) : Infinity;
    if (!best || score > best.score || (score === best.score && kwpDiff < best.kwpDiff)) {
      best = { plantId: c.plantId, score, reason, kwpDiff };
    }
  }
  if (!best || best.score < MIN_SUGGESTION_SCORE) return null;
  return { plantId: best.plantId, score: best.score, reason: best.reason };
}

/** Média, sobre os tokens do nome mais curto, da melhor semelhança com algum token do outro. */
function nameSimilarity(a: string, b: string): number {
  const ta = a.split(" ").filter(Boolean);
  const tb = b.split(" ").filter(Boolean);
  if (!ta.length || !tb.length) return 0;
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  let total = 0;
  for (const t of short) {
    const best = Math.max(...long.map((u) => jaroWinkler(t, u)));
    total += best >= TOKEN_MIN_SIMILARITY ? best : 0;
  }
  return total / short.length;
}

function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aMatch = new Array(a.length).fill(false);
  const bMatch = new Array(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = Math.max(0, i - range); j < Math.min(b.length, i + range + 1); j++) {
      if (bMatch[j] || a[i] !== b[j]) continue;
      aMatch[i] = bMatch[j] = true;
      matches++;
      break;
    }
  }
  if (!matches) return 0;
  let k = 0;
  let transpositions = 0;
  for (let i = 0; i < a.length; i++) {
    if (!aMatch[i]) continue;
    while (!bMatch[k]) k++;
    if (a[i] !== b[k]) transpositions++;
    k++;
  }
  const jaro = (matches / a.length + matches / b.length + (matches - transpositions / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < 4 && a[prefix] && a[prefix] === b[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}
