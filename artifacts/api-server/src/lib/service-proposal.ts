import { z } from "zod/v4";
import type { Service } from "@workspace/db/schema";

export const sendServiceProposalSchema = z.object({
  teamName: z.string().trim().min(1).max(160),
  scope: z.string().trim().min(10).max(12000),
  agreedValue: z.number().finite().positive(),
  paymentMethod: z.string().trim().min(1).max(300),
  paymentConditions: z.string().trim().min(1).max(4000),
  contractTerms: z.string().trim().min(10).max(12000),
});

export const signServiceContractSchema = z.object({
  fullName: z.string().trim().min(3).max(160).refine(
    (value) => value.split(/\s+/).filter(Boolean).length >= 2,
    { message: "Informe nome e sobrenome" },
  ),
  cpf: z.string().transform((value) => value.replace(/\D/g, "")).refine((value) => value.length === 11, {
    message: "Informe um CPF válido",
  }),
  confirm: z.literal(true),
});

export function isValidCpf(cpf: string): boolean {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  const digits = cpf.split("").map(Number);
  const digit = (length: number) => {
    const total = digits.slice(0, length).reduce((sum, value, index) => sum + value * (length + 1 - index), 0);
    const remainder = (total * 10) % 11;
    return remainder === 10 ? 0 : remainder;
  };
  return digit(9) === digits[9] && digit(10) === digits[10];
}

export function buildServiceContract(
  service: Pick<
    Service,
    | "name"
    | "tipoServico"
    | "propostaEquipe"
    | "endereco"
    | "propostaEscopo"
    | "propostaValor"
    | "propostaFormaPagamento"
    | "propostaCondicoesPagamento"
    | "contratoTermos"
  >,
  version: number,
): string {
  const amount = service.propostaValor!.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
  const serviceType = service.tipoServico ?? "serviço";
  return [
    "SOLO ENERGIA",
    `CONTRATO DE PRESTAÇÃO DE SERVIÇOS — ${serviceType.toLocaleUpperCase("pt-BR")}`,
    `Versão: ${version}`,
    `Serviço: ${service.name}`,
    `Equipe contratada: ${service.propostaEquipe}`,
    `Endereço: ${service.endereco ?? "A definir com a administração"}`,
    "",
    "1. ESCOPO DO SERVIÇO",
    service.propostaEscopo!.trim(),
    "",
    "2. VALOR E PAGAMENTO",
    `Valor acordado: ${amount}`,
    `Forma de pagamento: ${service.propostaFormaPagamento!.trim()}`,
    `Condições de pagamento: ${service.propostaCondicoesPagamento!.trim()}`,
    "",
    "3. OBRIGAÇÕES DA EQUIPE",
    "- Executar os serviços conforme o escopo aprovado e as orientações técnicas acordadas.",
    "- Utilizar o portal da equipe para acompanhar o serviço e manter o status atualizado.",
    "- Preencher os checklists e registrar no portal as informações, ocorrências e evidências exigidas para o serviço.",
    "- Comunicar à Solo Energia qualquer impedimento ou alteração necessária antes de executar atividades fora do escopo.",
    "",
    "4. CONDIÇÕES ESPECÍFICAS",
    service.contratoTermos!.trim(),
    "",
    "5. ACEITE ELETRÔNICO",
    "Ao confirmar e assinar no portal, a pessoa responsável declara que leu e aceita integralmente esta versão do contrato.",
    "",
    "MINUTA OPERACIONAL: este texto inicial requer revisão jurídica antes de uso como instrumento definitivo e não substitui orientação jurídica.",
  ].join("\n");
}
