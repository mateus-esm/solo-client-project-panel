import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cancelHomologacaoEnvelopeDocument,
  getHomologacaoEnvelopeState,
  notifyHomologacaoSignerViaWhatsapp,
} from "../clicksign";

const originalApiKey = process.env.CLICKSIGN_SANDBOX_API_KEY;
const originalProductionApiKey = process.env.CLICKSIGN_PRODUCTION_API_KEY;
const originalEnvironment = process.env.CLICKSIGN_ENVIRONMENT;

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalApiKey === undefined) delete process.env.CLICKSIGN_SANDBOX_API_KEY;
  else process.env.CLICKSIGN_SANDBOX_API_KEY = originalApiKey;
  if (originalProductionApiKey === undefined) delete process.env.CLICKSIGN_PRODUCTION_API_KEY;
  else process.env.CLICKSIGN_PRODUCTION_API_KEY = originalProductionApiKey;
  if (originalEnvironment === undefined) delete process.env.CLICKSIGN_ENVIRONMENT;
  else process.env.CLICKSIGN_ENVIRONMENT = originalEnvironment;
});

describe("Clicksign WhatsApp fallback", () => {
  it("reads envelope and document signing status", async () => {
    process.env.CLICKSIGN_SANDBOX_API_KEY = "test-api-key";
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { attributes: { status: "running" } } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { attributes: { status: "running" } } })));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getHomologacaoEnvelopeState("env-1", "doc-1"))
      .resolves.toEqual({ envelopeStatus: "running", documentStatus: "running" });
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/envelopes/env-1");
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("/envelopes/env-1/documents/doc-1");
  });

  it("cancels the current Clicksign document before switching channels", async () => {
    process.env.CLICKSIGN_SANDBOX_API_KEY = "test-api-key";
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await cancelHomologacaoEnvelopeDocument("env-1", "doc-1");

    const request = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(request.method).toBe("PATCH");
    expect(JSON.parse(String(request.body))).toEqual({
      data: {
        id: "doc-1",
        type: "documents",
        attributes: { status: "canceled" },
      },
    });
  });

  it("resends the active signer request through Clicksign WhatsApp", async () => {
    process.env.CLICKSIGN_SANDBOX_API_KEY = "test-api-key";
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await notifyHomologacaoSignerViaWhatsapp("env-1", "signer-1");

    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      "/envelopes/env-1/signers/signer-1/notifications",
    );
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).method).toBe("POST");
  });

  it("keeps a production envelope on the production API", async () => {
    process.env.CLICKSIGN_PRODUCTION_API_KEY = "production-test-key";
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { attributes: { status: "running" } } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { attributes: { status: "running" } } })));
    vi.stubGlobal("fetch", fetchMock);

    await getHomologacaoEnvelopeState("env-prod", "doc-prod", "production");

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("https://app.clicksign.com/api/v3/envelopes/env-prod");
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).headers).toMatchObject({
      Authorization: "production-test-key",
    });
  });

  it("rejects non-ASCII production API keys before sending a request", async () => {
    process.env.CLICKSIGN_PRODUCTION_API_KEY = "invalid•key";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(getHomologacaoEnvelopeState("env-prod", "doc-prod", "production"))
      .rejects.toThrow("A chave de API da Clicksign contém caracteres inválidos.");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
