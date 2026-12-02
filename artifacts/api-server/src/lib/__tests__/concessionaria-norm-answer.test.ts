import { beforeEach, describe, expect, it, vi } from "vitest";

const { createMock } = vi.hoisted(() => ({ createMock: vi.fn() }));

vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: { chat: { completions: { create: createMock } } },
}));

import { answerConcessionariaNormQuestion } from "../concessionaria-norm-answer";

const matches = [{
  documentId: 4,
  concessionariaId: 2,
  concessionaria: "Distribuidora CE",
  title: "Norma de conexão",
  name: "norma.pdf",
  pageNumber: 15,
  versionLabel: "Rev. 4",
  referenceDate: "2026-01-15",
  excerpt: "O prazo de análise é de até 30 dias.",
}];

describe("optional concessionaria norm explanations", () => {
  beforeEach(() => createMock.mockReset());

  it("returns a short answer only with valid citations to the supplied excerpts", async () => {
    createMock.mockResolvedValue({
      choices: [{ message: { content: JSON.stringify({
        supported: true,
        answer: "A análise pode levar até 30 dias [F1].",
        citations: ["F1"],
      }) } }],
    });

    await expect(answerConcessionariaNormQuestion("Qual o prazo?", matches)).resolves.toMatchObject({
      supported: true,
      citations: ["F1"],
    });
    const sentMessages = createMock.mock.calls[0][0].messages;
    expect(sentMessages[1].content).toContain("O prazo de análise é de até 30 dias.");
    expect(sentMessages[1].content).not.toContain("pdf completo");
  });

  it("abstains when the model invents a source or supplies no valid citation", async () => {
    createMock.mockResolvedValue({
      choices: [{ message: { content: JSON.stringify({
        supported: true,
        answer: "O prazo é de 90 dias [F9].",
        citations: ["F9"],
      }) } }],
    });
    await expect(answerConcessionariaNormQuestion("Qual o prazo?", matches)).resolves.toMatchObject({
      supported: false,
      citations: [],
    });
  });

  it("does not call the model if literal search found no evidence", async () => {
    await expect(answerConcessionariaNormQuestion("Qual o prazo?", [])).resolves.toMatchObject({
      supported: false,
      citations: [],
    });
    expect(createMock).not.toHaveBeenCalled();
  });
});
