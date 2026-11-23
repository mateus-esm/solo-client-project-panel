/**
 * Visita Técnica → lista de materiais → cotação → compra → entrega/retirada →
 * liberação do serviço de execução.
 *
 * `loadMaterialChain` devolve a visão completa (uso interno, com compras).
 * `toTeamChain` devolve só o que a equipe pode ver: etapas, itens e motivo do
 * bloqueio — nunca fornecedor, valores ou dados de compra.
 */
import { db } from "@workspace/db";
import {
  servicesTable,
  serviceMaterialItemsTable,
  projectPurchasesTable,
  suppliersTable,
  type ServiceMaterialItem,
} from "@workspace/db/schema";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod/v4";
import { serviceChecklistKey } from "./service-checklists";

export const materialItemsSchema = z.object({
  items: z
    .array(
      z.object({
        descricao: z.string().trim().min(1).max(200),
        quantidade: z.number().positive().max(1_000_000),
        unidade: z.string().trim().min(1).max(20).default("un"),
      }),
    )
    .max(200),
});

export function isVisitType(tipoServico: string | null | undefined): boolean {
  return serviceChecklistKey(tipoServico) === "visita_tecnica";
}

export type ChainStepKey = "visita" | "lista" | "cotacao" | "compra" | "entrega" | "liberado";
export const CHAIN_STEP_LABELS: Record<ChainStepKey, string> = {
  visita: "Visita técnica concluída",
  lista: "Lista de materiais",
  cotacao: "Cotação com fornecedor",
  compra: "Compra realizada",
  entrega: "Entrega ou retirada programada",
  liberado: "Material no local — serviço liberado",
};
const STEP_ORDER: ChainStepKey[] = ["visita", "lista", "cotacao", "compra", "entrega", "liberado"];

const BLOCK_REASON: Record<ChainStepKey, string> = {
  visita: "A visita técnica ainda não foi concluída.",
  lista: "A visita não registrou a lista de materiais.",
  cotacao: "A lista de materiais ainda não virou cotação.",
  compra: "Os materiais ainda não foram comprados.",
  entrega: "A entrega ou retirada dos materiais ainda não foi programada.",
  liberado: "Aguardando a confirmação de que os materiais chegaram ao local.",
};

export async function loadMaterialItems(visitServiceId: number): Promise<ServiceMaterialItem[]> {
  return db
    .select()
    .from(serviceMaterialItemsTable)
    .where(eq(serviceMaterialItemsTable.visitServiceId, visitServiceId))
    .orderBy(asc(serviceMaterialItemsTable.id));
}

/** Motivo de bloqueio se a lista da visita já virou cotação/compra. */
export async function materialListLockReason(visitServiceId: number): Promise<string | null> {
  const [visit] = await db
    .select({ execucaoServicoId: servicesTable.execucaoServicoId })
    .from(servicesTable)
    .where(eq(servicesTable.id, visitServiceId));
  if (!visit || visit.execucaoServicoId == null) return null;
  const [purchase] = await db
    .select({ id: projectPurchasesTable.id })
    .from(projectPurchasesTable)
    .where(eq(projectPurchasesTable.serviceId, visit.execucaoServicoId))
    .limit(1);
  return purchase
    ? "A lista já virou cotação/compra e não pode mais ser alterada. Remova a cotação para revisar a lista."
    : null;
}

export async function replaceMaterialItems(
  visitServiceId: number,
  items: z.infer<typeof materialItemsSchema>["items"],
) {
  await db.transaction(async (tx) => {
    await tx
      .delete(serviceMaterialItemsTable)
      .where(eq(serviceMaterialItemsTable.visitServiceId, visitServiceId));
    if (items.length) {
      await tx
        .insert(serviceMaterialItemsTable)
        .values(items.map((i) => ({ ...i, visitServiceId })));
    }
  });
  return loadMaterialItems(visitServiceId);
}

/** Texto da lista, usado como descrição da cotação/compra. */
export function formatMaterialList(items: Pick<ServiceMaterialItem, "descricao" | "quantidade" | "unidade">[]) {
  return items.map((i) => `${i.quantidade} ${i.unidade} — ${i.descricao}`).join("; ");
}

/** Resolve o serviço de execução e as visitas ligadas a partir de qualquer ponta. */
async function resolveLinks(serviceId: number) {
  const [service] = await db.select().from(servicesTable).where(eq(servicesTable.id, serviceId));
  if (!service) return null;
  let execId: number | null;
  let visits: (typeof service)[];
  if (service.execucaoServicoId != null) {
    execId = service.execucaoServicoId;
    visits = await db
      .select()
      .from(servicesTable)
      .where(eq(servicesTable.execucaoServicoId, execId))
      .orderBy(asc(servicesTable.id));
  } else {
    execId = service.id;
    visits = await db
      .select()
      .from(servicesTable)
      .where(eq(servicesTable.execucaoServicoId, service.id))
      .orderBy(asc(servicesTable.id));
  }
  return { service, execId, visits };
}

export async function loadMaterialChain(serviceId: number) {
  const links = await resolveLinks(serviceId);
  if (!links || links.visits.length === 0) return null;
  const { execId, visits } = links;
  const visitIds = visits.map((v) => v.id);
  const items = await db
    .select()
    .from(serviceMaterialItemsTable)
    .where(inArray(serviceMaterialItemsTable.visitServiceId, visitIds))
    .orderBy(asc(serviceMaterialItemsTable.id));
  const purchaseRows = execId
    ? await db
        .select({ purchase: projectPurchasesTable, supplierName: suppliersTable.name })
        .from(projectPurchasesTable)
        .leftJoin(suppliersTable, eq(projectPurchasesTable.supplierId, suppliersTable.id))
        .where(eq(projectPurchasesTable.serviceId, execId))
        .orderBy(asc(projectPurchasesTable.id))
    : [];
  const purchases = purchaseRows.map((r) => ({ ...r.purchase, supplierName: r.supplierName ?? "(removido)" }));

  const done: Record<ChainStepKey, boolean> = {
    visita: visits.every((v) => v.status === "Concluído"),
    lista: items.length > 0,
    cotacao: purchases.length > 0,
    compra: purchases.length > 0 && purchases.every((p) => p.status !== "cotacao"),
    entrega:
      purchases.length > 0 &&
      purchases.every((p) => p.status === "logistica_programada" || p.status === "recebida"),
    liberado: purchases.length > 0 && purchases.every((p) => p.status === "recebida"),
  };
  // Cada etapa só conta se todas as anteriores estão concluídas.
  let blocked: ChainStepKey | null = null;
  const steps = STEP_ORDER.map((key) => {
    const complete = blocked === null && done[key];
    if (blocked === null && !done[key]) blocked = key;
    return { key, label: CHAIN_STEP_LABELS[key], done: complete };
  });
  const firstPending = blocked as ChainStepKey | null;
  const isVisit = links.service.execucaoServicoId != null;
  return {
    executionServiceId: execId,
    visitServiceIds: visitIds,
    /** Agregado de todas as visitas (base da cotação). */
    items,
    /** Itens da própria visita consultada — a única lista editável por ela. */
    ownItems: isVisit ? items.filter((i) => i.visitServiceId === serviceId) : [],
    /** Com cotação/compra criada a lista fica congelada. */
    listaTravada: purchases.length > 0,
    purchases,
    steps,
    liberado: firstPending === null,
    motivo: firstPending ? BLOCK_REASON[firstPending] : null,
  };
}

/** Bloqueio de liberação: só vale para serviços que têm visita técnica ligada. */
export async function executionReleaseGate(
  serviceId: number,
): Promise<{ liberado: boolean; motivo: string | null }> {
  const [service] = await db
    .select({ execucaoServicoId: servicesTable.execucaoServicoId })
    .from(servicesTable)
    .where(eq(servicesTable.id, serviceId));
  // A própria visita nunca é bloqueada pela cadeia que ela libera.
  if (!service || service.execucaoServicoId != null) return { liberado: true, motivo: null };
  const chain = await loadMaterialChain(serviceId);
  if (!chain) return { liberado: true, motivo: null };
  return { liberado: chain.liberado, motivo: chain.motivo };
}

/** Visão segura para a equipe: sem compras, fornecedores ou valores. */
export async function toTeamChain(serviceId: number) {
  const chain = await loadMaterialChain(serviceId);
  if (!chain) return null;
  return {
    executionServiceId: chain.executionServiceId,
    listaTravada: chain.listaTravada,
    items: (chain.visitServiceIds.includes(serviceId) ? chain.ownItems : chain.items).map((i) => ({
      id: i.id,
      descricao: i.descricao,
      quantidade: i.quantidade,
      unidade: i.unidade,
    })),
    steps: chain.steps,
    liberado: chain.liberado,
    motivo: chain.motivo,
  };
}

export async function validateVisitLink(
  visit: { id: number; projectId: number | null; tipoServico: string | null },
  targetId: number,
): Promise<string | null> {
  if (!isVisitType(visit.tipoServico)) return "Só uma Visita Técnica pode liberar um serviço de execução.";
  if (targetId === visit.id) return "A visita não pode liberar a si mesma.";
  const [target] = await db
    .select({ projectId: servicesTable.projectId, tipoServico: servicesTable.tipoServico })
    .from(servicesTable)
    .where(and(eq(servicesTable.id, targetId)));
  if (!target) return "Serviço de execução não encontrado.";
  if (visit.projectId == null || target.projectId !== visit.projectId) {
    return "O serviço de execução precisa ser do mesmo projeto da visita.";
  }
  if (isVisitType(target.tipoServico)) return "Selecione um serviço de execução, não outra visita.";
  return null;
}
