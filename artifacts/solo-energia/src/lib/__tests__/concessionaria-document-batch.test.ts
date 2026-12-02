import { describe, expect, it, vi } from "vitest";
import { uploadBatchIndependently } from "../concessionaria-document-batch";

describe("concessionaria document batch uploads", () => {
  it("keeps successful files and continues after an individual upload fails", async () => {
    const items = [{ key: "one" }, { key: "two" }, { key: "three" }];
    const upload = vi.fn(async (item: { key: string }) => {
      if (item.key === "two") throw new Error("Falha temporária");
      return `saved-${item.key}`;
    });
    const onOutcome = vi.fn();

    const outcomes = await uploadBatchIndependently(items, upload, onOutcome);

    expect(upload).toHaveBeenCalledTimes(3);
    expect(outcomes).toEqual([
      { item: items[0], status: "completed", value: "saved-one" },
      { item: items[1], status: "failed", error: "Falha temporária" },
      { item: items[2], status: "completed", value: "saved-three" },
    ]);
    expect(onOutcome).toHaveBeenCalledTimes(3);
    expect(outcomes.filter((outcome) => outcome.status === "completed")).toHaveLength(2);
  });
});
