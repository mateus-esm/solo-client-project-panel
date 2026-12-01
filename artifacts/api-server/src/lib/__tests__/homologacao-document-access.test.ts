import { describe, expect, it } from "vitest";
import { canClientAccessHomologacaoDocumentObject } from "../homologacao-document-access";

const doc = {
  projectId: 12,
  objectPath: "/objects/signed-doc",
  signatureStatus: "sent",
  signatureReleasedAt: null as Date | null,
  signatureResubmissionObjectPath: null as string | null,
};

describe("client access to homologation signature files", () => {
  it("hides the source file until a manager releases it", () => {
    expect(canClientAccessHomologacaoDocumentObject({
      sessionProjectId: 12,
      requestedObjectPath: "/objects/signed-doc",
      document: doc,
    })).toBe(false);
  });

  it("allows the released current version but not the archived original", () => {
    const released = { ...doc, signatureReleasedAt: new Date("2026-12-01T12:00:00Z") };
    expect(canClientAccessHomologacaoDocumentObject({
      sessionProjectId: 12,
      requestedObjectPath: "/objects/signed-doc",
      document: released,
    })).toBe(true);
    expect(canClientAccessHomologacaoDocumentObject({
      sessionProjectId: 12,
      requestedObjectPath: "/objects/original-doc",
      document: released,
    })).toBe(false);
  });

  it("limits file access to the client's own project and own resubmission", () => {
    expect(canClientAccessHomologacaoDocumentObject({
      sessionProjectId: 99,
      requestedObjectPath: "/objects/signed-doc",
      document: { ...doc, signatureReleasedAt: new Date() },
    })).toBe(false);
    expect(canClientAccessHomologacaoDocumentObject({
      sessionProjectId: 12,
      requestedObjectPath: "/objects/client-upload",
      document: {
        ...doc,
        signatureStatus: "client_signed_pending_review",
        signatureResubmissionObjectPath: "/objects/client-upload",
      },
    })).toBe(true);
    expect(canClientAccessHomologacaoDocumentObject({
      sessionProjectId: 12,
      requestedObjectPath: "/objects/client-upload",
      document: {
        ...doc,
        signatureStatus: "sent",
        signatureResubmissionObjectPath: "/objects/client-upload",
      },
    })).toBe(false);
  });
});
