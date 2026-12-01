export function canClientAccessHomologacaoDocumentObject(input: {
  sessionProjectId: number;
  requestedObjectPath: string;
  document: {
    projectId: number;
    objectPath: string | null;
    signatureStatus: string | null;
    signatureReleasedAt: Date | null;
    signatureResubmissionObjectPath: string | null;
  };
}): boolean {
  const { document, requestedObjectPath, sessionProjectId } = input;
  if (document.projectId !== sessionProjectId) return false;
  if (document.objectPath === requestedObjectPath) {
    return !document.signatureStatus || Boolean(document.signatureReleasedAt);
  }
  return document.signatureResubmissionObjectPath === requestedObjectPath
    && document.signatureStatus === "client_signed_pending_review";
}
