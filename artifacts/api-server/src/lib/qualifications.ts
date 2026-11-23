import type { TeamQualification } from "@workspace/db/schema";

/** Qualificações que o aviso de atribuição exige (orientação, a confirmar pelo responsável de segurança/jurídico da Solo). */
export const REQUIRED_QUALIFICATION_TYPES = ["nr10", "nr35"] as const;
export const EXPIRING_SOON_DAYS = 30;

export type QualificationStatus = "valida" | "vencendo" | "vencida" | "sem_validade";

/** Data de hoje (YYYY-MM-DD) em America/Sao_Paulo. */
export function todaySaoPaulo(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now);
}

function dayNumber(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Vence ao fim do dia de expiração: no próprio dia ainda vale. */
export function qualificationStatus(expiresAt: string | null, today = todaySaoPaulo()): QualificationStatus {
  if (!expiresAt) return "sem_validade";
  const diff = dayNumber(expiresAt) - dayNumber(today);
  if (diff < 0) return "vencida";
  if (diff <= EXPIRING_SOON_DAYS) return "vencendo";
  return "valida";
}

export function withStatus(q: TeamQualification, today = todaySaoPaulo()) {
  return { ...q, status: qualificationStatus(q.expiresAt, today) };
}

/**
 * Resumo por equipe: obrigatórias sem nenhuma certificação válida (da empresa
 * ou de qualquer membro), além de contagem de vencidas/vencendo.
 */
export function summarizeQualifications(quals: TeamQualification[], today = todaySaoPaulo()) {
  const withSt = quals.map((q) => withStatus(q, today));
  const missingRequired = REQUIRED_QUALIFICATION_TYPES.filter(
    (type) => !withSt.some((q) => q.type === type && q.status !== "vencida"),
  );
  return {
    missingRequired: [...missingRequired],
    expired: withSt.filter((q) => q.status === "vencida").length,
    expiring: withSt.filter((q) => q.status === "vencendo").length,
  };
}
