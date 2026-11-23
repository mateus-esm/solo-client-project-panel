import { describe, expect, it } from "vitest";
import { summarizeClientPayments } from "../client-payment-summary";

describe("client payment summary", () => {
  const rows = [
    { amount: 100, status: "paid" },
    { amount: 100, status: "pending" },
    { amount: 100, status: "pending" },
  ];

  it("counts a credit-card sale in full for Solo", () => {
    expect(summarizeClientPayments("cartao", rows)).toEqual({
      planTotal: 300,
      received: 300,
      remaining: 0,
    });
  });

  it("counts only paid installments in a direct payment plan", () => {
    expect(summarizeClientPayments("parcelado_solo", rows)).toEqual({
      planTotal: 300,
      received: 100,
      remaining: 200,
    });
  });

  it("returns no summary when no payment plan rows exist", () => {
    expect(summarizeClientPayments("avista", [])).toBeNull();
  });
});
