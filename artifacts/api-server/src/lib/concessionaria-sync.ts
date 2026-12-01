import { db } from "@workspace/db";
import { concessionariasTable, homologacaoProcessosTable, plantsTable } from "@workspace/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { defaultConcessionariaTrackingLink } from "./concessionarias";

export async function fillConcessionariaTrackingLink(projectId: number): Promise<void> {
  const [row] = await db.select({
    currentLink: homologacaoProcessosTable.linksEnel,
    defaultLink: concessionariasTable.trackingUrl,
  }).from(homologacaoProcessosTable)
    .innerJoin(plantsTable, eq(plantsTable.projectId, homologacaoProcessosTable.projectId))
    .innerJoin(concessionariasTable, eq(plantsTable.concessionariaId, concessionariasTable.id))
    .where(eq(homologacaoProcessosTable.projectId, projectId))
    .limit(1);
  if (!row) return;
  const defaultLink = defaultConcessionariaTrackingLink(row.currentLink, row.defaultLink);
  if (!defaultLink) return;
  await db.update(homologacaoProcessosTable)
    .set({ linksEnel: defaultLink, updatedAt: new Date() })
    .where(and(
      eq(homologacaoProcessosTable.projectId, projectId),
      sql`(${homologacaoProcessosTable.linksEnel} IS NULL OR trim(${homologacaoProcessosTable.linksEnel}) = '')`,
    ));
}

export async function syncConcessionariaTrackingLinks(concessionariaId: number): Promise<void> {
  const plants = await db.select({ projectId: plantsTable.projectId })
    .from(plantsTable).where(eq(plantsTable.concessionariaId, concessionariaId));
  await Promise.all(
    plants.filter((plant) => plant.projectId != null)
      .map((plant) => fillConcessionariaTrackingLink(plant.projectId!)),
  );
}
