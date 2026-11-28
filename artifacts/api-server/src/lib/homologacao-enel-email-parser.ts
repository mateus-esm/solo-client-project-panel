export const DEFAULT_ENEL_SENDER = "portaldageracaodistribuida@enel.com";

export const ENEL_STATUSES = [
  "Em análise pela Enel",
  "Pendência solicitada pela Enel",
  "Aprovada pela Enel",
  "Solicitação concluída pela Enel",
  "Solicitação negada pela Enel",
] as const;

export type EnelStatus = (typeof ENEL_STATUSES)[number];

export interface ParsedEnelEmail {
  requestNumber: string | null;
  status: EnelStatus | null;
  reason: string | null;
}

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractEnelRequestNumber(text: string): string | null {
  const matches = [...text.matchAll(
    /n[uú]mero\s+da\s+solicita[cç][aã]o\s*[:#-]?\s*(\d{6,20})/gi,
  )].map((match) => match[1]);
  const unique = [...new Set(matches)];
  return unique.length === 1 ? unique[0] : null;
}

export function classifyEnelStatus(text: string): EnelStatus | null {
  const value = normalize(text);
  if (/\b(?:indeferid[ao]|negad[ao])\b/.test(value)) return "Solicitação negada pela Enel";
  if (/\bpendencias?\b/.test(value)) return "Pendência solicitada pela Enel";
  if (/\b(?:aprovad[ao]|deferid[ao])\b/.test(value)) return "Aprovada pela Enel";
  if (
    /(?:solicitacao|processo).{0,240}\b(?:foi\s+)?concluid[ao]\b/.test(value)
    || /\bsolicitacao\s+concluida\b/.test(value)
  ) {
    return "Solicitação concluída pela Enel";
  }
  if (/\b(?:em analise|em processamento|aguardando analise)\b/.test(value)) {
    return "Em análise pela Enel";
  }
  return null;
}

export function parseEnelEmail(text: string): ParsedEnelEmail {
  const requestNumbers = [...text.matchAll(
    /n[uú]mero\s+da\s+solicita[cç][aã]o\s*[:#-]?\s*(\d{6,20})/gi,
  )].map((match) => match[1]);
  const uniqueNumbers = [...new Set(requestNumbers)];
  if (uniqueNumbers.length !== 1) {
    return {
      requestNumber: null,
      status: null,
      reason: uniqueNumbers.length === 0 ? "Número de solicitação não encontrado." : "O e-mail contém mais de um número de solicitação.",
    };
  }

  const status = classifyEnelStatus(text);
  if (!status) {
    return {
      requestNumber: uniqueNumbers[0],
      status: null,
      reason: "O texto não corresponde a um status Enel reconhecido.",
    };
  }
  return { requestNumber: uniqueNumbers[0], status, reason: null };
}

export function hasEnelAuthenticationPass(headers: Record<string, string>): boolean {
  const auth = [
    headers["authentication-results"],
    headers["arc-authentication-results"],
    headers["received-spf"],
  ].filter(Boolean).join("\n");
  return /(?:spf|dkim|dmarc)=pass[^;\n]{0,300}\benel\.com\b/i.test(auth);
}

export function decodeGmailBody(data: string): string {
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

export function stripEmailHtml(html: string): string {
  return html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractPlainTextFromGmailPayload(payload: unknown): string {
  const chunks: string[] = [];
  function visit(value: unknown): void {
    if (!value || typeof value !== "object") return;
    const part = value as {
      mimeType?: string;
      body?: { data?: string };
      parts?: unknown[];
    };
    if (part.mimeType === "text/plain" && part.body?.data) {
      chunks.push(decodeGmailBody(part.body.data));
    } else if (part.mimeType === "text/html" && part.body?.data && chunks.length === 0) {
      chunks.push(stripEmailHtml(decodeGmailBody(part.body.data)));
    }
    for (const child of part.parts ?? []) visit(child);
  }
  visit(payload);
  return chunks.join("\n").slice(0, 100_000);
}
