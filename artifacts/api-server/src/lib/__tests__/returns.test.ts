import { describe, expect, it } from "vitest";
import { closeReturnSchema, isFinalReturnStatus, openReturnSchema, updateReturnSchema } from "../returns";

describe("service return rules", () => {
  it("requires a meaningful reason to open a return", () => {
    expect(openReturnSchema.safeParse({ reason: "Inversor com defeito" }).success).toBe(true);
    expect(openReturnSchema.safeParse({ reason: " " }).success).toBe(false);
  });
  it("requires a resolution note to close", () => {
    expect(closeReturnSchema.safeParse({ resolutionNote: "" }).success).toBe(false);
    expect(closeReturnSchema.safeParse({ resolutionNote: "Troca realizada" }).success).toBe(true);
  });
  it("allows clearing the schedule and team on update", () => {
    const parsed = updateReturnSchema.safeParse({ scheduledAt: null, accountId: null });
    expect(parsed.success).toBe(true);
  });
  it("treats concluded and cancelled returns as final", () => {
    expect(isFinalReturnStatus("concluido")).toBe(true);
    expect(isFinalReturnStatus("cancelado")).toBe(true);
    expect(isFinalReturnStatus("agendado")).toBe(false);
  });
});
