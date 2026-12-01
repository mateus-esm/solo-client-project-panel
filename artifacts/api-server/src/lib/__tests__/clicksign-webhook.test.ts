import { createHash } from "crypto";
import { describe, expect, it } from "vitest";
import { verifyClicksignWebhookSignature } from "../clicksign-webhook";

describe("Clicksign webhook authentication", () => {
  it("accepts the digest for the exact raw body", () => {
    const rawBody = Buffer.from('{"event":{"name":"document_closed"}}');
    const secret = "sandbox-webhook-secret";
    const digest = createHash("sha256").update(Buffer.concat([rawBody, Buffer.from(secret)])).digest("hex");
    expect(verifyClicksignWebhookSignature(rawBody, `sha256=${digest}`, secret)).toBe(true);
  });

  it("rejects a changed body, malformed digest, or missing secret", () => {
    const rawBody = Buffer.from('{"event":{"name":"document_closed"}}');
    const secret = "sandbox-webhook-secret";
    const digest = createHash("sha256").update(Buffer.concat([rawBody, Buffer.from(secret)])).digest("hex");
    expect(verifyClicksignWebhookSignature(Buffer.from(`${rawBody} `), digest, secret)).toBe(false);
    expect(verifyClicksignWebhookSignature(rawBody, "sha256=bad", secret)).toBe(false);
    expect(verifyClicksignWebhookSignature(rawBody, digest, undefined)).toBe(false);
  });
});
