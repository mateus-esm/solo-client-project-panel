import type { HomologacaoProcesso } from "@workspace/db/schema";

export const REQUIRED_HOMOLOGACAO_DETAILS = [
  {
    field: "ucNumero",
    label: "Número da unidade consumidora (UC)",
    anchor: "processo-ucNumero",
  },
  {
    field: "numeroSolicitacao",
    label: "Número de solicitação da concessionária",
    anchor: "processo-numeroSolicitacao",
  },
] as const;

export type MissingHomologacaoDetail = (typeof REQUIRED_HOMOLOGACAO_DETAILS)[number];

export function missingHomologacaoDetails(
  processo: Pick<HomologacaoProcesso, "ucNumero" | "numeroSolicitacao">,
): MissingHomologacaoDetail[] {
  return REQUIRED_HOMOLOGACAO_DETAILS.filter(({ field }) => !processo[field]?.trim());
}

export function isHomologacaoReminderDue(
  lastAttemptAt: Date | null,
  nextAt: Date | null,
  intervalHours: number,
  now = Date.now(),
): boolean {
  const intervalMs = intervalHours * 60 * 60 * 1000;
  if (lastAttemptAt && lastAttemptAt.getTime() + intervalMs > now) return false;
  if (nextAt && nextAt.getTime() > now) return false;
  return true;
}

export function buildHomologacaoDetailsReminder(
  technicianName: string,
  projectId: number,
  clientName: string,
  missing: MissingHomologacaoDetail[],
  portalUrl: string,
): string {
  const missingLabels = missing.map(({ label }) => `• ${label}`).join("\n");
  const portalBase = portalUrl.replace(/\/+$/, "");
  return `Olá, ${technicianName.split(" ")[0]}! ☀️\n\nAinda faltam dados obrigatórios para avançar a homologação do projeto de ${clientName}:\n${missingLabels}\n\nPreencha os campos na ficha do processo:\n${portalBase}/homologacao/projetos/${projectId}#${missing[0]?.anchor ?? "processo-ucNumero"}\n\n— Equipe Solo Energia`;
}
