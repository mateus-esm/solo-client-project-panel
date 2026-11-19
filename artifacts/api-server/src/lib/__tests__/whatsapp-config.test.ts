import { describe, expect, it } from "vitest";
import { resolveWhatsAppConfig, whatsAppEndpoint } from "../whatsapp-config";

describe("WhatsApp configuration", () => {
  it("accepts the complete sendText endpoint and reuses its instance for other routes", () => {
    const config = resolveWhatsAppConfig(
      "https://gateway.example.test/v1/message/sendText/se-939d7dd8-solobusiness",
      "test-key",
    );

    expect(config).toEqual({
      base: "https://gateway.example.test",
      key: "test-key",
      instance: "se-939d7dd8-solobusiness",
    });
    expect(whatsAppEndpoint(config!, "/group/create/{instance}")).toBe(
      "https://gateway.example.test/v1/group/create/se-939d7dd8-solobusiness",
    );
  });

  it("supports a base URL and an explicit instance setting", () => {
    const config = resolveWhatsAppConfig(
      "http://localhost:8081/v1/",
      "test-key",
      "se-939d7dd8-solobusiness",
    );

    expect(config?.base).toBe("http://localhost:8081");
    expect(whatsAppEndpoint(config!, "/message/sendText/{instance}")).toBe(
      "http://localhost:8081/v1/message/sendText/se-939d7dd8-solobusiness",
    );
  });

  it("requires an API key and rejects malformed URLs", () => {
    expect(resolveWhatsAppConfig(undefined, "test-key")).toBeNull();
    expect(resolveWhatsAppConfig("not a url", "test-key")).toBeNull();
    expect(resolveWhatsAppConfig("http://localhost:8081", undefined)).toBeNull();
  });

  it("rejects public HTTP endpoints but permits loopback HTTP for local development", () => {
    expect(
      resolveWhatsAppConfig(
        "http://72.61.219.156:8081/v1/message/sendText/se-939d7dd8-solobusiness",
        "test-key",
      ),
    ).toBeNull();
    expect(resolveWhatsAppConfig("http://localhost:8081", "test-key")?.base).toBe(
      "http://localhost:8081",
    );
  });
});
