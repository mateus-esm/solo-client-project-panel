import { openai } from "@workspace/integrations-openai-ai-server";
import type { NormSearchMatch } from "./concessionaria-norms";

const MAX_EVIDENCE_ITEMS = 6;
const MAX_EVIDENCE_CHARACTERS = 1_800;

export type NormAnswer = {
  supported: boolean;
  answer: string;
  citations: string[];
};

export async function answerConcessionariaNormQuestion(
  question: string,
  matches: NormSearchMatch[],
): Promise<NormAnswer> {
  const evidence = matches.slice(0, MAX_EVIDENCE_ITEMS).map((match, index) => ({
    id: `F${index + 1}`,
    document: match.title,
    utility: match.concessionaria,
    page: match.pageNumber,
    version: match.versionLabel,
    date: match.referenceDate,
    excerpt: match.excerpt.slice(0, MAX_EVIDENCE_CHARACTERS),
  }));
  if (evidence.length === 0) {
    return {
      supported: false,
      answer: "Os trechos encontrados não trazem base suficiente para responder. Consulte a equipe responsável.",
      citations: [],
    };
  }

  const completion = await openai.chat.completions.create({
    model: "gpt-5.2",
    max_completion_tokens: 8192,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content: [
          "Responda em português do Brasil, de forma breve e técnica.",
          "Use exclusivamente os trechos fornecidos. Eles podem estar incompletos.",
          "Não complete lacunas com conhecimento externo. Se não houver base direta suficiente, retorne supported=false.",
          "Retorne somente JSON válido com as propriedades supported (boolean), answer (string) e citations (array de IDs).",
          "Quando supported=true, cite no texto as fontes com [F1], [F2] etc. e inclua os mesmos IDs em citations.",
          "Nunca invente IDs, títulos, páginas, versões ou datas.",
        ].join(" "),
      },
      {
        role: "user",
        content: JSON.stringify({ question, evidence }),
      },
    ],
  });

  const content = completion.choices[0]?.message?.content;
  if (typeof content !== "string") throw new Error("A resposta da IA veio vazia.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return {
      supported: false,
      answer: "Não foi possível confirmar uma resposta sustentada pelos trechos. Consulte a equipe responsável.",
      citations: [],
    };
  }
  if (!parsed || typeof parsed !== "object") {
    return {
      supported: false,
      answer: "Não foi possível confirmar uma resposta sustentada pelos trechos. Consulte a equipe responsável.",
      citations: [],
    };
  }

  const result = parsed as { supported?: unknown; answer?: unknown; citations?: unknown };
  if (result.supported !== true || typeof result.answer !== "string" || !Array.isArray(result.citations)) {
    return {
      supported: false,
      answer: typeof result.answer === "string" && result.answer.trim()
        ? result.answer.trim()
        : "Os trechos encontrados não trazem base suficiente para responder. Consulte a equipe responsável.",
      citations: [],
    };
  }

  const answerText = result.answer;
  const allowedIds = new Set(evidence.map(({ id }) => id));
  const citations = result.citations.filter((id): id is string => typeof id === "string");
  if (
    citations.length === 0 ||
    citations.some((id) => !allowedIds.has(id)) ||
    !citations.every((id) => answerText.includes(`[${id}]`))
  ) {
    return {
      supported: false,
      answer: "Não foi possível confirmar uma resposta com citações válidas. Consulte a equipe responsável.",
      citations: [],
    };
  }
  return {
    supported: true,
    answer: answerText.trim(),
    citations: [...new Set(citations)],
  };
}
