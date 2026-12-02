export type ConcessionariaCandidate = {
  id: number;
  name: string;
  state: string;
};

export function matchConcessionaria<T extends ConcessionariaCandidate>(
  candidates: T[],
  plantName: string | null | undefined,
  plantState: string | null | undefined,
): T | null {
  const normalizedName = plantName?.trim().toLocaleLowerCase("pt-BR");
  if (!normalizedName) return null;
  const sameName = candidates.filter(
    (candidate) => candidate.name.trim().toLocaleLowerCase("pt-BR") === normalizedName,
  );
  const normalizedState = plantState?.trim().toUpperCase();
  if (normalizedState) {
    const sameState = sameName.filter(
      (candidate) => candidate.state.trim().toUpperCase() === normalizedState,
    );
    return sameState.length === 1 ? sameState[0] : null;
  }
  return sameName.length === 1 ? sameName[0] : null;
}

export function defaultConcessionariaTrackingLink(
  currentLink: string | null | undefined,
  defaultLink: string | null | undefined,
): string | null {
  if (currentLink?.trim()) return null;
  return defaultLink?.trim() || null;
}

export function ownsConcessionariaDocument(
  document: { id: number; concessionariaId: number | null } | null | undefined,
  concessionariaId: number,
  documentId: number,
): boolean {
  return document?.id === documentId && document.concessionariaId === concessionariaId;
}
