import { z } from "zod/v4";
import type { Service } from "@workspace/db/schema";

export const CONTRACT_TEMPLATE_DEFINITIONS = [
  {
    code: "service_installation",
    name: "Instalação e renovação",
    description: "Instalação ou renovação de sistemas fotovoltaicos.",
    variables: [
      "contract_version", "service_name", "service_type", "project_summary", "team_name",
      "address", "scope", "agreed_value", "payment_method", "payment_conditions",
      "obligations", "specific_terms", "acceptance",
    ],
    requiredTerms: [
      "1. ESCOPO DO SERVIÇO", "2. VALOR E PAGAMENTO", "3. OBRIGAÇÕES DA EQUIPE",
      "4. CONDIÇÕES ESPECÍFICAS", "5. ACEITE ELETRÔNICO", "MINUTA OPERACIONAL",
      "REVISÃO JURÍDICA", "NÃO GARANTE SUFICIÊNCIA LEGAL",
    ],
    body: `SOLO ENERGIA
CONTRATO DE PRESTAÇÃO DE SERVIÇOS — {{service_type}}
Versão do contrato: {{contract_version}}

RESUMO
Serviço: {{service_name}}
Cliente/projeto: {{project_summary}}
Equipe contratada: {{team_name}}
Endereço da execução: {{address}}

1. ESCOPO DO SERVIÇO
{{scope}}

2. VALOR E PAGAMENTO
Valor acordado: {{agreed_value}}
Forma de pagamento: {{payment_method}}
Condições de pagamento: {{payment_conditions}}

3. OBRIGAÇÕES DA EQUIPE
{{obligations}}

4. CONDIÇÕES ESPECÍFICAS
{{specific_terms}}

5. ACEITE ELETRÔNICO
{{acceptance}}

MINUTA OPERACIONAL: este texto-base requer revisão jurídica antes de uso como instrumento definitivo e não garante suficiência legal.`,
  },
  {
    code: "service_general",
    name: "Demais serviços de execução",
    description: "Modelo geral para O&M, manutenção, visita, projeto e outros serviços.",
    variables: [
      "contract_version", "service_name", "service_type", "project_summary", "team_name",
      "address", "scope", "agreed_value", "payment_method", "payment_conditions",
      "obligations", "specific_terms", "acceptance",
    ],
    requiredTerms: [
      "1. ESCOPO DO SERVIÇO", "2. VALOR E PAGAMENTO", "3. OBRIGAÇÕES DA EQUIPE",
      "4. CONDIÇÕES ESPECÍFICAS", "5. ACEITE ELETRÔNICO", "MINUTA OPERACIONAL",
      "REVISÃO JURÍDICA", "NÃO GARANTE SUFICIÊNCIA LEGAL",
    ],
    body: `SOLO ENERGIA
CONTRATO DE PRESTAÇÃO DE SERVIÇOS — {{service_type}}
Versão do contrato: {{contract_version}}

RESUMO
Serviço: {{service_name}}
Cliente/projeto: {{project_summary}}
Equipe contratada: {{team_name}}
Local: {{address}}

1. ESCOPO DO SERVIÇO
{{scope}}

2. VALOR E PAGAMENTO
Valor acordado: {{agreed_value}}
Forma de pagamento: {{payment_method}}
Condições de pagamento: {{payment_conditions}}

3. OBRIGAÇÕES DA EQUIPE
{{obligations}}

4. CONDIÇÕES ESPECÍFICAS
{{specific_terms}}

5. ACEITE ELETRÔNICO
{{acceptance}}

MINUTA OPERACIONAL: este texto-base requer revisão jurídica antes de uso como instrumento definitivo e não garante suficiência legal.`,
  },
  {
    code: "homologation",
    name: "Homologação",
    description: "Termo de aceite do serviço prestado pelo técnico de homologação.",
    variables: [
      "contract_version", "project_summary", "technician_name", "location", "agreed_value",
      "payment_method", "pix_details", "service_description", "portal_terms", "acceptance",
    ],
    requiredTerms: [
      "1. SERVIÇO", "2. VALOR E PAGAMENTO", "3. USO DO PORTAL E DOS ARQUIVOS",
      "4. ACEITE ELETRÔNICO", "MINUTA OPERACIONAL", "REVISÃO JURÍDICA",
      "NÃO GARANTE SUFICIÊNCIA LEGAL",
    ],
    body: `SOLO ENERGIA
TERMO DE ACEITE — SERVIÇO DE HOMOLOGAÇÃO
Versão do contrato: {{contract_version}}

RESUMO
Cliente/projeto: {{project_summary}}
Técnico responsável: {{technician_name}}
Local do projeto: {{location}}

1. SERVIÇO
{{service_description}}

2. VALOR E PAGAMENTO
Valor acordado: {{agreed_value}}
Forma de pagamento: {{payment_method}}
Dados de recebimento cadastrados: {{pix_details}}

3. USO DO PORTAL E DOS ARQUIVOS
{{portal_terms}}

4. ACEITE ELETRÔNICO
{{acceptance}}

MINUTA OPERACIONAL: este texto-base requer revisão jurídica antes de uso como instrumento definitivo e não garante suficiência legal.`,
  },
] as const;

export type ContractTemplateCode = (typeof CONTRACT_TEMPLATE_DEFINITIONS)[number]["code"];

export function contractTemplateCodeForService(serviceType: string | null | undefined): ContractTemplateCode {
  const normalized = (serviceType ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  return normalized.includes("instal") || normalized.includes("renov")
    ? "service_installation"
    : "service_general";
}

export function validateContractTemplateBody(code: string, body: string): string[] {
  const definition = CONTRACT_TEMPLATE_DEFINITIONS.find((item) => item.code === code);
  if (!definition) return ["Tipo de contrato desconhecido."];
  const errors: string[] = [];
  const found = new Set([...body.matchAll(/\{\{([\w]+)\}\}/g)].map((match) => match[1]));
  const missingVariables = definition.variables.filter((key) => !found.has(key));
  const unknownVariables = [...found].filter((key) => !definition.variables.includes(key as never));
  if (missingVariables.length) errors.push(`Inclua as variáveis obrigatórias: ${missingVariables.map((key) => `{{${key}}}`).join(", ")}.`);
  if (unknownVariables.length) errors.push(`Remova ou corrija variáveis não reconhecidas: ${unknownVariables.map((key) => `{{${key}}}`).join(", ")}.`);
  const missingTerms = definition.requiredTerms.filter((term) => !body.toLocaleUpperCase("pt-BR").includes(term));
  if (missingTerms.length) errors.push(`Mantenha estes termos obrigatórios no texto: ${missingTerms.join("; ")}.`);
  if (!body.trim()) errors.push("O texto do contrato não pode ficar vazio.");
  return errors;
}

export function renderContractTemplate(code: string, body: string, values: Record<string, string>): string {
  const errors = validateContractTemplateBody(code, body);
  if (errors.length) throw new Error(errors.join(" "));
  const unresolved = new Set<string>();
  const rendered = body.replace(/\{\{([\w]+)\}\}/g, (_match, key: string) => {
    const value = values[key]?.trim();
    if (!value) {
      unresolved.add(key);
      return `{{${key}}}`;
    }
    return value;
  });
  if (unresolved.size) {
    throw new Error(`Não foi possível preparar o contrato. Preencha: ${[...unresolved].map((key) => `{{${key}}}`).join(", ")}.`);
  }
  return rendered;
}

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
  template: { code: string; body: string },
  templateVersion: number,
  projectSummary: string,
): string {
  const serviceType = service.tipoServico ?? "serviço";
  const projectValue = service.propostaValor;
  if (projectValue == null || !Number.isFinite(projectValue) || projectValue <= 0) {
    throw new Error("Informe um valor acordado válido antes de preparar o contrato.");
  }
  return renderContractTemplate(template.code, template.body, {
    contract_version: `${version} (modelo ${templateVersion})`,
    service_name: service.name.trim(),
    service_type: serviceType.toLocaleUpperCase("pt-BR"),
    project_summary: projectSummary.trim(),
    team_name: service.propostaEquipe?.trim() ?? "",
    address: service.endereco?.trim() || "A combinar com a administração.",
    scope: service.propostaEscopo?.trim() ?? "",
    agreed_value: projectValue.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }),
    payment_method: service.propostaFormaPagamento?.trim() ?? "",
    payment_conditions: service.propostaCondicoesPagamento?.trim() ?? "",
    obligations: [
      "- Executar os serviços conforme o escopo aprovado e as orientações técnicas acordadas.",
      "- Utilizar o portal da equipe para acompanhar o serviço e manter o status atualizado.",
      "- Preencher os checklists e registrar as informações, ocorrências e evidências exigidas.",
      "- Comunicar impedimentos ou alterações antes de executar atividades fora do escopo.",
    ].join("\n"),
    specific_terms: service.contratoTermos?.trim() ?? "",
    acceptance: "Ao confirmar e assinar no portal, a pessoa responsável declara que leu e aceita integralmente esta versão do contrato.",
  });
}
