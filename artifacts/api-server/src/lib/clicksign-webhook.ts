import { createHash, timingSafeEqual } from "crypto";

/**
 * Clicksign documents SHA-256(body + secret) for its Content-Hmac header.
 * Keep the exact request bytes; parsed/re-serialized JSON changes the digest.
 */
export function verifyClicksignWebhookSignature(
  rawBody: Buffer | undefined,
  header: string | string[] | undefined,
  secret: string | undefined,
): boolean {
  const provided = Array.isArray(header) ? header[0] : header;
  if (!rawBody || !secret || !provided) return false;
  const received = provided.replace(/^sha256=/i, "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(received)) return false;
  const expected = createHash("sha256")
    .update(Buffer.concat([rawBody, Buffer.from(secret)]))
    .digest();
  const actual = Buffer.from(received, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function normalizeClicksignEventName(eventName: string): string {
  return eventName
    .replace(/^event::/i, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}
