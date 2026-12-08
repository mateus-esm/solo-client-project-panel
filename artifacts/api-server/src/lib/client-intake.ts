import { db } from "@workspace/db";
import { clientIntakeSubmissionsTable, documentsTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";

const RATEIO_DOCUMENT_NAME = "Conta de energia — unidade de rateio";

export const CLIENT_INTAKE_DOCUMENTS = [
  {
    name: "RG ou CNH",
    description: "Documento de identificação do titular, frente e verso quando aplicável.",
  },
  {
    name: "Conta de energia — unidade titular",
    description: "Conta de energia recente da unidade onde o sistema será instalado.",
  },
  {
    name: RATEIO_DOCUMENT_NAME,
    description: "Envie apenas se o projeto distribuir créditos para outra unidade consumidora.",
  },
] as const;

export async function ensureClientIntakeDocuments(projectId: number) {
  const [[submission], existing] = await Promise.all([
    db.select({ data: clientIntakeSubmissionsTable.data })
      .from(clientIntakeSubmissionsTable)
      .where(eq(clientIntakeSubmissionsTable.projectId, projectId))
      .limit(1),
    db.select().from(documentsTable).where(eq(documentsTable.projectId, projectId)),
  ]);
  const data = submission?.data ?? {};
  const rateioUnitCount = Array.isArray(data.unidadesRateio)
    ? Math.max(0, Math.min(20, data.unidadesRateio.length))
    : typeof data.numeroUnidadeConsumidoraRateio === "string" && data.numeroUnidadeConsumidoraRateio.trim()
      ? 1
      : 0;
  const rateioDocuments = Array.from({ length: Math.max(1, rateioUnitCount) }, (_, index) => ({
    name: index === 0 ? RATEIO_DOCUMENT_NAME : `${RATEIO_DOCUMENT_NAME} #${index + 1}`,
    description: `Conta de energia recente da unidade de rateio ${index + 1}.`,
  }));
  const existingNames = new Set(existing.map((document) => document.name));
  const missing = [
    ...CLIENT_INTAKE_DOCUMENTS.filter((document) => document.name !== RATEIO_DOCUMENT_NAME),
    ...rateioDocuments,
  ].filter((document) => !existingNames.has(document.name));

  if (!missing.length) return existing;

  const created = await db
    .insert(documentsTable)
    .values(
      missing.map((document) => ({
        projectId,
        name: document.name,
        type: "pending_upload",
        category: "entrada",
        displayCategory: "cliente",
        required: !document.name.startsWith(RATEIO_DOCUMENT_NAME),
        description: document.description,
      })),
    )
    .returning();

  return [...existing, ...created];
}