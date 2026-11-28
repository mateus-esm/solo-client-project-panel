import { describe, expect, it } from "vitest";
import {
  decodeGmailBody,
  extractPlainTextFromGmailPayload,
  hasEnelAuthenticationPass,
  parseEnelEmail,
} from "../homologacao-enel-email-parser";

describe("Enel email parser", () => {
  it("matches a concluded request by its solicitation number", () => {
    expect(parseEnelEmail(
      "Sua solicitação de acesso para geração distribuída foi concluída. Número da solicitação: 1234567890",
    )).toEqual({
      requestNumber: "1234567890",
      status: "Solicitação concluída pela Enel",
      reason: null,
    });
  });

  it("does not guess when the number is missing, ambiguous, or status is unknown", () => {
    expect(parseEnelEmail("Sua solicitação foi concluída.")).toMatchObject({
      requestNumber: null,
      status: null,
    });
    expect(parseEnelEmail(
      "Número da solicitação: 12345678. Número da solicitação: 87654321.",
    )).toMatchObject({ requestNumber: null, status: null });
    expect(parseEnelEmail(
      "Número da solicitação: 12345678. Sua mensagem foi recebida.",
    )).toMatchObject({
      requestNumber: "12345678",
      status: null,
    });
    expect(parseEnelEmail(
      "Número da solicitação: 12345678. Sua solicitação foi concluída, mas há uma pendência.",
    )).toMatchObject({ requestNumber: "12345678", status: null });
  });

  it("requires a passing Enel authentication result before automatic processing", () => {
    expect(hasEnelAuthenticationPass({
      "authentication-results": "mx.google; spf=pass smtp.mailfrom=avisos@enel.com; dmarc=pass",
    })).toBe(true);
    expect(hasEnelAuthenticationPass({
      "authentication-results": "mx.google; spf=fail smtp.mailfrom=avisos@enel.com",
    })).toBe(false);
    expect(hasEnelAuthenticationPass({
      "authentication-results": "mx.google; spf=pass smtp.mailfrom=attacker.example",
    })).toBe(false);
  });

  it("decodes Gmail base64url text and extracts plain text from nested MIME parts", () => {
    const plain = "Número da solicitação: 12345678";
    const encoded = Buffer.from(plain).toString("base64url");
    expect(decodeGmailBody(encoded)).toBe(plain);
    expect(extractPlainTextFromGmailPayload({
      mimeType: "multipart/alternative",
      parts: [{ mimeType: "text/plain", body: { data: encoded } }],
    })).toBe(plain);
  });
});
