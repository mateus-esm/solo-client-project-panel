import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadSignedDocument } from "../clicksign";

const originalApiKey = process.env.CLICKSIGN_SANDBOX_API_KEY;

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalApiKey === undefined) delete process.env.CLICKSIGN_SANDBOX_API_KEY;
  else process.env.CLICKSIGN_SANDBOX_API_KEY = originalApiKey;
});

describe("Clicksign signed PDF download", () => {
  it("downloads the signed file link, not the original document", async () => {
    process.env.CLICKSIGN_SANDBOX_API_KEY = "test-api-key";
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: {
          links: {
            files: {
              original: "https://clicksign-sandbox-content.s3.amazonaws.com/project/original.pdf?sig=original",
              signed: "https://clicksign-sandbox-content.s3.amazonaws.com/project/signed.pdf?sig=signed",
            },
          },
        },
      }), { status: 200, headers: { "Content-Type": "application/vnd.api+json" } }))
      .mockResolvedValueOnce(new Response(Buffer.from("%PDF-signed"), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await downloadSignedDocument("envelope-id", "document-id");

    expect(result.toString()).toBe("%PDF-signed");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("/project/signed.pdf?sig=signed");
  });

  it("does not fetch a signed file from an untrusted host", async () => {
    process.env.CLICKSIGN_SANDBOX_API_KEY = "test-api-key";
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({
      data: { links: { files: { signed: "https://unexpected.example/file.pdf" } } },
    }), { status: 200, headers: { "Content-Type": "application/vnd.api+json" } }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(downloadSignedDocument("envelope-id", "document-id"))
      .rejects.toThrow("fora do domínio sandbox esperado");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
