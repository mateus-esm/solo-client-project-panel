export type BatchUploadOutcome<T, I extends { key: string }> =
  | { item: I; status: "completed"; value: T }
  | { item: I; status: "failed"; error: string };

export async function uploadBatchIndependently<T, I extends { key: string }>(
  items: readonly I[],
  upload: (item: I) => Promise<T>,
  onOutcome?: (outcome: BatchUploadOutcome<T, I>) => void,
): Promise<BatchUploadOutcome<T, I>[]> {
  const outcomes: BatchUploadOutcome<T, I>[] = [];
  for (const item of items) {
    try {
      const outcome: BatchUploadOutcome<T, I> = { item, status: "completed", value: await upload(item) };
      outcomes.push(outcome);
      onOutcome?.(outcome);
    } catch (cause) {
      const outcome: BatchUploadOutcome<T, I> = {
        item,
        status: "failed",
        error: cause instanceof Error ? cause.message : "Falha no envio.",
      };
      outcomes.push(outcome);
      onOutcome?.(outcome);
    }
  }
  return outcomes;
}
