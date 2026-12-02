import { describe, expect, it } from "vitest";
import {
  defaultConcessionariaTrackingLink,
  matchConcessionaria,
  ownsConcessionariaDocument,
} from "../concessionarias";

describe("concessionaria matching and document access", () => {
  const candidates = [
    { id: 1, name: "Enel", state: "CE" },
    { id: 2, name: "Enel", state: "RJ" },
    { id: 3, name: "Neoenergia", state: "BA" },
  ];

  it("matches plant utility names case-insensitively and uses the state when needed", () => {
    expect(matchConcessionaria(candidates, " enel ", "ce")?.id).toBe(1);
    expect(matchConcessionaria(candidates, "NEOENERGIA", "BA")?.id).toBe(3);
  });

  it("does not guess when a plant name is ambiguous without a state", () => {
    expect(matchConcessionaria(candidates, "Enel", null)).toBeNull();
    expect(matchConcessionaria(candidates, "Missing Utility", "CE")).toBeNull();
  });

  it("adds the default tracking link only when the process link is blank", () => {
    expect(defaultConcessionariaTrackingLink("  ", " https://utility.example/status ")).toBe("https://utility.example/status");
    expect(defaultConcessionariaTrackingLink("https://manual.example/one", "https://utility.example/status")).toBeNull();
    expect(defaultConcessionariaTrackingLink(null, null)).toBeNull();
  });

  it("allows downloads only for a document belonging to the requested utility", () => {
    const document = { id: 41, concessionariaId: 8 };
    expect(ownsConcessionariaDocument(document, 8, 41)).toBe(true);
    expect(ownsConcessionariaDocument(document, 9, 41)).toBe(false);
    expect(ownsConcessionariaDocument(document, 8, 42)).toBe(false);
    expect(ownsConcessionariaDocument({ id: 41, concessionariaId: null }, 8, 41)).toBe(false);
    expect(ownsConcessionariaDocument(null, 8, 41)).toBe(false);
  });
});
