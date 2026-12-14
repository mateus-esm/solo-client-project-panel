/**
 * Rotas internas de usinas (plants).
 * GET   /internal/plants                      — lista
 * GET   /internal/plants/by-project/:projectId — usina do projeto (null se não houver)
 * POST  /internal/plants                      — cria
 * PATCH /internal/plants/:id                  — atualiza (credenciais Enel: só por /plants/:id/enel)
 *
 * Toda resposta passa por publicPlant: a senha Enel cifrada nunca sai da API.
 */
import { Router, type IRouter, type RequestHandler } from "express";
import multer from "multer";
import { db } from "@workspace/db";
import { plantsTable, projectsTable, concessionariasTable } from "@workspace/db/schema";
import { eq, asc, and, sql } from "drizzle-orm";
import { z } from "zod/v4";
import { autoAdvanceHomologacao } from "../../lib/homologacao-workflow";
import { ObjectStorageService } from "../../lib/objectStorage";
import { matchConcessionaria } from "../../lib/concessionarias";
import { fillConcessionariaTrackingLink } from "../../lib/concessionaria-sync";
import { publicPlant } from "../../lib/enel-credentials";

const router: IRouter = Router();
const objectStorage = new ObjectStorageService();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const uploadSingle: RequestHandler = (req, res, next) => {
  upload.single("file")(req, res, (err) => {
    if (err) {
      res.status(400).json({ message: "Arquivo inválido ou muito grande (máx. 10MB)" });
      return;
    }
    next();
  });
};
const ALLOWED_CONTENT_TYPES = ["application/pdf", "image/jpeg", "image/png"];
const ADMIN_PLANT_FILE_FIELDS = {
  fotoPadrao: "fotoPadraoObjectPath",
  fotoQuadroCasa: "fotoQuadroCasaObjectPath",
  fichaHomologacaoAnterior: "fichaHomologacaoAnteriorObjectPath",
  propostaAnterior: "propostaAnteriorObjectPath",
  listaMateriais: "listaMateriaisObjectPath",
} as const;

const nullableNum = z.coerce.number().nullish();
const nullableInt = z.coerce.number().int().nullish();

const plantSchema = z.object({
  projectId: z.coerce.number().int().nullish(),
  clientId: z.coerce.number().int().nullish(),
  name: z.string().nullish(),
  tipoUsina: z.string().nullish(),
  status: z.string().nullish(),
  concessionaria: z.string().nullish(),
  concessionariaId: z.coerce.number().int().positive().nullish(),
  enderecoInstalacao: z.string().nullish(),
  city: z.string().nullish(),
  state: z.string().nullish(),
  potenciaInstaladaKwp: nullableNum,
  areaConstruidaM2: nullableNum,
  geracaoEstimadaKwh: nullableNum,
  receitaEstimada: nullableNum,
  consumoMedioMensal: nullableNum,
  dataInicio: z.string().nullish(),
  dataAtivacao: z.string().nullish(),
  moduloFabricante: z.string().nullish(),
  moduloPotenciaW: nullableNum,
  moduloQuantidade: nullableInt,
  inversorFabricante: z.string().nullish(),
  inversorPotenciaKw: nullableNum,
  inversorQuantidade: nullableInt,
  tipoEstrutura: z.string().nullish(),
  disjuntor: z.string().nullish(),
  padraoEntradaEnel: z.string().nullish(),
  distanciaAtePadraoM: nullableNum,
  observacoesTecnicasFechamento: z.string().nullish(),
  isExpansao: z.boolean().optional(),
  equipamentosExistentes: z.string().nullish(),
  tipoMonitoramento: z.string().nullish(),
  monitoramentoUrl: z.string().nullish(),
  monitoramentoLoginSolo: z.string().nullish(),
  monitoramentoSenhaSolo: z.string().nullish(),
  monitoramentoLoginCliente: z.string().nullish(),
  monitoramentoSenhaCliente: z.string().nullish(),
  monitoramentoIntegradoSolo: z.boolean().optional(),
  plantaCriadaNoMonitoramento: z.boolean().optional(),
  plantaCriadaNoSoloApp: z.boolean().optional(),
  driveUrl: z.string().nullish(),
  observacoes: z.string().nullish(),
});

async function resolveConcessionariaId(input: {
  concessionariaId?: number | null;
  concessionaria?: string | null;
  state?: string | null;
}) {
  if (input.concessionariaId !== undefined) return input.concessionariaId;
  const name = input.concessionaria?.trim();
  if (!name) return null;
  const candidates = await db.select({
    id: concessionariasTable.id,
    name: concessionariasTable.name,
    state: concessionariasTable.state,
  }).from(concessionariasTable)
    .where(sql`lower(trim(${concessionariasTable.name})) = lower(trim(${name}))`)
    .orderBy(asc(concessionariasTable.id));
  const match = matchConcessionaria(candidates, input.concessionaria, input.state);
  return match?.id ?? null;
}

router.get("/plants", async (req, res) => {
  try {
    const rows = await db.select().from(plantsTable).orderBy(asc(plantsTable.id));
    res.json(rows.map(publicPlant));
  } catch (err) {
    req.log.error({ err }, "Failed to list plants");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/plants/by-project/:projectId", async (req, res) => {
  try {
    const projectId = parseInt(req.params.projectId, 10);
    const [plant] = await db.select().from(plantsTable).where(eq(plantsTable.projectId, projectId));
    res.json(plant ? publicPlant(plant) : null);
  } catch (err) {
    req.log.error({ err }, "Failed to get plant by project");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/plants", async (req, res) => {
  try {
    const parsed = plantSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    // Uma usina por projeto — o índice único garante, mas a mensagem aqui é útil.
    if (parsed.data.projectId) {
      const [exists] = await db
        .select({ id: plantsTable.id })
        .from(plantsTable)
        .where(eq(plantsTable.projectId, parsed.data.projectId))
        .limit(1);
      if (exists) {
        res.status(409).json({ message: "Este projeto já tem uma usina cadastrada", plantId: exists.id });
        return;
      }
      // Herda o cliente do projeto quando não vier explícito.
      if (!parsed.data.clientId) {
        const [proj] = await db
          .select({ clientId: projectsTable.clientId })
          .from(projectsTable)
          .where(eq(projectsTable.id, parsed.data.projectId))
          .limit(1);
        if (proj?.clientId) parsed.data.clientId = proj.clientId;
      }
    }
    parsed.data.concessionariaId = await resolveConcessionariaId(parsed.data);
    const [plant] = await db.insert(plantsTable).values(parsed.data).returning();
    if (plant.projectId != null) {
      await autoAdvanceHomologacao(plant.projectId);
      await fillConcessionariaTrackingLink(plant.projectId);
    }
    res.status(201).json(publicPlant(plant));
  } catch (err) {
    req.log.error({ err }, "Failed to create plant");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.patch("/plants/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const parsed = plantSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    let concessionariaId = parsed.data.concessionariaId;
    if (concessionariaId === undefined
      && (parsed.data.concessionaria !== undefined || parsed.data.state !== undefined)) {
      const [existing] = await db.select({
        concessionaria: plantsTable.concessionaria,
        state: plantsTable.state,
      }).from(plantsTable).where(eq(plantsTable.id, id)).limit(1);
      concessionariaId = await resolveConcessionariaId({
        concessionaria: parsed.data.concessionaria !== undefined
          ? parsed.data.concessionaria
          : existing?.concessionaria,
        state: parsed.data.state !== undefined ? parsed.data.state : existing?.state,
      });
    }
    const [plant] = await db
      .update(plantsTable)
      .set({
        ...parsed.data,
        ...(concessionariaId !== undefined ? { concessionariaId } : {}),
        updatedAt: new Date(),
      })
      .where(eq(plantsTable.id, id))
      .returning();
    if (!plant) {
      res.status(404).json({ message: "Usina não encontrada" });
      return;
    }
    if (plant.projectId != null) {
      await autoAdvanceHomologacao(plant.projectId);
      await fillConcessionariaTrackingLink(plant.projectId);
    }
    res.json(publicPlant(plant));
  } catch (err) {
    req.log.error({ err }, "Failed to update plant");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/plants/:id/files/:field", uploadSingle, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const field = req.params.field as keyof typeof ADMIN_PLANT_FILE_FIELDS;
    const column = ADMIN_PLANT_FILE_FIELDS[field];
    if (!Number.isInteger(id) || !column) {
      res.status(400).json({ message: "Campo de arquivo inválido" });
      return;
    }
    const [existingPlant] = await db.select({ id: plantsTable.id })
      .from(plantsTable)
      .where(eq(plantsTable.id, id))
      .limit(1);
    if (!existingPlant) {
      res.status(404).json({ message: "Usina não encontrada" });
      return;
    }
    if (!req.file) {
      res.status(400).json({ message: "Arquivo não enviado" });
      return;
    }
    if (!ALLOWED_CONTENT_TYPES.includes(req.file.mimetype)) {
      res.status(400).json({ message: "Tipo de arquivo não permitido. Use PDF, JPG ou PNG." });
      return;
    }
    const uploadURL = await objectStorage.getObjectEntityUploadURL();
    const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
    const response = await fetch(uploadURL, {
      method: "PUT",
      body: req.file.buffer,
      headers: { "Content-Type": req.file.mimetype },
    });
    if (!response.ok) {
      req.log.error({ status: response.status }, "Plant file upload failed");
      res.status(502).json({ message: "Falha ao enviar para o armazenamento" });
      return;
    }
    const [plant] = await db.update(plantsTable)
      .set({ [column]: objectPath, updatedAt: new Date() })
      .where(eq(plantsTable.id, id))
      .returning({ id: plantsTable.id, objectPath: plantsTable[column] });
    if (!plant) {
      res.status(404).json({ message: "Usina não encontrada" });
      return;
    }
    res.json(plant);
  } catch (err) {
    req.log.error({ err }, "Failed to upload plant file");
    res.status(500).json({ message: "Não foi possível enviar o arquivo." });
  }
});

export default router;
