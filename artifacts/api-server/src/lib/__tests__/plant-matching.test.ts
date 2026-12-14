import { describe, it, expect } from "vitest";
import { normalizeName, scoreMatch, bestMatch, type Candidate, type ProviderSide } from "../plant-matching";

const cand = (over: Partial<Candidate>): Candidate => ({
  plantId: 1,
  clientName: "Fulano",
  plantName: null,
  kwp: null,
  city: null,
  soloappId: null,
  ...over,
});
const prov = (over: Partial<ProviderSide>): ProviderSide => ({
  name: "Fulano",
  kwp: null,
  city: null,
  soloappLinkedClientId: null,
  ...over,
});

describe("normalizeName", () => {
  it("drops accents, power and filler words", () => {
    expect(normalizeName("Residência José Brasil - 7.4 kWp")).toBe("jose brasil");
    expect(normalizeName("USINA  Icaraí Home Center LTDA")).toBe("icarai home center");
    expect(normalizeName("Chanderliê - 8,68 kWp")).toBe("chanderlie");
  });
});

describe("scoreMatch", () => {
  it("scores a near-identical name with matching power high", () => {
    const { score } = scoreMatch(
      prov({ name: "Samia Sombra", kwp: 11.2, city: "Fortaleza" }),
      cand({ clientName: "Samira Sombra", plantName: "Samira Sombra - 11.16 kWp", kwp: 11.16, city: "Fortaleza" }),
    );
    expect(score).toBeGreaterThanOrEqual(80);
  });

  it("gives 100 when the Solo App already links the plant to this client", () => {
    expect(
      scoreMatch(prov({ name: "xyz", soloappLinkedClientId: "client_9" }), cand({ clientName: "Outro", soloappId: "client_9" })),
    ).toEqual({ score: 100, reason: "já vinculado no Solo App" });
  });

  it("explains the score", () => {
    const { reason } = scoreMatch(prov({ name: "Lanna", kwp: 6 }), cand({ clientName: "Lanna", kwp: 6 }));
    expect(reason).toMatch(/nome/);
    expect(reason).toMatch(/kWp/);
  });
});

describe("false positives seen in the real inventory", () => {
  it("ignores connector words like da/de/dos", () => {
    expect(normalizeName("Casa da Praia")).toBe("praia");
    const { score } = scoreMatch(prov({ name: "Casa da Praia", kwp: 6 }), cand({ clientName: "Jose Alberto Sousa Da Silva", kwp: 6.6 }));
    expect(score).toBeLessThan(50);
  });

  it("does not take marcelo for marcos", () => {
    expect(bestMatch(prov({ name: "marcelo", kwp: 5 }), [cand({ clientName: "Marcos George", kwp: 5.6 })])).toBeNull();
  });
});

describe("bestMatch", () => {
  it("returns null for a generic plant name", () => {
    expect(bestMatch(prov({ name: "Usina 01" }), [cand({ clientName: "José Brasil" }), cand({ plantId: 2, clientName: "Lanna" })])).toBeNull();
  });

  it("breaks a tie by the closest power", () => {
    const m = bestMatch(prov({ name: "Leandro Ribeiro", kwp: 8.5 }), [
      cand({ plantId: 1, clientName: "Leandro Ribeiro", kwp: 5 }),
      cand({ plantId: 2, clientName: "Leandro Ribeiro", kwp: 8.5 }),
    ]);
    expect(m?.plantId).toBe(2);
  });

  it("matches a provider name that carries extra words", () => {
    const m = bestMatch(prov({ name: "Residencia Kepler Pascoal", kwp: 8.4 }), [
      cand({ plantId: 7, clientName: "Kepler Pascoal", kwp: 8.5 }),
      cand({ plantId: 8, clientName: "Ricardo Mendes", kwp: 8.5 }),
    ]);
    expect(m?.plantId).toBe(7);
  });
});
