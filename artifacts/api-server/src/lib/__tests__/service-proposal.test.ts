import { describe, expect, it } from "vitest";
import {
  buildServiceContract,
  CONTRACT_TEMPLATE_DEFINITIONS,
  isValidCpf,
  renderContractTemplate,
  sendServiceProposalSchema,
  signServiceContractSchema,
  validateContractTemplateBody,
} from "../service-proposal";

describe("service proposal and signature rules", () => {
  it("requires complete payment details before an offer can be sent", () => {
    const base = {
      teamName: "Equipe Solar",
      scope: "Instalação e comissionamento do sistema.",
      agreedValue: 8200,
      paymentMethod: "PIX",
      paymentConditions: "Pagamento após conclusão e envio das evidências.",
      contractTerms: "Usar o portal e registrar as etapas e evidências do serviço.",
    };

    expect(sendServiceProposalSchema.safeParse(base).success).toBe(true);
    expect(sendServiceProposalSchema.safeParse({ ...base, agreedValue: null }).success).toBe(false);
    expect(sendServiceProposalSchema.safeParse({ ...base, paymentConditions: " " }).success).toBe(false);
    expect(sendServiceProposalSchema.safeParse({ ...base, paymentMethod: "" }).success).toBe(false);
  });

  it("validates CPF digits and requires a full signer name and confirmation", () => {
    expect(isValidCpf("52998224725")).toBe(true);
    expect(isValidCpf("529.982.247-25")).toBe(false);
    expect(isValidCpf("11111111111")).toBe(false);

    expect(
      signServiceContractSchema.safeParse({
        fullName: "Ana Souza",
        cpf: "529.982.247-25",
        confirm: true,
      }).success,
    ).toBe(true);
    expect(
      signServiceContractSchema.safeParse({
        fullName: "Ana",
        cpf: "52998224725",
        confirm: true,
      }).success,
    ).toBe(false);
    expect(
      signServiceContractSchema.safeParse({
        fullName: "Ana Souza",
        cpf: "52998224725",
        confirm: false,
      }).success,
    ).toBe(false);
  });

  it("builds a service-specific contract snapshot with its exact agreed terms", () => {
    const template = CONTRACT_TEMPLATE_DEFINITIONS.find((item) => item.code === "service_installation")!;
    const snapshot = buildServiceContract(
      {
        name: "Instalação | Cliente Exemplo",
        tipoServico: "Instalação de usina",
        propostaEquipe: "Equipe Solar",
        endereco: "Rua das Palmeiras, 10",
        propostaEscopo: "Instalação e comissionamento do sistema.",
        propostaValor: 8200,
        propostaFormaPagamento: "PIX",
        propostaCondicoesPagamento: "Pagamento após conclusão e envio das evidências.",
        contratoTermos: "Usar o portal e registrar todas as evidências do serviço.",
      },
      3,
      template,
      5,
      "Mateus Maia · Projeto #42",
    );

    expect(snapshot).toContain("Versão do contrato: 3 (modelo 5)");
    expect(snapshot).toContain("Mateus Maia · Projeto #42");
    expect(snapshot).toContain("Equipe contratada: Equipe Solar");
    expect(snapshot).toContain("Valor acordado: R$");
    expect(snapshot).toContain("Pagamento após conclusão e envio das evidências.");
    expect(snapshot).toContain("Utilizar o portal da equipe");
    expect(snapshot).toContain("requer revisão jurídica");
  });

  it("uses distinct editable defaults for installation and homologation", () => {
    const installation = CONTRACT_TEMPLATE_DEFINITIONS.find((item) => item.code === "service_installation")!;
    const homologation = CONTRACT_TEMPLATE_DEFINITIONS.find((item) => item.code === "homologation")!;
    expect(installation.body).toContain("3. OBRIGAÇÕES DA EQUIPE");
    expect(homologation.body).toContain("3. USO DO PORTAL E DOS ARQUIVOS");
    expect(validateContractTemplateBody("homologation", installation.body)).not.toHaveLength(0);
  });

  it("rejects missing mandatory variables and resolves a complete template", () => {
    const template = CONTRACT_TEMPLATE_DEFINITIONS.find((item) => item.code === "homologation")!;
    expect(validateContractTemplateBody("homologation", template.body.replace("{{payment_method}}", "")))
      .toContainEqual(expect.stringContaining("payment_method"));
    expect(() => renderContractTemplate("homologation", template.body, {}))
      .toThrow("Não foi possível preparar o contrato");
    const values = Object.fromEntries(template.variables.map((key) => [key, `example-${key}`]));
    expect(renderContractTemplate("homologation", template.body, values)).not.toMatch(/\{\{\w+\}\}/);
  });
});
