export const HOMOLOGACAO_PLANT_SAFE_KEYS = [
  "id",
  "projectId",
  "name",
  "tipoUsina",
  "concessionaria",
  "concessionariaId",
  "enderecoInstalacao",
  "city",
  "state",
  "potenciaInstaladaKwp",
  "moduloFabricante",
  "moduloPotenciaW",
  "moduloQuantidade",
  "inversorFabricante",
  "inversorPotenciaKw",
  "inversorQuantidade",
  "tipoEstrutura",
  "disjuntor",
  "padraoEntradaEnel",
  "distanciaAtePadraoM",
  "fotoPadraoObjectPath",
  "fotoQuadroCasaObjectPath",
  "observacoesTecnicasFechamento",
  "isExpansao",
  "equipamentosExistentes",
  "fichaHomologacaoAnteriorObjectPath",
  "propostaAnteriorObjectPath",
  "listaMateriaisObjectPath",
] as const;

export const HOMOLOGACAO_TECHNICIAN_PLANT_UPLOAD_FIELDS = {
  fotoPadrao: "fotoPadraoObjectPath",
  fotoQuadroCasa: "fotoQuadroCasaObjectPath",
} as const;

export function toSafeHomologacaoPlant(
  plant: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!plant) return null;
  return Object.fromEntries(
    HOMOLOGACAO_PLANT_SAFE_KEYS
      .filter((key) => Object.hasOwn(plant, key))
      .map((key) => [key, plant[key]]),
  );
}

export function isAssignedHomologacaoPlantFile(input: {
  assignedTechnicianId: number | null;
  sessionTechnicianId: number;
  requestedObjectPath: string;
  storedObjectPaths: Array<string | null>;
}): boolean {
  return input.assignedTechnicianId === input.sessionTechnicianId
    && input.storedObjectPaths.includes(input.requestedObjectPath);
}
