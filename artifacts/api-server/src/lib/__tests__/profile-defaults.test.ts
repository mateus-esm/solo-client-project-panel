import { describe, expect, it } from "vitest";
import { z } from "zod/v4";
import { fillProfileDefaults, profileDefaultsShape, resolveAssignedContactPhone } from "../profile-defaults";

describe("profile defaults", () => {
  it("uses a project-specific phone even if the profile phone differs or is absent", () => {
    expect(resolveAssignedContactPhone("5585999990001", "5585999990000")).toBe("5585999990001");
    expect(resolveAssignedContactPhone("5585999990001", null)).toBe("5585999990001");
    expect(resolveAssignedContactPhone(null, "5585999990000")).toBe("5585999990000");
    expect(resolveAssignedContactPhone("", "5585999990000")).toBe("");
    expect(resolveAssignedContactPhone(null, null)).toBeNull();
  });
  it("fills only missing or blank fields", () => {
    expect(fillProfileDefaults(
      { forma: " ", pix: null, bank: "Project bank" }, {},
      { forma: "PIX", pix: "profile-key", bank: "Profile bank" },
    )).toEqual({ forma: "PIX", pix: "profile-key" });
  });
  it("preserves explicit edits including deliberately cleared fields", () => {
    expect(fillProfileDefaults({}, { forma: "", pix: null, bank: "Manual" },
      { forma: "PIX", pix: "key", bank: "Bank" })).toEqual({});
  });
  it("leaves legacy blank profiles usable", () => {
    expect(fillProfileDefaults({}, {}, { pix: null, forma: "", bank: undefined })).toEqual({});
    expect(z.object(profileDefaultsShape).safeParse({}).success).toBe(true);
  });
  it("validates email and group identity without requiring an association", () => {
    const schema = z.object(profileDefaultsShape);
    expect(schema.safeParse({ contactEmail: "", whatsappGroupJid: "" }).success).toBe(true);
    expect(schema.safeParse({ contactEmail: "invalid" }).success).toBe(false);
    expect(schema.safeParse({ whatsappGroupJid: "123@s.whatsapp.net" }).success).toBe(false);
    expect(schema.safeParse({ whatsappGroupJid: "123-456@g.us" }).success).toBe(true);
  });
});
