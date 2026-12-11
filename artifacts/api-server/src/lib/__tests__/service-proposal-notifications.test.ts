import { describe, expect, it } from "vitest";
import {
  buildServiceProposalDecisionMessage,
  buildTeamServiceProposalMessage,
  parseCrmManagerRecipients,
} from "../service-proposal-notifications";

describe("service proposal notifications", () => {
  it("builds the team message with a direct installer app link and scheduled date", () => {
    const message = buildTeamServiceProposalMessage({
      teamName: "Equipe Solar",
      serviceId: 82,
      serviceName: "Instalação de monitoramento",
      scheduledAt: "2026-12-18T13:00:00.000Z",
      agreedValue: 850,
      paymentMethod: "PIX",
      paymentConditions: "Após a conclusão",
      scope: "Instalar e configurar o monitoramento da usina.",
      portalUrl: "https://solopro.soloenergia.com.br/",
    });

    expect(message).toContain("Data prevista:");
    expect(message).toContain("R$ 850,00");
    expect(message).toContain("Acesse o app para aceitar");
    expect(message).toContain("https://solopro.soloenergia.com.br/installer/services/82");
  });

  it("reports an acceptance with a requested date to the CRM manager", () => {
    const message = buildServiceProposalDecisionMessage({
      serviceId: 82,
      serviceName: "Instalação de monitoramento",
      teamName: "Equipe Solar",
      decision: "ajuste_data_solicitado",
      scheduledAt: "2026-12-18T13:00:00.000Z",
      requestedDate: "2026-12-20",
      portalUrl: "https://solopro.soloenergia.com.br/",
    });

    expect(message).toContain("aceitou os termos");
    expect(message).toContain("20/12/2026");
    expect(message).toContain("https://solopro.soloenergia.com.br/interno/servicos");
  });

  it("parses only valid CRM WhatsApp recipients", () => {
    expect(parseCrmManagerRecipients("5585999990001:CRM, invalid:Skip")).toEqual([
      { phone: "5585999990001", name: "CRM" },
    ]);
  });
});
