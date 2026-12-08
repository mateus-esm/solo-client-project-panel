import { Router, type IRouter, type RequestHandler } from "express";
import { Readable } from "stream";
import multer from "multer";
import { db } from "@workspace/db";
import {
  homologacaoTechniciansTable,
  homologacaoProjectContractsTable,
  homologacaoProcessosTable,
  homologacaoStageHistoryTable,
  homologacaoExtraServicesTable,
  HOMOLOGACAO_KANBAN_STAGES,
  HOMOLOGACAO_KANBAN_MAIN_STAGES,
  buildDefaultHomologacaoDates,
  defaultSubStage,
  normalizeHomologacaoStage,
  HOMOLOGACAO_TECHNICIAN_PROJECT_PATCH_SCHEMA,
  isHomologacaoProject,
  homologacaoWorkflowDocumentKind,
  isHomologacaoSignatureDocumentName,
  isHomologacaoWorkflowDocumentName,
  projectsTable,
  documentsTable,
  clientIntakeSubmissionsTable,
  servicesTable,
  projectChecklistItemsTable,
  plantsTable,
  concessionariasTable,
  concessionariaDocumentsTable,
  whatsappGroupsTable,
} from "@workspace/db/schema";
import { eq, and, asc, desc, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod/v4";
import { ObjectStorageService } from "../lib/objectStorage";
import {
  matchConcessionaria,
  ownsConcessionariaDocument,
} from "../lib/concessionarias";
import { fillConcessionariaTrackingLink } from "../lib/concessionaria-sync";
import { searchConcessionariaNorms, type NormSearchScope } from "../lib/concessionaria-norms";
import { answerConcessionariaNormQuestion } from "../lib/concessionaria-norm-answer";
import { validateNormSearchQuery } from "../lib/concessionaria-pdf";
import {
  hashPassword,
  verifyPassword,
  createHomologacaoSession,
  deleteHomologacaoSession,
  requireHomologacao,
  HOMOLOGACAO_COOKIE,
  type AuthenticatedRequest,
} from "../lib/homologacaoAuth";
import { ensureClientIntakeDocuments } from "../lib/client-intake";
import {
  HOMOLOGACAO_TECHNICIAN_PLANT_UPLOAD_FIELDS,
  toSafeHomologacaoPlant,
} from "../lib/homologacao-plant";
import {
  getProjectLocalDate,
  getProjectTimeZone,
  isDeadlineCurrentWeekOrOverdue,
  missingHomologacaoDetails,
} from "../lib/homologacao-details";
import { isValidCpf, signServiceContractSchema } from "../lib/service-proposal";
import { sendWhatsApp } from "../lib/notifications";
import { buildHomologacaoDocumentUploadedAlert } from "../lib/messaging";
import { sendText } from "../lib/whatsmiau";
import {
  autoAdvanceHomologacao,
  getHomologacaoWorkflowView,
  getHomologacaoWorkflowViews,
  moveHomologacaoStage,
  type HomologacaoStageActor,
} from "../lib/homologacao-workflow";
import {
  expectedHomologacaoPaymentDate,
  getHomologacaoFinanceRange,
  summarizeHomologacaoFinanceRows,
  type FinancePeriod,
} from "../lib/homologacao-finance";

const router: IRouter = Router();

const objectStorage = new ObjectStorageService();
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ALLOWED_CONTENT_TYPES = ["application/pdf", "image/jpeg", "image/png"];
const _upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_SIZE } });
const uploadSingle: RequestHandler = (req, res, next) => {
  _upload.single("file")(req, res, (err) => {
    if (err) {
      res.status(400).json({ message: "Arquivo inválido ou muito grande (máx. 10MB)" });
      return;
    }
    next();
  });
};

/**
 * Stages a homologação technician may transition a project to.
 * They cannot jump a project to an unrelated pipeline stage.
 */
/**
 * A technician's portal is assignment-scoped, not stage-scoped. The admin
 * pipeline is the source of truth for the current project stage; filtering
 * here by a legacy homologação sub-stage made assigned projects disappear as
 * soon as the admin advanced them or when they were assigned from another
 * pipeline column.
 */
const assignedProjectWhere = (technicianId: number) =>
  eq(projectsTable.homologacaoTechnicianId, technicianId);

// ─── Auth ─────────────────────────────────────────────────────────────────────

router.post("/homologacao/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body as { email?: string; password?: string };
    if (!email || !password) {
      res.status(400).json({ message: "Email e senha são obrigatórios" });
      return;
    }
    const [tech] = await db
      .select()
      .from(homologacaoTechniciansTable)
      .where(eq(homologacaoTechniciansTable.email, email.toLowerCase().trim()))
      .limit(1);

    if (!tech || !verifyPassword(password, tech.passwordHash)) {
      res.status(401).json({ message: "Credenciais inválidas" });
      return;
    }

    const token = await createHomologacaoSession(tech.id);
    res.cookie(HOMOLOGACAO_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: "/",
    });
    res.json({ ok: true, name: tech.name, email: tech.email });
  } catch (err) {
    req.log.error({ err }, "Homologacao login failed");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/homologacao/auth/dev-login", async (req, res) => {
  if (process.env.NODE_ENV === "production") {
    res.status(404).json({ message: "Not found" });
    return;
  }

  try {
    const [technician] = await db
      .select()
      .from(homologacaoTechniciansTable)
      .limit(1);

    if (!technician) {
      res.status(404).json({ message: "Nenhum técnico de homologação cadastrado" });
      return;
    }

    const token = await createHomologacaoSession(technician.id);
    res.cookie(HOMOLOGACAO_COOKIE, token, {
      httpOnly: true,
      secure: false,
      sameSite: "lax",
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: "/",
    });
    res.json({ ok: true, dev: true, name: technician.name, email: technician.email });
  } catch (err) {
    req.log.error({ err }, "Homologacao dev login failed");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/homologacao/auth/logout", async (req, res) => {
  const token = req.cookies?.[HOMOLOGACAO_COOKIE];
  if (token) await deleteHomologacaoSession(token);
  res.clearCookie(HOMOLOGACAO_COOKIE, { path: "/" });
  res.json({ ok: true });
});

router.get("/homologacao/auth/check", requireHomologacao, (req: AuthenticatedRequest, res) => {
  res.json({ ok: true, name: req.technician!.name, email: req.technician!.email });
});

router.get("/homologacao/concessionarias", requireHomologacao, async (req, res) => {
  try {
    const [rows, documents] = await Promise.all([
      db.select().from(concessionariasTable).orderBy(
        asc(concessionariasTable.state),
        asc(concessionariasTable.name),
      ),
      db.select({
        id: concessionariaDocumentsTable.id,
        concessionariaId: concessionariaDocumentsTable.concessionariaId,
        name: concessionariaDocumentsTable.name,
        title: concessionariaDocumentsTable.title,
        contentType: concessionariaDocumentsTable.contentType,
        sourceUrl: concessionariaDocumentsTable.sourceUrl,
        versionLabel: concessionariaDocumentsTable.versionLabel,
        referenceDate: concessionariaDocumentsTable.referenceDate,
        indexStatus: concessionariaDocumentsTable.indexStatus,
        indexError: concessionariaDocumentsTable.indexError,
      }).from(concessionariaDocumentsTable).orderBy(asc(concessionariaDocumentsTable.id)),
    ]);
    res.json(rows.map((row) => ({
      ...row,
      documents: documents
        .filter((document) => document.concessionariaId === row.id)
        .map(({ id, name, title, contentType, sourceUrl, versionLabel, referenceDate, indexStatus, indexError }) => ({
          id,
          name,
          title,
          contentType,
          sourceUrl,
          versionLabel,
          referenceDate,
          indexStatus,
          indexError,
          downloadUrl: `/api/homologacao/concessionarias/${row.id}/documents/${id}/download`,
        })),
    })));
  } catch (err) {
    req.log.error({ err }, "Failed to list technician concessionarias");
    res.status(500).json({ message: "Não foi possível carregar as concessionárias" });
  }
});

const homologacaoNormScopeSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("aneel") }),
  z.object({ type: z.literal("concessionaria"), id: z.number().int().positive() }),
]);

function parseHomologacaoNormRequest(body: unknown): { query: string; scope: NormSearchScope } | null {
  if (!body || typeof body !== "object") return null;
  const value = body as Record<string, unknown>;
  const query = validateNormSearchQuery(value.query);
  const scope = homologacaoNormScopeSchema.safeParse(value.scope);
  return query && scope.success ? { query, scope: scope.data } : null;
}

function homologacaoNormDownloadUrl(match: { concessionariaId: number | null; documentId: number }) {
  return match.concessionariaId === null
    ? `/api/homologacao/concessionarias/aneel/documents/${match.documentId}/download?inline=true`
    : `/api/homologacao/concessionarias/${match.concessionariaId}/documents/${match.documentId}/download?inline=true`;
}

router.post("/homologacao/concessionarias/normas/search", requireHomologacao, async (req, res) => {
  const request = parseHomologacaoNormRequest(req.body);
  if (!request) {
    res.status(400).json({ message: "Informe uma busca válida e selecione uma concessionária ou as normas da ANEEL." });
    return;
  }
  try {
    const result = await searchConcessionariaNorms(request.query, request.scope);
    res.json({
      ...result,
      matches: result.matches.map((match) => ({
        ...match,
        downloadUrl: homologacaoNormDownloadUrl(match),
      })),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to search technician concessionaria norms");
    res.status(500).json({ message: "Não foi possível pesquisar os documentos." });
  }
});

router.post("/homologacao/concessionarias/normas/answer", requireHomologacao, async (req, res) => {
  const request = parseHomologacaoNormRequest(req.body);
  if (!request) {
    res.status(400).json({ message: "Informe uma busca válida e selecione uma concessionária ou as normas da ANEEL." });
    return;
  }
  try {
    const { matches } = await searchConcessionariaNorms(request.query, request.scope);
    const answer = await answerConcessionariaNormQuestion(request.query, matches);
    res.json({
      ...answer,
      sources: matches.slice(0, 6).map((match, index) => ({
        id: `F${index + 1}`,
        ...match,
        downloadUrl: homologacaoNormDownloadUrl(match),
      })),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to answer technician concessionaria norm question");
    res.status(502).json({ message: "Não foi possível gerar a explicação. Tente novamente." });
  }
});

router.get(
  "/homologacao/concessionarias/aneel/documents/:documentId/download",
  requireHomologacao,
  async (req, res) => {
    try {
      const documentId = Number(req.params.documentId);
      if (!Number.isInteger(documentId) || documentId <= 0) {
        res.status(400).json({ message: "ID inválido" });
        return;
      }
      const [document] = await db.select().from(concessionariaDocumentsTable).where(and(
        eq(concessionariaDocumentsTable.id, documentId),
        isNull(concessionariaDocumentsTable.concessionariaId),
      )).limit(1);
      if (!document) {
        res.status(404).json({ message: "Documento da ANEEL não encontrado." });
        return;
      }
      const file = await objectStorage.getObjectEntityFile(document.objectPath);
      const response = await objectStorage.downloadObject(file);
      res.status(response.status);
      response.headers.forEach((value, key) => res.setHeader(key, value));
      const inlinePdf = req.query.inline === "true" && document.contentType === "application/pdf";
      res.setHeader("Content-Disposition", `${inlinePdf ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(document.name)}`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      if (response.body) Readable.fromWeb(response.body as ReadableStream<Uint8Array>).pipe(res);
      else res.end();
    } catch (err) {
      req.log.error({ err }, "Failed to download ANEEL document for technician");
      res.status(500).json({ message: "Não foi possível baixar o documento da ANEEL." });
    }
  },
);

router.get(
  "/homologacao/concessionarias/:id/documents/:documentId/download",
  requireHomologacao,
  async (req, res) => {
    try {
      const id = Number(req.params.id);
      const documentId = Number(req.params.documentId);
      if (!Number.isInteger(id) || !Number.isInteger(documentId)) {
        res.status(400).json({ message: "ID inválido" });
        return;
      }
      const [document] = await db.select().from(concessionariaDocumentsTable)
        .where(and(
          eq(concessionariaDocumentsTable.id, documentId),
          eq(concessionariaDocumentsTable.concessionariaId, id),
        )).limit(1);
      if (!document) {
        res.status(404).json({ message: "Documento não encontrado" });
        return;
      }
      if (!ownsConcessionariaDocument(document, id, documentId)) {
        res.status(404).json({ message: "Documento não encontrado" });
        return;
      }
      const file = await objectStorage.getObjectEntityFile(document.objectPath);
      const response = await objectStorage.downloadObject(file);
      res.status(response.status);
      response.headers.forEach((value, key) => res.setHeader(key, value));
      const inlinePdf = req.query.inline === "true" && document.contentType === "application/pdf";
      res.setHeader("Content-Disposition", `${inlinePdf ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(document.name)}`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      if (response.body) {
        Readable.fromWeb(response.body as ReadableStream<Uint8Array>).pipe(res);
      } else {
        res.end();
      }
    } catch (err) {
      req.log.error({ err }, "Failed to download concessionaria document");
      res.status(500).json({ message: "Não foi possível baixar o documento" });
    }
  },
);

// ─── Helper: assert project is in homologacao scope ───────────────────────────

/**
 * Returns the project row only when it is explicitly assigned to this
 * technician. Pipeline stage controls the displayed status and transition
 * rules, but must not hide an assigned project from its owner.
 */
async function requireHomologacaoProject(id: number, technicianId: number) {
  const [project] = await db
    .select()
    .from(projectsTable)
    .where(eq(projectsTable.id, id));

  if (!project) return null;

  // Only the assigned technician may access the project.
  if (project.homologacaoTechnicianId !== technicianId) {
    return null; // treat as not found — prevents information leakage
  }

  return project;
}

async function getSafeHomologacaoPlant(projectId: number) {
  const [plant] = await db.select({
    id: plantsTable.id,
    projectId: plantsTable.projectId,
    name: plantsTable.name,
    tipoUsina: plantsTable.tipoUsina,
    concessionaria: plantsTable.concessionaria,
    concessionariaId: plantsTable.concessionariaId,
    enderecoInstalacao: plantsTable.enderecoInstalacao,
    city: plantsTable.city,
    state: plantsTable.state,
    potenciaInstaladaKwp: plantsTable.potenciaInstaladaKwp,
    moduloFabricante: plantsTable.moduloFabricante,
    moduloPotenciaW: plantsTable.moduloPotenciaW,
    moduloQuantidade: plantsTable.moduloQuantidade,
    inversorFabricante: plantsTable.inversorFabricante,
    inversorPotenciaKw: plantsTable.inversorPotenciaKw,
    inversorQuantidade: plantsTable.inversorQuantidade,
    tipoEstrutura: plantsTable.tipoEstrutura,
    disjuntor: plantsTable.disjuntor,
    padraoEntradaEnel: plantsTable.padraoEntradaEnel,
    distanciaAtePadraoM: plantsTable.distanciaAtePadraoM,
    fotoPadraoObjectPath: plantsTable.fotoPadraoObjectPath,
    fotoQuadroCasaObjectPath: plantsTable.fotoQuadroCasaObjectPath,
    observacoesTecnicasFechamento: plantsTable.observacoesTecnicasFechamento,
    isExpansao: plantsTable.isExpansao,
    equipamentosExistentes: plantsTable.equipamentosExistentes,
    fichaHomologacaoAnteriorObjectPath: plantsTable.fichaHomologacaoAnteriorObjectPath,
    propostaAnteriorObjectPath: plantsTable.propostaAnteriorObjectPath,
    listaMateriaisObjectPath: plantsTable.listaMateriaisObjectPath,
  }).from(plantsTable)
    .where(eq(plantsTable.projectId, projectId))
    .limit(1);
  return toSafeHomologacaoPlant(plant);
}

async function getProjectConcessionaria(projectId: number) {
  const [plant] = await db.select({
    id: plantsTable.id,
    concessionaria: plantsTable.concessionaria,
    state: plantsTable.state,
    concessionariaId: plantsTable.concessionariaId,
    linked: {
      id: concessionariasTable.id,
      name: concessionariasTable.name,
      state: concessionariasTable.state,
      trackingUrl: concessionariasTable.trackingUrl,
      portalUrl: concessionariasTable.portalUrl,
      links: concessionariasTable.links,
      contacts: concessionariasTable.contacts,
    },
  }).from(plantsTable)
    .leftJoin(concessionariasTable, eq(plantsTable.concessionariaId, concessionariasTable.id))
    .where(eq(plantsTable.projectId, projectId))
    .limit(1);
  if (!plant) return null;
  if (plant.linked?.id) return plant.linked;
  const name = plant.concessionaria?.trim();
  if (!name) return null;
  const candidates = await db.select({
    id: concessionariasTable.id,
    name: concessionariasTable.name,
    state: concessionariasTable.state,
    trackingUrl: concessionariasTable.trackingUrl,
    portalUrl: concessionariasTable.portalUrl,
    links: concessionariasTable.links,
    contacts: concessionariasTable.contacts,
  }).from(concessionariasTable)
    .where(sql`lower(trim(${concessionariasTable.name})) = lower(trim(${name}))`)
    .orderBy(asc(concessionariasTable.id));
  const match = matchConcessionaria(candidates, name, plant.state);
  if (!match) return null;
  await db.update(plantsTable).set({ concessionariaId: match.id, updatedAt: new Date() })
    .where(eq(plantsTable.id, plant.id));
  return match;
}

async function fillDefaultTrackingLink(projectId: number) {
  await fillConcessionariaTrackingLink(projectId);
}

// ─── Ficha do processo (helpers) ──────────────────────────────────────────────

const kanbanStageSchema = z.enum(HOMOLOGACAO_KANBAN_STAGES);

const processoPatchSchema = z.object({
  kanbanStage: kanbanStageSchema.optional(),
  ucNumero: z.string().nullable().optional(),
  numeroSolicitacao: z.string().nullable().optional(),
  dataEnvio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  linksEnel: z.string().nullable().optional(),
  emailAcompanhamento: z.string().nullable().optional(),
  datasPrevistas: z.partialRecord(
    z.enum(HOMOLOGACAO_KANBAN_MAIN_STAGES),
    z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")),
  ).optional(),
  dataAprovacao: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  vistoriaSolicitadaAt: z.string().datetime().nullable().optional(),
  dataVistoria: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  dataAtivacao: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  montagemConcluidaAt: z.string().datetime().nullable().optional(),
  pagamentoLiberadoAt: z.string().datetime().nullable().optional(),
  artPaga: z.boolean().optional(),
});
const technicianProcessPatchSchema = processoPatchSchema.omit({
  montagemConcluidaAt: true,
  pagamentoLiberadoAt: true,
}).strict();
const technicianPlantPatchSchema = z.object({
  disjuntor: z.string().max(500).nullable().optional(),
  padraoEntradaEnel: z.string().max(500).nullable().optional(),
  distanciaAtePadraoM: z.coerce.number().min(0).max(100_000).nullable().optional(),
}).strict();

async function ensureHomologacaoWorkflowDocumentSlots(projectId: number): Promise<void> {
  const [[project], existing] = await Promise.all([
    db.select({
      stage: projectsTable.stage,
      subStage: projectsTable.subStage,
      homologacaoTechnicianId: projectsTable.homologacaoTechnicianId,
    }).from(projectsTable).where(eq(projectsTable.id, projectId)).limit(1),
    db.select({
      name: documentsTable.name,
      category: documentsTable.category,
    }).from(documentsTable).where(eq(documentsTable.projectId, projectId)),
  ]);
  if (!project || !isHomologacaoProject(project)) return;
  const existingKinds = new Set(
    existing
      .filter((document) => document.category !== "entrada")
      .map((document) => homologacaoWorkflowDocumentKind(document.name))
      .filter((kind): kind is NonNullable<typeof kind> => kind !== null),
  );
  const slots = [
    {
      kind: "projeto_eletrico",
      name: "Projeto Elétrico",
      description: "Anexe o arquivo do projeto elétrico.",
      required: true,
    },
    {
      kind: "fsa",
      name: "FSA para assinatura",
      description: "Anexe a FSA para revisão e assinatura do cliente.",
      required: true,
    },
    {
      kind: "art",
      name: "ART para assinatura",
      description: "Anexe a ART para revisão e assinatura do cliente.",
      required: true,
    },
    {
      kind: "rateio",
      name: "Rateio para assinatura",
      description: "Anexe o Rateio para revisão e assinatura quando aplicável.",
      required: false,
    },
  ] as const;
  const missing = slots.filter((slot) => !existingKinds.has(slot.kind));
  if (missing.length === 0) return;
  await db.insert(documentsTable).values(missing.map(({ name, description, required }) => ({
    projectId,
    name,
    description,
    type: "pending_upload",
    category: "intra_projeto",
    displayCategory: "engenharia",
    required,
  })));
}

async function getOrCreateProcesso(projectId: number) {
  const [existing] = await db
    .select()
    .from(homologacaoProcessosTable)
    .where(eq(homologacaoProcessosTable.projectId, projectId))
    .limit(1);
  if (existing) {
    const mappedStage = normalizeHomologacaoStage(existing.kanbanStage);
    const defaults = buildDefaultHomologacaoDates(existing.createdAt);
    const dates = { ...defaults, ...(existing.datasPrevistas ?? {}) };
    const update: Record<string, unknown> = {};
    if (existing.kanbanStage !== mappedStage) update.kanbanStage = mappedStage;
    if (JSON.stringify(dates) !== JSON.stringify(existing.datasPrevistas ?? {})) update.datasPrevistas = dates;
    const [updated] = Object.keys(update).length
      ? await db.update(homologacaoProcessosTable)
        .set(update)
        .where(eq(homologacaoProcessosTable.projectId, projectId))
        .returning()
      : [];
    const [history] = await db.select({ id: homologacaoStageHistoryTable.id })
      .from(homologacaoStageHistoryTable)
      .where(eq(homologacaoStageHistoryTable.projectId, projectId))
      .limit(1);
    if (!history) {
      await db.insert(homologacaoStageHistoryTable).values({
        projectId,
        fromStage: null,
        toStage: mappedStage,
        actorType: "system",
        actorLabel: "Fase antiga mapeada",
      });
    }
    await fillDefaultTrackingLink(projectId);
    await ensureHomologacaoWorkflowDocumentSlots(projectId);
    const [refreshed] = await db.select().from(homologacaoProcessosTable)
      .where(eq(homologacaoProcessosTable.projectId, projectId)).limit(1);
    return refreshed ?? updated ?? existing;
  }
  const [project] = await db.select({
    subStage: projectsTable.subStage,
  }).from(projectsTable).where(eq(projectsTable.id, projectId)).limit(1);
  const oldSubStage = project?.subStage ?? "";
  const initialStage = oldSubStage.includes("envio_a_concessionaria")
    ? "envio_concessionaria"
    : oldSubStage.includes("acompanhamento")
      ? "acompanhamento"
      : oldSubStage.includes("aprovacao")
        ? "aprovacao"
        : oldSubStage.includes("validacao_de_homologacao")
          ? "vistoria_ativacao"
          : "projeto_eletrico";
  const [created] = await db
    .insert(homologacaoProcessosTable)
    .values({
      projectId,
      kanbanStage: initialStage,
      datasPrevistas: buildDefaultHomologacaoDates(new Date()),
    })
    .onConflictDoNothing({ target: homologacaoProcessosTable.projectId })
    .returning();
  if (created) {
    await db.insert(homologacaoStageHistoryTable).values({
      projectId,
      fromStage: null,
      toStage: initialStage,
      actorType: "system",
      actorLabel: "Entrada na homologação",
    });
    await ensureHomologacaoWorkflowDocumentSlots(projectId);
    await fillDefaultTrackingLink(projectId);
    const [refreshed] = await db.select().from(homologacaoProcessosTable)
      .where(eq(homologacaoProcessosTable.projectId, projectId)).limit(1);
    return refreshed ?? created;
  }
  const [row] = await db
    .select()
    .from(homologacaoProcessosTable)
    .where(eq(homologacaoProcessosTable.projectId, projectId))
    .limit(1);
  await ensureHomologacaoWorkflowDocumentSlots(projectId);
  await fillDefaultTrackingLink(projectId);
  const [refreshed] = await db.select().from(homologacaoProcessosTable)
    .where(eq(homologacaoProcessosTable.projectId, projectId)).limit(1);
  return refreshed ?? row;
}

async function patchProcesso(
  projectId: number,
  data: z.infer<typeof processoPatchSchema>,
  actor: HomologacaoStageActor = { type: "system", label: "Sistema" },
) {
  await getOrCreateProcesso(projectId);
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (data.ucNumero !== undefined) patch.ucNumero = data.ucNumero;
  if (data.numeroSolicitacao !== undefined) patch.numeroSolicitacao = data.numeroSolicitacao;
  if (data.dataEnvio !== undefined) patch.dataEnvio = data.dataEnvio;
  if (data.linksEnel !== undefined) patch.linksEnel = data.linksEnel;
  if (data.emailAcompanhamento !== undefined) patch.emailAcompanhamento = data.emailAcompanhamento;
  if (data.datasPrevistas !== undefined) patch.datasPrevistas = data.datasPrevistas;
  if (data.dataAprovacao !== undefined) patch.dataAprovacao = data.dataAprovacao;
  if (data.vistoriaSolicitadaAt !== undefined) {
    patch.vistoriaSolicitadaAt = data.vistoriaSolicitadaAt ? new Date(data.vistoriaSolicitadaAt) : null;
  }
  if (data.dataVistoria !== undefined) patch.dataVistoria = data.dataVistoria;
  if (data.dataAtivacao !== undefined) patch.dataAtivacao = data.dataAtivacao;
  if (data.montagemConcluidaAt !== undefined) {
    patch.montagemConcluidaAt = data.montagemConcluidaAt ? new Date(data.montagemConcluidaAt) : null;
  }
  if (data.pagamentoLiberadoAt !== undefined) {
    patch.pagamentoLiberadoAt = data.pagamentoLiberadoAt ? new Date(data.pagamentoLiberadoAt) : null;
  }
  if (data.artPaga !== undefined) patch.artPaga = data.artPaga;
  if (Object.keys(patch).length > 1) {
    await db.update(homologacaoProcessosTable)
      .set(patch)
      .where(eq(homologacaoProcessosTable.projectId, projectId));
  }
  if (data.kanbanStage !== undefined) {
    await moveHomologacaoStage(projectId, data.kanbanStage, actor);
  }
  // Explicit manual moves must remain in place, including a move back to rework.
  // The next data/document update will resume automatic progression.
  if (data.kanbanStage === undefined) await autoAdvanceHomologacao(projectId);
  const [updated] = await db.select().from(homologacaoProcessosTable)
    .where(eq(homologacaoProcessosTable.projectId, projectId)).limit(1);
  return updated;
}

export { processoPatchSchema, getOrCreateProcesso, patchProcesso };

// Allow-listed project shape for lists/kanban/financeiro — never exposes internal
// costs (capex, receitaBruta, valorProjeto, service values).
const SAFE_PROJECT_FIELDS = {
  id: projectsTable.id,
  clientName: projectsTable.clientName,
  clientEmail: projectsTable.clientEmail,
  systemPower: projectsTable.systemPower,
  stage: projectsTable.stage,
  subStage: projectsTable.subStage,
  city: projectsTable.city,
  state: projectsTable.state,
  estimatedActivation: projectsTable.estimatedActivation,
  dataConclusaoPrevista: projectsTable.dataConclusaoPrevista,
  homologacaoValor: projectsTable.homologacaoValor,
  homologacaoPago: projectsTable.homologacaoPago,
  homologacaoFormaPagamento: projectsTable.homologacaoFormaPagamento,
} as const;

// Detail view needs a few more fields, still excluding all internal financials
// (capex, receitaBruta, valorProjeto, service values, forma de pagamento do cliente).
const SAFE_PROJECT_DETAIL_FIELDS = {
  ...SAFE_PROJECT_FIELDS,
  clientPhone: projectsTable.clientPhone,
  statusStep: projectsTable.statusStep,
  completionPercent: projectsTable.completionPercent,
  notes: projectsTable.notes,
  estimatedDate: projectsTable.estimatedDate,
} as const;

function toSafeProject(p: typeof projectsTable.$inferSelect) {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(SAFE_PROJECT_DETAIL_FIELDS)) {
    out[key] = (p as Record<string, unknown>)[key];
  }
  return out;
}

// ─── Dashboard ────────────────────────────────────────────────────────────────

router.get("/homologacao/dashboard", requireHomologacao, async (req: AuthenticatedRequest, res) => {
  try {
    const techId = req.technician!.id;
    // All projects ever assigned to this technician (any stage) — needed to count
    // concluded work and keep financial history.
    const assigned = await db
      .select(SAFE_PROJECT_FIELDS)
      .from(projectsTable)
      .where(eq(projectsTable.homologacaoTechnicianId, techId))
      .orderBy(asc(projectsTable.id));

    const active = assigned.filter((p) => p.stage !== "concluido");
    const comPendencias = assigned.filter((p) => ["pendencias", "pausado"].includes(p.stage));
    const concluidos = assigned.filter((p) => p.stage === "concluido");

    const assignedIds = assigned.map((p) => p.id);
    const processos = assignedIds.length
      ? await db
          .select()
          .from(homologacaoProcessosTable)
          .where(inArray(homologacaoProcessosTable.projectId, assignedIds))
      : [];
    const procByProject = new Map(processos.map((p) => [p.projectId, p]));

    // Upcoming deadlines: nearest expected date across ficha datasPrevistas +
    // project-level deadline fields.
    const deadlinesByProject = new Map<number, {
      projectId: number;
      clientName: string;
      count: number;
      deadlines: { label: string; date: string; overdue: boolean }[];
    }>();
    const now = new Date();
    for (const p of active) {
      const proc = procByProject.get(p.id);
      const timeZone = getProjectTimeZone(p.state);
      const projectToday = getProjectLocalDate(now, timeZone);
      const currentStage = proc?.kanbanStage === "pendencias" || proc?.kanbanStage === "pausado"
        ? proc.previousKanbanStage ?? "projeto_eletrico"
        : proc?.kanbanStage ?? "projeto_eletrico";
      const currentStageIndex = HOMOLOGACAO_KANBAN_MAIN_STAGES.indexOf(
        currentStage as (typeof HOMOLOGACAO_KANBAN_MAIN_STAGES)[number],
      );
      const matchingDeadlines: { label: string; date: string; overdue: boolean }[] = [];
      if (proc?.datasPrevistas) {
        for (const [stage, date] of Object.entries(proc.datasPrevistas as Record<string, string>)) {
          const stageIndex = HOMOLOGACAO_KANBAN_MAIN_STAGES.indexOf(
            stage as (typeof HOMOLOGACAO_KANBAN_MAIN_STAGES)[number],
          );
          if (
            date
            && stageIndex >= currentStageIndex
            && isDeadlineCurrentWeekOrOverdue(date, now, timeZone)
          ) {
            matchingDeadlines.push({ label: stage, date, overdue: date < projectToday });
          }
        }
      }
      const fallback = p.estimatedActivation ?? p.dataConclusaoPrevista;
      if (fallback && isDeadlineCurrentWeekOrOverdue(fallback, now, timeZone)) {
        matchingDeadlines.push({ label: "conclusao", date: fallback, overdue: fallback < projectToday });
      }
      if (matchingDeadlines.length > 0) {
        matchingDeadlines.sort((a, b) => a.date.localeCompare(b.date));
        deadlinesByProject.set(p.id, {
          projectId: p.id,
          clientName: p.clientName,
          count: matchingDeadlines.length,
          deadlines: matchingDeadlines,
        });
      }
    }
    const deadlines = [...deadlinesByProject.values()]
      .sort((a, b) => a.deadlines[0].date.localeCompare(b.deadlines[0].date));

    res.json({
      totals: {
        total: assigned.length,
        emAndamento: active.length,
        comPendencias: comPendencias.length,
        concluidos: concluidos.length,
        artPendentes: processos.filter((p) => !p.artPaga).length,
      },
      upcomingDeadlines: deadlines,
      recentProjects: active.slice(0, 6).map((project) => {
        const missingDetails = missingHomologacaoDetails(
          procByProject.get(project.id) ?? { ucNumero: null, numeroSolicitacao: null },
        );
        return {
          ...project,
          missingDetails,
          nextRequiredAction: missingDetails[0]?.label ?? null,
        };
      }),
      projectsNeedingDetails: active.flatMap((project) => {
        const missingDetails = missingHomologacaoDetails(
          procByProject.get(project.id) ?? { ucNumero: null, numeroSolicitacao: null },
        );
        return missingDetails.length
          ? [{
              id: project.id,
              clientName: project.clientName,
              missingDetails,
              nextRequiredAction: missingDetails[0].label,
            }]
          : [];
      }),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to build homologacao dashboard");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Financeiro ───────────────────────────────────────────────────────────────

router.get("/homologacao/financeiro", requireHomologacao, async (req: AuthenticatedRequest, res) => {
  try {
    const techId = req.technician!.id;
    const periodRaw = typeof req.query.period === "string" ? req.query.period : "all";
    if (!["all", "week", "month", "custom"].includes(periodRaw)) {
      res.status(400).json({ message: "Período financeiro inválido" });
      return;
    }
    const period = periodRaw as FinancePeriod;
    const startDate = typeof req.query.startDate === "string" ? req.query.startDate : null;
    const endDate = typeof req.query.endDate === "string" ? req.query.endDate : null;
    if (
      (startDate && !/^\d{4}-\d{2}-\d{2}$/.test(startDate))
      || (endDate && !/^\d{4}-\d{2}-\d{2}$/.test(endDate))
      || (period === "custom" && (!startDate || !endDate || startDate > endDate))
    ) {
      res.status(400).json({ message: "Informe um período personalizado válido" });
      return;
    }
    const range = getHomologacaoFinanceRange(period, startDate, endDate);
    const assigned = await db
      .select(SAFE_PROJECT_FIELDS)
      .from(projectsTable)
      .where(eq(projectsTable.homologacaoTechnicianId, techId))
      .orderBy(asc(projectsTable.id));

    const projectIds = assigned.map((p) => p.id);
    const [processes, extras] = await Promise.all([
      projectIds.length
        ? db.select().from(homologacaoProcessosTable)
          .where(inArray(homologacaoProcessosTable.projectId, projectIds))
        : Promise.resolve([]),
      projectIds.length
        ? db.select().from(homologacaoExtraServicesTable)
          .where(inArray(homologacaoExtraServicesTable.projectId, projectIds))
        : Promise.resolve([]),
    ]);
    const processByProject = new Map(processes.map((process) => [process.projectId, process]));
    const extrasByProject = new Map<number, typeof extras>();
    for (const extra of extras) {
      extrasByProject.set(extra.projectId, [...(extrasByProject.get(extra.projectId) ?? []), extra]);
    }
    const allRows = assigned.map((p) => {
      const process = processByProject.get(p.id);
      const projectExtras = (extrasByProject.get(p.id) ?? []).filter((extra) => extra.status !== "cancelado");
      const extrasTotal = projectExtras.reduce((sum, extra) => sum + extra.amount, 0);
      const valor = (p.homologacaoValor ?? 0) + extrasTotal;
      const previsaoPagamento = expectedHomologacaoPaymentDate({
        dataAtivacao: process?.dataAtivacao,
        montagemConcluidaAt: process?.montagemConcluidaAt,
        estimatedActivation: p.estimatedActivation,
        dataConclusaoPrevista: p.dataConclusaoPrevista,
      });
      const dataReferencia = p.homologacaoPago
        ? process?.pagamentoEfetivadoAt?.toISOString().slice(0, 10) ?? previsaoPagamento
        : previsaoPagamento;
      return {
      id: p.id,
      clientName: p.clientName,
      stage: p.stage,
      valor,
      valorBase: p.homologacaoValor,
      extras: projectExtras.map((extra) => ({
        id: extra.id,
        tipo: extra.type,
        data: extra.serviceDate,
        valor: extra.amount,
        status: extra.status,
      })),
      pago: p.homologacaoPago,
      formaPagamento: p.homologacaoFormaPagamento,
      previsaoPagamento,
      pagamentoStatus: process?.pagamentoStatus ?? (p.homologacaoPago ? "confirmado" : "pendente"),
      pagamentoContestacao: process?.pagamentoContestacao ?? null,
      comprovanteUrl: process?.comprovanteObjectPath
        ? `/api/storage${process.comprovanteObjectPath}`
        : null,
      comprovanteFilename: process?.comprovanteFilename ?? null,
      dataPagamento: process?.pagamentoEfetivadoAt?.toISOString().slice(0, 10) ?? null,
      dataReferencia,
    };
    });
    const { projects: rows, totals } = summarizeHomologacaoFinanceRows(allRows, range);

    res.json({
      period,
      range,
      totals,
      projects: rows,
      // Deliberate exception: only this authenticated technician's own defaults,
      // never another account or the payment destination frozen on a project.
      paymentDetails: (await db.select({
        formaPagamento: homologacaoTechniciansTable.formaPagamento,
        pixKey: homologacaoTechniciansTable.pixKey,
        bankDetails: homologacaoTechniciansTable.bankDetails,
      }).from(homologacaoTechniciansTable)
        .where(eq(homologacaoTechniciansTable.id, techId)).limit(1))[0] ?? null,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to build homologacao financeiro");
    res.status(500).json({ message: "Internal server error" });
  }
});

const paymentReviewSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("confirmar") }).strict(),
  z.object({
    decision: z.literal("contestar"),
    reason: z.string().trim().min(5).max(2000),
  }).strict(),
]);

router.post(
  "/homologacao/projects/:id/payment-review",
  requireHomologacao,
  async (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const parsed = paymentReviewSchema.safeParse(req.body);
    if (!Number.isInteger(id) || id < 1 || !parsed.success) {
      res.status(400).json({ message: "Informe uma confirmação ou uma contestação com motivo." });
      return;
    }
    try {
      const project = await requireHomologacaoProject(id, req.technician!.id);
      if (!project) {
        res.status(404).json({ message: "Projeto não encontrado" });
        return;
      }
      const [process] = await db.select().from(homologacaoProcessosTable)
        .where(eq(homologacaoProcessosTable.projectId, id)).limit(1);
      if (!process || process.pagamentoStatus !== "aguardando_confirmacao") {
        res.status(409).json({ message: "Não há pagamento aguardando sua revisão neste projeto." });
        return;
      }
      if (process.kanbanStage !== "pagamento" || !process.comprovanteObjectPath) {
        res.status(409).json({ message: "O comprovante ou a etapa de pagamento ainda não está disponível." });
        return;
      }

      const confirming = parsed.data.decision === "confirmar";
      const contestReason = parsed.data.decision === "contestar" ? parsed.data.reason : null;
      const now = new Date();
      const [reviewed] = await db.update(homologacaoProcessosTable).set({
        pagamentoStatus: confirming ? "confirmado" : "contestado",
        pagamentoConfirmadoAt: confirming ? now : null,
        pagamentoContestacao: contestReason,
        updatedAt: now,
      }).where(and(
        eq(homologacaoProcessosTable.projectId, id),
        eq(homologacaoProcessosTable.pagamentoStatus, "aguardando_confirmacao"),
      )).returning({ projectId: homologacaoProcessosTable.projectId });
      if (!reviewed) {
        res.status(409).json({ message: "Este pagamento já foi revisado." });
        return;
      }

      const targetStage = confirming ? "concluido" : "pendencias";
      await moveHomologacaoStage(id, targetStage, {
        type: "technician",
        label: req.technician!.name,
      });
      await db.update(projectsTable).set(confirming
        ? {
            stage: "concluido",
            subStage: defaultSubStage("concluido"),
            statusStep: 7,
            completionPercent: 100,
            dataDeFechamento: now.toISOString().slice(0, 10),
          }
        : { stage: "pendencias" })
        .where(eq(projectsTable.id, id));

      res.json({
        ok: true,
        pagamentoStatus: confirming ? "confirmado" : "contestado",
        stage: targetStage,
      });
    } catch (err) {
      req.log.error({ err, projectId: id }, "Failed to review homologacao payment");
      res.status(500).json({ message: "Não foi possível atualizar a revisão do pagamento" });
    }
  },
);

// ─── Kanban ───────────────────────────────────────────────────────────────────

router.get("/homologacao/kanban", requireHomologacao, async (req: AuthenticatedRequest, res) => {
  try {
    const techId = req.technician!.id;
    const projects = await db
      .select(SAFE_PROJECT_FIELDS)
      .from(projectsTable)
        .where(assignedProjectWhere(techId))
      .orderBy(asc(projectsTable.id));
    const ids = projects.map((p) => p.id);
    await Promise.all(ids.map((id) => getOrCreateProcesso(id)));
    const workflowByProject = await getHomologacaoWorkflowViews(ids);
    const plants = ids.length
      ? await db.select({
          id: plantsTable.id,
          projectId: plantsTable.projectId,
          name: plantsTable.name,
          tipoUsina: plantsTable.tipoUsina,
          concessionaria: plantsTable.concessionaria,
          enderecoInstalacao: plantsTable.enderecoInstalacao,
          city: plantsTable.city,
          state: plantsTable.state,
          potenciaInstaladaKwp: plantsTable.potenciaInstaladaKwp,
          moduloFabricante: plantsTable.moduloFabricante,
          moduloPotenciaW: plantsTable.moduloPotenciaW,
          moduloQuantidade: plantsTable.moduloQuantidade,
          inversorFabricante: plantsTable.inversorFabricante,
          inversorPotenciaKw: plantsTable.inversorPotenciaKw,
          inversorQuantidade: plantsTable.inversorQuantidade,
          tipoEstrutura: plantsTable.tipoEstrutura,
          disjuntor: plantsTable.disjuntor,
          padraoEntradaEnel: plantsTable.padraoEntradaEnel,
          distanciaAtePadraoM: plantsTable.distanciaAtePadraoM,
          fotoPadraoObjectPath: plantsTable.fotoPadraoObjectPath,
          fotoQuadroCasaObjectPath: plantsTable.fotoQuadroCasaObjectPath,
          observacoesTecnicasFechamento: plantsTable.observacoesTecnicasFechamento,
          isExpansao: plantsTable.isExpansao,
          equipamentosExistentes: plantsTable.equipamentosExistentes,
          fichaHomologacaoAnteriorObjectPath: plantsTable.fichaHomologacaoAnteriorObjectPath,
          propostaAnteriorObjectPath: plantsTable.propostaAnteriorObjectPath,
          listaMateriaisObjectPath: plantsTable.listaMateriaisObjectPath,
        }).from(plantsTable).where(inArray(plantsTable.projectId, ids))
      : [];
    const plantByProject = new Map(plants.map((plant) => [
      plant.projectId,
      toSafeHomologacaoPlant(plant),
    ]));
    res.json(
      projects.map((p) => ({
        ...p,
        plant: plantByProject.get(p.id) ?? null,
        kanbanStage: workflowByProject.get(p.id)?.kanbanStage ?? "projeto_eletrico",
        previousKanbanStage: workflowByProject.get(p.id)?.previousKanbanStage ?? null,
        datasPrevistas: workflowByProject.get(p.id)?.datasPrevistas ?? {},
        stageChecklist: workflowByProject.get(p.id)?.stageChecklist ?? [],
        artPaga: workflowByProject.get(p.id)?.artPaga ?? false,
      }))
    );
  } catch (err) {
    req.log.error({ err }, "Failed to build homologacao kanban");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Ficha do processo (technician) ───────────────────────────────────────────

router.get("/homologacao/projects/:id/processo", requireHomologacao, async (req: AuthenticatedRequest, res) => {
  try {
    const id = parseInt(req.params.id as string, 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const project = await requireHomologacaoProject(id, req.technician!.id);
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }
    await getOrCreateProcesso(id);
    const processo = await getHomologacaoWorkflowView(id);
    res.json({
      ...(processo ?? {}),
      missingDetails: missingHomologacaoDetails(
        processo ?? { ucNumero: null, numeroSolicitacao: null },
      ),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to get processo");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.patch("/homologacao/projects/:id/processo", requireHomologacao, async (req: AuthenticatedRequest, res) => {
  try {
    const id = parseInt(req.params.id as string, 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const parsed = technicianProcessPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const project = await requireHomologacaoProject(id, req.technician!.id);
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }
    let processo = await patchProcesso(id, parsed.data, {
      type: "technician",
      label: req.technician!.name,
    });
    if (processo && missingHomologacaoDetails(processo).length === 0) {
      const [updated] = await db
        .update(homologacaoProcessosTable)
        .set({
          missingDetailsReminderTechnicianId: null,
          missingDetailsReminderNextAt: null,
          missingDetailsReminderWaitingForWindow: false,
          missingDetailsReminderLastStatus: sql`CASE
            WHEN ${homologacaoProcessosTable.missingDetailsReminderLastStatus} = 'agendado'
              OR ${homologacaoProcessosTable.missingDetailsReminderWaitingForWindow}
            THEN 'concluido'
            ELSE ${homologacaoProcessosTable.missingDetailsReminderLastStatus}
          END`,
          updatedAt: new Date(),
        })
        .where(eq(homologacaoProcessosTable.projectId, id))
        .returning();
      processo = updated ?? processo;
    }
    const workflow = await getHomologacaoWorkflowView(id);
    res.json({
      ...(workflow ?? processo ?? {}),
      missingDetails: missingHomologacaoDetails(
        processo ?? { ucNumero: null, numeroSolicitacao: null },
      ),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to patch processo");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post(
  "/homologacao/projects/:id/processo/art-nf",
  requireHomologacao,
  uploadSingle,
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = parseInt(req.params.id as string, 10);
      if (isNaN(id)) {
        res.status(400).json({ message: "ID inválido" });
        return;
      }
      const project = await requireHomologacaoProject(id, req.technician!.id);
      if (!project) {
        res.status(404).json({ message: "Projeto não encontrado" });
        return;
      }
      if (!req.file) {
        res.status(400).json({ message: "Arquivo não enviado" });
        return;
      }
      const { mimetype, buffer } = req.file;
      if (!ALLOWED_CONTENT_TYPES.includes(mimetype)) {
        res.status(400).json({ message: "Tipo de arquivo não permitido. Use PDF, JPG ou PNG." });
        return;
      }
      const uploadURL = await objectStorage.getObjectEntityUploadURL();
      const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
      const gcsRes = await fetch(uploadURL, {
        method: "PUT",
        body: buffer,
        headers: { "Content-Type": mimetype },
      });
      if (!gcsRes.ok) {
        req.log.error({ status: gcsRes.status }, "GCS upload failed (ART NF)");
        res.status(502).json({ message: "Falha ao enviar para o armazenamento" });
        return;
      }
      await getOrCreateProcesso(id);
      const fileUrl = `/api/storage${objectPath}`;
      const [updated] = await db
        .update(homologacaoProcessosTable)
        .set({ artNfUrl: fileUrl, artNfObjectPath: objectPath, updatedAt: new Date() })
        .where(eq(homologacaoProcessosTable.projectId, id))
        .returning();
      await autoAdvanceHomologacao(id);
      res.json((await getHomologacaoWorkflowView(id)) ?? updated);
    } catch (err) {
      req.log.error({ err }, "Failed to upload ART NF");
      res.status(500).json({ message: "Internal server error" });
    }
  }
);

router.post(
  "/homologacao/projects/:id/documents/:documentId/upload",
  requireHomologacao,
  uploadSingle,
  async (req: AuthenticatedRequest, res) => {
    try {
      const projectId = Number(req.params.id);
      const documentId = Number(req.params.documentId);
      if (!Number.isInteger(projectId) || !Number.isInteger(documentId)) {
        res.status(400).json({ message: "ID inválido" });
        return;
      }
      const project = await requireHomologacaoProject(projectId, req.technician!.id);
      if (!project) {
        res.status(404).json({ message: "Projeto não encontrado" });
        return;
      }
      const [contract] = await db.select({ status: homologacaoProjectContractsTable.status })
        .from(homologacaoProjectContractsTable)
        .where(and(
          eq(homologacaoProjectContractsTable.projectId, projectId),
          eq(homologacaoProjectContractsTable.technicianId, req.technician!.id),
        ))
        .orderBy(desc(homologacaoProjectContractsTable.id))
        .limit(1);
      if (contract?.status !== "signed") {
        res.status(403).json({ message: "Assine o contrato do serviço antes de enviar documentos." });
        return;
      }
      const [document] = await db.select().from(documentsTable)
        .where(and(
          eq(documentsTable.id, documentId),
          eq(documentsTable.projectId, projectId),
        )).limit(1);
      if (!document || document.category === "entrada" || !isHomologacaoWorkflowDocumentName(document.name)) {
        res.status(403).json({ message: "Este documento não pode ser enviado pelo portal do técnico." });
        return;
      }
      if (document.signatureStatus === "sent" || document.signatureStatus === "signed") {
        res.status(409).json({ message: "O documento já foi liberado ou assinado e não pode ser substituído." });
        return;
      }
      if (homologacaoWorkflowDocumentKind(document.name) === "rateio" && document.signatureApplicable === false) {
        res.status(409).json({ message: "Marque o Rateio como aplicável antes de anexar o arquivo." });
        return;
      }
      if (!req.file) {
        res.status(400).json({ message: "Arquivo não enviado" });
        return;
      }
      const { mimetype, buffer } = req.file;
      if (!ALLOWED_CONTENT_TYPES.includes(mimetype)) {
        res.status(400).json({ message: "Tipo de arquivo não permitido. Use PDF, JPG ou PNG." });
        return;
      }
      if (isHomologacaoSignatureDocumentName(document.name) && mimetype !== "application/pdf") {
        res.status(400).json({ message: "Os documentos para assinatura devem estar em PDF." });
        return;
      }
      const uploadURL = await objectStorage.getObjectEntityUploadURL();
      const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
      const gcsRes = await fetch(uploadURL, {
        method: "PUT",
        body: buffer,
        headers: { "Content-Type": mimetype },
      });
      if (!gcsRes.ok) {
        req.log.error({ status: gcsRes.status }, "GCS upload failed (homologation workflow document)");
        res.status(502).json({ message: "Falha ao enviar para o armazenamento" });
        return;
      }
      const [updated] = await db.update(documentsTable)
        .set({
          fileUrl: `/api/storage${objectPath}`,
          objectPath,
          uploadedAt: new Date(),
          type: "available_download",
          ...(isHomologacaoSignatureDocumentName(document.name) ? {
            signatureStatus: "awaiting_release",
            signatureOriginalObjectPath: document.signatureOriginalObjectPath,
            signatureResubmissionObjectPath: null,
            signatureReleasedAt: null,
            signatureSignedAt: null,
            clicksignEnvelopeId: null,
            clicksignDocumentId: null,
          } : {}),
          ...(isHomologacaoSignatureDocumentName(document.name)
            ? {
                description: [
                  ...(document.description ?? "")
                    .split(" · ")
                    .map((item) => item.trim())
                    .filter((item) => item && item !== "Documento assinado enviado pelo técnico"),
                  "Documento assinado enviado pelo técnico",
                ].join(" · "),
              }
            : {}),
        })
        .where(eq(documentsTable.id, documentId))
        .returning();
      await autoAdvanceHomologacao(projectId);
      if (isHomologacaoSignatureDocumentName(document.name)) {
        const [homologationGroup] = await db
          .select({ jid: whatsappGroupsTable.jid })
          .from(whatsappGroupsTable)
          .where(and(
            eq(whatsappGroupsTable.projectId, projectId),
            eq(whatsappGroupsTable.kind, "homologacao"),
          ))
          .limit(1);
        const alert = buildHomologacaoDocumentUploadedAlert(
          project.clientName,
          document.name,
          projectId,
        );
        if (homologationGroup?.jid) {
          const result = await sendText(homologationGroup.jid, alert);
          if (!result.ok) {
            req.log.warn(
              { projectId, documentId, error: result.error },
              "Could not notify the homologation group about the uploaded signature document",
            );
          }
        } else {
          const admins = (process.env.WHATSAPP_ADMIN_PHONES ?? "")
            .split(",")
            .map((entry) => entry.trim().split(":")[0] ?? "")
            .filter(Boolean);
          if (admins.length) {
            const results = await Promise.all(admins.map((phone) => sendText(phone, alert)));
            const failed = results.filter((result) => !result.ok).length;
            if (failed) {
              req.log.warn(
                { projectId, documentId, failedRecipients: failed },
                "Could not notify all ERP admins about the uploaded signature document",
              );
            }
          } else {
            req.log.warn(
              { projectId, documentId },
              "No homologation group or ERP admin recipients are configured for the uploaded signature document",
            );
          }
        }
      }
      res.json({
        id: updated.id,
        name: updated.name,
        type: updated.type,
        fileUrl: updated.fileUrl,
        signatureStatus: updated.signatureStatus,
        uploadedAt: updated.uploadedAt?.toISOString() ?? null,
      });
    } catch (err) {
      req.log.error({ err }, "Failed to upload homologation workflow document");
      res.status(500).json({ message: "Não foi possível enviar o documento." });
    }
  },
);

router.patch(
  "/homologacao/projects/:id/documents/:documentId/applicability",
  requireHomologacao,
  async (req: AuthenticatedRequest, res) => {
    try {
      const projectId = Number(req.params.id);
      const documentId = Number(req.params.documentId);
      const applicable = (req.body as { applicable?: unknown })?.applicable;
      if (!Number.isInteger(projectId) || !Number.isInteger(documentId) || typeof applicable !== "boolean") {
        res.status(400).json({ message: "Informe uma aplicação válida para o Rateio." });
        return;
      }
      const project = await requireHomologacaoProject(projectId, req.technician!.id);
      if (!project) {
        res.status(404).json({ message: "Projeto não encontrado" });
        return;
      }
      const [document] = await db.select().from(documentsTable).where(and(
        eq(documentsTable.id, documentId),
        eq(documentsTable.projectId, projectId),
      )).limit(1);
      if (!document || homologacaoWorkflowDocumentKind(document.name) !== "rateio") {
        res.status(404).json({ message: "Documento de Rateio não encontrado." });
        return;
      }
      const [contract] = await db.select({ status: homologacaoProjectContractsTable.status })
        .from(homologacaoProjectContractsTable)
        .where(and(
          eq(homologacaoProjectContractsTable.projectId, projectId),
          eq(homologacaoProjectContractsTable.technicianId, req.technician!.id),
        ))
        .orderBy(desc(homologacaoProjectContractsTable.id))
        .limit(1);
      if (contract?.status !== "signed") {
        res.status(403).json({ message: "Assine o contrato do serviço antes de alterar documentos." });
        return;
      }
      if (["sent", "signed"].includes(document.signatureStatus ?? "")) {
        res.status(409).json({ message: "O Rateio já foi liberado ou assinado." });
        return;
      }
      const [updated] = await db.update(documentsTable).set({
        signatureApplicable: applicable,
        signatureStatus: applicable
          ? (document.fileUrl ? "awaiting_release" : null)
          : "not_applicable",
      }).where(eq(documentsTable.id, documentId)).returning();
      await autoAdvanceHomologacao(projectId);
      res.json({ id: updated.id, signatureApplicable: updated.signatureApplicable, signatureStatus: updated.signatureStatus });
    } catch (err) {
      req.log.error({ err }, "Failed to update homologation rateio applicability");
      res.status(500).json({ message: "Não foi possível atualizar a aplicação do Rateio." });
    }
  },
);

router.patch("/homologacao/projects/:id/plant", requireHomologacao, async (req: AuthenticatedRequest, res) => {
  try {
    const projectId = Number(req.params.id);
    if (!Number.isInteger(projectId)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const parsed = technicianPlantPatchSchema.safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
      res.status(400).json({ message: "Dados técnicos inválidos", errors: parsed.success ? undefined : parsed.error.issues });
      return;
    }
    const project = await requireHomologacaoProject(projectId, req.technician!.id);
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }
    await db.insert(plantsTable)
      .values({ projectId, clientId: project.clientId, ...parsed.data })
      .onConflictDoUpdate({
        target: plantsTable.projectId,
        set: { ...parsed.data, updatedAt: new Date() },
      });
    res.json({ plant: await getSafeHomologacaoPlant(projectId) });
  } catch (err) {
    req.log.error({ err }, "Failed to update technician plant details");
    res.status(500).json({ message: "Não foi possível salvar os dados técnicos." });
  }
});

router.post(
  "/homologacao/projects/:id/plant/files/:field",
  requireHomologacao,
  uploadSingle,
  async (req: AuthenticatedRequest, res) => {
    try {
      const projectId = Number(req.params.id);
      const field = req.params.field as keyof typeof HOMOLOGACAO_TECHNICIAN_PLANT_UPLOAD_FIELDS;
      const column = HOMOLOGACAO_TECHNICIAN_PLANT_UPLOAD_FIELDS[field];
      if (!Number.isInteger(projectId) || !column) {
        res.status(400).json({ message: "Campo de foto inválido" });
        return;
      }
      const project = await requireHomologacaoProject(projectId, req.technician!.id);
      if (!project) {
        res.status(404).json({ message: "Projeto não encontrado" });
        return;
      }
      if (!req.file) {
        res.status(400).json({ message: "Arquivo não enviado" });
        return;
      }
      if (!ALLOWED_CONTENT_TYPES.includes(req.file.mimetype) || req.file.mimetype === "application/pdf") {
        res.status(400).json({ message: "Envie uma foto JPG ou PNG." });
        return;
      }
      const uploadURL = await objectStorage.getObjectEntityUploadURL();
      const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
      const uploadResponse = await fetch(uploadURL, {
        method: "PUT",
        body: req.file.buffer,
        headers: { "Content-Type": req.file.mimetype },
      });
      if (!uploadResponse.ok) {
        req.log.error({ status: uploadResponse.status }, "Homologation plant photo upload failed");
        res.status(502).json({ message: "Falha ao enviar para o armazenamento" });
        return;
      }
      await db.insert(plantsTable)
        .values({ projectId, clientId: project.clientId, [column]: objectPath })
        .onConflictDoUpdate({
          target: plantsTable.projectId,
          set: { [column]: objectPath, updatedAt: new Date() },
        });
      res.json({ plant: await getSafeHomologacaoPlant(projectId) });
    } catch (err) {
      req.log.error({ err }, "Failed to upload technician plant photo");
      res.status(500).json({ message: "Não foi possível enviar a foto." });
    }
  },
);

// ─── Projects ─────────────────────────────────────────────────────────────────

router.get("/homologacao/projects", requireHomologacao, async (req: AuthenticatedRequest, res) => {
  try {
    // Technicians only see projects explicitly assigned to them.
    const projects = await db
      .select(SAFE_PROJECT_DETAIL_FIELDS)
      .from(projectsTable)
        .where(assignedProjectWhere(req.technician!.id))
      .orderBy(asc(projectsTable.id));
    const ids = projects.map((project) => project.id);
    const processos = ids.length
      ? await db
          .select()
          .from(homologacaoProcessosTable)
          .where(inArray(homologacaoProcessosTable.projectId, ids))
      : [];
    const procByProject = new Map(processos.map((processo) => [processo.projectId, processo]));
    res.json(projects.map((project) => {
      const missingDetails = missingHomologacaoDetails(
        procByProject.get(project.id) ?? { ucNumero: null, numeroSolicitacao: null },
      );
      return { ...project, missingDetails, nextRequiredAction: missingDetails[0]?.label ?? null };
    }));
  } catch (err) {
    req.log.error({ err }, "Failed to list homologacao projects");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/homologacao/projects/:id", requireHomologacao, async (req, res) => {
  try {
    const id = parseInt(req.params.id as string, 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }

    const project = await requireHomologacaoProject(id, (req as AuthenticatedRequest).technician!.id);
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }

    await getOrCreateProcesso(id);
    await ensureClientIntakeDocuments(id);
    const technicianId = (req as AuthenticatedRequest).technician!.id;
    const [contract] = await db.select()
      .from(homologacaoProjectContractsTable)
      .where(and(
        eq(homologacaoProjectContractsTable.projectId, id),
        eq(homologacaoProjectContractsTable.technicianId, technicianId),
      ))
      .orderBy(desc(homologacaoProjectContractsTable.id))
      .limit(1);
    const contractAccepted = contract?.status === "signed";
    const [checklist, documents, services, [intake], plant, concessionaria] = await Promise.all([
      db
        .select()
        .from(projectChecklistItemsTable)
        .where(eq(projectChecklistItemsTable.projectId, id))
        .orderBy(
          asc(projectChecklistItemsTable.sortOrder),
          asc(projectChecklistItemsTable.id)
        ),
      contractAccepted ? db
        .select()
        .from(documentsTable)
        .where(eq(documentsTable.projectId, id))
        .orderBy(asc(documentsTable.id)) : Promise.resolve([]),
      // Technicians must not see any service financials (values, costs, PIX
      // accounts) — only what the service is and its execution/payment status.
      db
        .select({
          id: servicesTable.id,
          name: servicesTable.name,
          tipoServico: servicesTable.tipoServico,
          status: servicesTable.status,
          statusPagamento: servicesTable.statusPagamento,
          pagamentoRealizado: servicesTable.pagamentoRealizado,
          dataExecucao: servicesTable.dataExecucao,
          dataInicio: servicesTable.dataInicio,
          dataTermino: servicesTable.dataTermino,
        })
        .from(servicesTable)
        .where(eq(servicesTable.projectId, id))
        .orderBy(asc(servicesTable.id)),
      db
        .select()
        .from(clientIntakeSubmissionsTable)
        .where(eq(clientIntakeSubmissionsTable.projectId, id))
        .limit(1),
      getSafeHomologacaoPlant(id),
      getProjectConcessionaria(id),
    ]);
    const concessionariaDocuments = concessionaria
      ? await db.select({
          id: concessionariaDocumentsTable.id,
          name: concessionariaDocumentsTable.name,
          title: concessionariaDocumentsTable.title,
          contentType: concessionariaDocumentsTable.contentType,
          sourceUrl: concessionariaDocumentsTable.sourceUrl,
          versionLabel: concessionariaDocumentsTable.versionLabel,
          referenceDate: concessionariaDocumentsTable.referenceDate,
        }).from(concessionariaDocumentsTable)
          .where(eq(concessionariaDocumentsTable.concessionariaId, concessionaria.id))
          .orderBy(asc(concessionariaDocumentsTable.id))
      : [];

    // Ficha do cliente: lista fixa de campos, sem as senhas das unidades.
    const d = intake?.data ?? {};
    const clientIntake = intake
      ? {
          status: intake.status,
          submittedAt: intake.submittedAt,
          data: {
            nomeCompleto: d.nomeCompleto,
            cpf: d.cpf,
            rgCnh: d.rgCnh,
            titularidadeUnidadeConsumidora: d.titularidadeUnidadeConsumidora,
            enderecoInstalacao: d.enderecoInstalacao,
            telefone: d.telefone,
            email: d.email,
            numeroUnidadeConsumidora: d.numeroUnidadeConsumidora,
            numeroUnidadeRateio: d.numeroUnidadeRateio,
            unidadesRateio: Array.isArray(d.unidadesRateio)
              ? d.unidadesRateio.map((value, index) => {
                  const unit = value && typeof value === "object"
                    ? value as Record<string, unknown>
                    : {};
                  return {
                    id: typeof unit.id === "string" ? unit.id : `rateio-${index + 1}`,
                    numero: typeof unit.numero === "string" ? unit.numero : "",
                    trocaTitularidade: unit.trocaTitularidade === "sim" || unit.trocaTitularidade === "nao"
                      ? unit.trocaTitularidade
                      : "",
                    dataTrocaTitularidade: typeof unit.dataTrocaTitularidade === "string"
                      ? unit.dataTrocaTitularidade
                      : "",
                  };
                })
              : typeof d.numeroUnidadeConsumidoraRateio === "string" && d.numeroUnidadeConsumidoraRateio
                ? [{
                    id: "rateio-legado-1",
                    numero: d.numeroUnidadeConsumidoraRateio,
                    trocaTitularidade: "",
                    dataTrocaTitularidade: "",
                  }]
                : [],
          },
        }
      : null;

    res.json({
      project: toSafeProject(project),
      plant,
      concessionaria: concessionaria ? {
        ...concessionaria,
        documents: concessionariaDocuments.map((document) => ({
          ...document,
          downloadUrl: `/api/homologacao/concessionarias/${concessionaria.id}/documents/${document.id}/download`,
        })),
      } : null,
      checklist,
      documents,
      services,
      clientIntake,
      contract: contract ? {
        id: contract.id,
        status: contract.status,
        content: contract.content,
        contractVersion: contract.contractVersion,
        templateCode: contract.templateCode,
        templateVersion: contract.templateVersion,
        signerName: contract.signerName,
        signerCpf: contract.signerCpf,
        signedAt: contract.signedAt,
      } : null,
      contractAccepted,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to get homologacao project detail");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/homologacao/projects/:id/contract/sign", requireHomologacao, async (req: AuthenticatedRequest, res) => {
  try {
    const id = Number.parseInt(String(req.params.id), 10);
    const parsed = signServiceContractSchema.extend({ contractId: z.number().int().positive() }).safeParse(req.body);
    if (!Number.isInteger(id) || !parsed.success || !isValidCpf(parsed.data?.cpf ?? "")) {
      res.status(400).json({ message: "Informe nome completo, CPF válido e confirme a assinatura." });
      return;
    }
    const technicianId = req.technician!.id;
    const signed = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM projects WHERE id = ${id} FOR UPDATE`);
      const [project] = await tx.select({ technicianId: projectsTable.homologacaoTechnicianId })
        .from(projectsTable).where(eq(projectsTable.id, id)).limit(1);
      if (project?.technicianId !== technicianId) throw new Error("PROJECT_NOT_ASSIGNED");
      const [contract] = await tx.select()
        .from(homologacaoProjectContractsTable)
        .where(and(
          eq(homologacaoProjectContractsTable.projectId, id),
          eq(homologacaoProjectContractsTable.technicianId, technicianId),
        ))
        .orderBy(desc(homologacaoProjectContractsTable.id))
        .limit(1);
      if (!contract) throw new Error("CONTRACT_NOT_READY");
      if (contract.id !== parsed.data.contractId) throw new Error("CONTRACT_NOT_READY");
      if (contract.status === "signed") throw new Error("CONTRACT_ALREADY_SIGNED");
      const [result] = await tx.update(homologacaoProjectContractsTable)
        .set({
          status: "signed",
          signerName: parsed.data.fullName,
          signerCpf: parsed.data.cpf,
          signedAt: new Date(),
        })
        .where(eq(homologacaoProjectContractsTable.id, contract.id))
        .returning({
          id: homologacaoProjectContractsTable.id,
          status: homologacaoProjectContractsTable.status,
          signerName: homologacaoProjectContractsTable.signerName,
          signedAt: homologacaoProjectContractsTable.signedAt,
        });
      return result;
    });
    res.json({ contract: signed });
  } catch (err) {
    if (err instanceof Error && err.message === "PROJECT_NOT_ASSIGNED") {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }
    if (err instanceof Error && err.message === "CONTRACT_NOT_READY") {
      res.status(409).json({ message: "O contrato ainda não está disponível para assinatura" });
      return;
    }
    if (err instanceof Error && err.message === "CONTRACT_ALREADY_SIGNED") {
      res.status(409).json({ message: "Este contrato já foi assinado" });
      return;
    }
    req.log.error({ err }, "Failed to sign homologacao contract");
    res.status(500).json({ message: "Não foi possível registrar a assinatura" });
  }
});

const updateSchema = HOMOLOGACAO_TECHNICIAN_PROJECT_PATCH_SCHEMA;

router.patch("/homologacao/projects/:id", requireHomologacao, async (req: AuthenticatedRequest, res) => {
  try {
    const id = parseInt(req.params.id as string, 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }

    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }

    // Verify project is in homologacao scope before applying any update.
    const current = await requireHomologacaoProject(id, req.technician!.id);
    if (!current) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }

    const patch: Record<string, unknown> = {};
    if (parsed.data.notes !== undefined) patch.notes = parsed.data.notes;
    if (parsed.data.estimatedActivation !== undefined)
      patch.estimatedActivation = parsed.data.estimatedActivation;

    const [updated] = await db
      .update(projectsTable)
      .set(patch)
      .where(eq(projectsTable.id, id))
      .returning();

    res.json(toSafeProject(updated));
  } catch (err) {
    req.log.error({ err }, "Failed to update homologacao project");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.patch("/homologacao/checklist/:itemId", requireHomologacao, async (req: AuthenticatedRequest, res) => {
  void req;
  res.status(403).json({ message: "O checklist da homologação é calculado automaticamente; não pode ser marcado manualmente." });
});

export default router;
