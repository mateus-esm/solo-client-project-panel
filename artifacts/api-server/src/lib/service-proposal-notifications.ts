export type CrmManagerRecipient = { phone: string; name: string };

export function parseCrmManagerRecipients(value: string | undefined): CrmManagerRecipient[] {
  return (value ?? "")
    .split(",")
    .map((entry) => {
      const [rawPhone, ...nameParts] = entry.trim().split(":");
      const digits = (rawPhone ?? "").replace(/\D/g, "");
      return {
        phone: digits,
        name: nameParts.join(":").trim() || "Gestor CRM",
      };
    })
    .filter(({ phone }) => /^55\d{10,11}$/.test(phone));
}

function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return "Não definida";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "Não definida";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Fortaleza",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatDateOnly(value: string | null | undefined): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "Não informada";
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}

export function buildTeamServiceProposalMessage(input: {
  teamName: string;
  serviceId: number;
  serviceName: string;
  scheduledAt: Date | string | null;
  agreedValue: number;
  paymentMethod: string;
  paymentConditions: string;
  scope: string;
  portalUrl: string;
}): string {
  const appLink = `${input.portalUrl.replace(/\/+$/, "")}/installer/services/${input.serviceId}`;
  return [
    "🔧 *Nova proposta de serviço*",
    `Equipe: *${input.teamName}*`,
    `Serviço: ${input.serviceName} (#${input.serviceId})`,
    `Data prevista: ${formatDateTime(input.scheduledAt)}`,
    `Valor: ${formatCurrency(input.agreedValue)}`,
    `Pagamento: ${input.paymentMethod}`,
    `Condições: ${input.paymentConditions}`,
    "",
    "*Escopo:*",
    input.scope,
    "",
    "Acesse o app para aceitar a proposta na data prevista, pedir outra data ou recusar:",
    appLink,
  ].join("\n");
}

export function buildServiceProposalDecisionMessage(input: {
  serviceId: number;
  serviceName: string;
  teamName: string;
  decision: "aceita" | "recusada" | "ajuste_data_solicitado";
  scheduledAt: Date | string | null;
  requestedDate: string | null;
  portalUrl: string;
}): string {
  const result = input.decision === "aceita"
    ? `A equipe aceitou a proposta para a data prevista: ${formatDateTime(input.scheduledAt)}.`
    : input.decision === "recusada"
      ? "A equipe recusou a proposta."
      : `A equipe aceitou os termos, mas solicitou alteração de data. Nova data sugerida: ${formatDateOnly(input.requestedDate)}.`;
  return [
    "📋 *Resposta à proposta de serviço*",
    `Serviço: ${input.serviceName} (#${input.serviceId})`,
    `Equipe: ${input.teamName}`,
    result,
    `Data prevista no envio: ${formatDateTime(input.scheduledAt)}`,
    `Acompanhe no CRM: ${input.portalUrl.replace(/\/+$/, "")}/interno/servicos`,
  ].join("\n");
}
