import { afterEach, describe, expect, it, vi } from "vitest";
import { getClicksignConfig, getClicksignEnvironment, getClicksignSignedFileUrl } from "../clicksign-config";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Clicksign environment configuration", () => {
  it("keeps sandbox as the default environment", () => {
    vi.stubEnv("CLICKSIGN_ENVIRONMENT", "");
    vi.stubEnv("CLICKSIGN_SANDBOX_API_KEY", "sandbox-key");

    expect(getClicksignEnvironment()).toBe("sandbox");
    expect(getClicksignConfig()).toMatchObject({
      environment: "sandbox",
      apiRoot: "https://sandbox.clicksign.com/api/v3",
      widgetEndpoint: "https://sandbox.clicksign.com",
      apiKey: "sandbox-key",
    });
  });

  it("selects production API and embedded-signing endpoints", () => {
    vi.stubEnv("CLICKSIGN_ENVIRONMENT", "production");
    vi.stubEnv("CLICKSIGN_PRODUCTION_API_KEY", "production-key");
    vi.stubEnv("CLICKSIGN_PRODUCTION_WEBHOOK_SECRET", "production-webhook");

    expect(getClicksignConfig()).toMatchObject({
      environment: "production",
      apiRoot: "https://app.clicksign.com/api/v3",
      widgetEndpoint: "https://app.clicksign.com",
      apiKey: "production-key",
      webhookSecret: "production-webhook",
    });
  });

  it("rejects unknown environment names", () => {
    expect(() => getClicksignEnvironment("preview")).toThrow("CLICKSIGN_ENVIRONMENT");
  });

  it("accepts only Clicksign's environment-specific signed-file hosts", () => {
    expect(getClicksignSignedFileUrl(
      "https://clicksign-sandbox-content.s3.amazonaws.com/file.pdf?signature=x",
      "sandbox",
    ).hostname).toBe("clicksign-sandbox-content.s3.amazonaws.com");
    expect(getClicksignSignedFileUrl(
      "https://clicksign-content.s3.amazonaws.com/file.pdf?signature=x",
      "production",
    ).hostname).toBe("clicksign-content.s3.amazonaws.com");
    expect(getClicksignSignedFileUrl(
      "https://clicksign-prod-files.s3.sa-east-1.amazonaws.com/file.pdf?signature=x",
      "production",
    ).hostname).toBe("clicksign-prod-files.s3.sa-east-1.amazonaws.com");
    expect(() => getClicksignSignedFileUrl(
      "https://clicksign-sandbox-content.s3.amazonaws.com/file.pdf",
      "production",
    )).toThrow("fora do ambiente production");
    expect(() => getClicksignSignedFileUrl(
      "https://attacker.example/file.pdf",
      "production",
    )).toThrow("fora do ambiente production");
  });
});
