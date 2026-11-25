type HomologacaoProjectScope = {
  stage: string;
  subStage?: string | null;
  homologacaoTechnicianId?: number | null;
};

// The administrative list includes assigned work throughout its lifecycle,
// including project preparation, pending work, and completed/payment history.
export function isHomologacaoProject(project: HomologacaoProjectScope): boolean {
  return project.stage === "projeto_homologacao"
    || (project.subStage ?? "").startsWith("homologacao_")
    || project.homologacaoTechnicianId != null;
}
