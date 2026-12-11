import { Router, type IRouter, type RequestHandler } from "express";
import { db } from "@workspace/db";
import {
  servicesTable,
  serviceFilesTable,
  serviceTeamMembersTable,
  installerTeamMembersTable,
  installerAccountsTable,
  serviceQualityRatingsTable,
  serviceReturnsTable,
  serviceReturnPhotosTable,
  whatsappSendsTable,
  insertServiceSchema,
  insertServiceFileSchema,
  type ServiceFile,
  serviceMaterialItemsTable,
  projectPurchasesTable,
} from "@workspace/db/schema";
import { eq, and, desc, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod/v4";
import multer from "multer";
import { ObjectStorageService } from "../../lib/objectStorage";
import { serviceChecklistKey } from "../../lib/service-checklists";
import { loadExecution } from "../../lib/execution";
import { sendServiceProposalSchema } from "../../lib/service-proposal";
import { installerDefaults, applyProfileGroup } from "../../lib/team-assignment-defaults";
import { getPortalUrl } from "../../lib/messaging";
import { isWhatsAppConfigured, sendText } from "../../lib/whatsmiau";
import { buildTeamServiceProposalMessage } from "../../lib/service-proposal-notifications";

import {
  loadMaterialChain,
  loadMaterialItems,
  materialListLockReason,
  materialItemsSchema,
  replaceMaterialItems,
  validateVisitLink,
} from "../../lib/service-materials";

const router: IRouter = Router();
const objectStorage = new ObjectStorageService();

const ALLOWED_UPLOAD_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/jpg"];
const _upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const uploadSingle: RequestHandler = (req, res, next) => {
  _upload.single("file")(req, res, (err) => {
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      res.status(400).json({ message: "Arquivo muito grande. Máximo de 10 MB." });
      return;
    }
    next(err as Error);
  });
};

const workflowOwnedFields = {
  propostaEquipe: true,
  propostaEquipeContaId: true,
  propostaStatus: true,
  propostaEscopo: true,
  propostaValor: true,
  propostaFormaPagamento: true,
  propostaCondicoesPagamento: true,
  propostaDataSolicitada: true,
  propostaEnviadaEm: true,
  propostaRespondidaEm: true,
  propostaRespondidaPor: true,
  contratoTermos: true,
  contratoConteudo: true,
  contratoVersao: true,
  contratoAssinadoEm: true,
  contratoAssinadoPor: true,
  contratoAssinadoCpf: true,
  contratoAssinadoContaId: true,
} as const;
const createServiceSchema = insertServiceSchema.omit(workflowOwnedFields);
const updateServiceSchema = insertServiceSchema.partial().omit(workflowOwnedFields);

// Load the installer team members assigned to a service (joined with member details).
async function loadServiceMembers(serviceId: number) {
  const rows = await db
    .select({ member: installerTeamMembersTable, linkId: serviceTeamMembersTable.id })
    .from(serviceTeamMembersTable)
    .innerJoin(
      installerTeamMembersTable,
      eq(serviceTeamMembersTable.memberId, installerTeamMembersTable.id)
    )
    .where(eq(serviceTeamMembersTable.serviceId, serviceId));
  return rows.map((r) => r.member);
}

router.get("/services", async (req, res) => {
  try {
    const conditions: SQL[] = [];
    if (req.query.status) conditions.push(eq(servicesTable.status, String(req.query.status)));
    if (req.query.projectId)
      conditions.push(eq(servicesTable.projectId, parseInt(String(req.query.projectId), 10)));

    const services = conditions.length
      ? await db.select().from(servicesTable).where(and(...conditions)).orderBy(desc(servicesTable.id))
      : await db.select().from(servicesTable).orderBy(desc(servicesTable.id));

    const ids = services.map((s) => s.id);
    const files = ids.length
      ? await db.select().from(serviceFilesTable).where(inArray(serviceFilesTable.serviceId, ids))
      : [];
    const filesByService = new Map<number, ServiceFile[]>();
    for (const f of files) {
      const list = filesByService.get(f.serviceId) ?? [];
      list.push(f);
      filesByService.set(f.serviceId, list);
    }

    const memberLinks = ids.length
      ? await db
          .select({ member: installerTeamMembersTable, serviceId: serviceTeamMembersTable.serviceId })
          .from(serviceTeamMembersTable)
          .innerJoin(
            installerTeamMembersTable,
            eq(serviceTeamMembersTable.memberId, installerTeamMembersTable.id)
          )
          .where(inArray(serviceTeamMembersTable.serviceId, ids))
      : [];
    const membersByService = new Map<number, any[]>();
    for (const l of memberLinks) {
      const list = membersByService.get(l.serviceId) ?? [];
      list.push(l.member);
      membersByService.set(l.serviceId, list);
    }

    res.json(
      services.map((s) => ({
        ...s,
        files: filesByService.get(s.id) ?? [],
        members: membersByService.get(s.id) ?? [],
      }))
    );
  } catch (err) {
    req.log.error({ err }, "Failed to list services");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/services/:id/proposal/send", async (req, res) => {
  try {
    const id = Number.parseInt(String(req.params.id), 10);
    const parsed = sendServiceProposalSchema.safeParse(req.body);
    if (!Number.isInteger(id) || !parsed.success) {
      res.status(400).json({
        message: "Informe a equipe, escopo, valor, forma e condições de pagamento e termos do contrato.",
        errors: parsed.success ? undefined : parsed.error.issues,
      });
      return;
    }
    const [team] = await db
      .select({
        id: installerAccountsTable.id,
        teamName: installerAccountsTable.teamName,
        whatsappGroupJid: installerAccountsTable.whatsappGroupJid,
        whatsappGroupName: installerAccountsTable.whatsappGroupName,
      })
      .from(installerAccountsTable)
      .where(eq(installerAccountsTable.teamName, parsed.data.teamName))
      .limit(1);
    if (!team) {
      res.status(400).json({ message: "Selecione uma equipe cadastrada." });
      return;
    }
    if (!team.whatsappGroupJid || !team.whatsappGroupJid.endsWith("@g.us")) {
      res.status(409).json({
        message: "O grupo de WhatsApp não está vinculado corretamente ao cadastro desta equipe.",
      });
      return;
    }
    if (!isWhatsAppConfigured()) {
      res.status(503).json({ message: "O envio pelo WhatsApp não está configurado no servidor." });
      return;
    }

    const now = new Date();
    const updated = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM services WHERE id = ${id} FOR UPDATE`);
      const [service] = await tx
        .select({ id: servicesTable.id, propostaStatus: servicesTable.propostaStatus })
        .from(servicesTable)
        .where(eq(servicesTable.id, id))
        .limit(1);
      if (!service) throw new Error("SERVICE_NOT_FOUND");
      if (["aceita", "assinada"].includes(service.propostaStatus)) {
        throw new Error("PROPOSAL_ALREADY_ACCEPTED");
      }
      const [result] = await tx
        .update(servicesTable)
        .set({
          propostaEquipe: parsed.data.teamName,
          propostaEquipeContaId: team.id,
          propostaStatus: "enviada",
          propostaEscopo: parsed.data.scope,
          propostaValor: parsed.data.agreedValue,
          propostaFormaPagamento: parsed.data.paymentMethod,
          propostaCondicoesPagamento: parsed.data.paymentConditions,
          propostaDataSolicitada: null,
          propostaEnviadaEm: now,
          propostaRespondidaEm: null,
          propostaRespondidaPor: null,
          contratoTermos: parsed.data.contractTerms,
          contratoConteudo: null,
          contratoStatus: "pendente",
          contratoTemplateCode: null,
          contratoTemplateVersao: null,
          contratoAssinadoEm: null,
          contratoAssinadoPor: null,
          contratoAssinadoCpf: null,
          contratoAssinadoContaId: null,
          contratoAceitoEm: null,
          contratoAceitoPor: null,
          equipeExecucao: null,
          updatedAt: now,
        })
        .where(eq(servicesTable.id, id))
        .returning();
      return result;
    });
    const message = buildTeamServiceProposalMessage({
      teamName: team.teamName,
      serviceId: updated.id,
      serviceName: updated.name,
      scheduledAt: updated.dataExecucao,
      agreedValue: parsed.data.agreedValue,
      paymentMethod: parsed.data.paymentMethod,
      paymentConditions: parsed.data.paymentConditions,
      scope: parsed.data.scope,
      portalUrl: getPortalUrl(),
    });
    const delivery = await sendText(team.whatsappGroupJid, message);
    try {
      await db.insert(whatsappSendsTable).values({
        projectId: updated.projectId,
        templateCode: "SERVICE-PROPOSAL",
        targetType: "grupo",
        targetKind: "instalacao",
        targetJid: team.whatsappGroupJid,
        targetLabel: team.whatsappGroupName || team.teamName,
        body: message,
        status: delivery.ok ? "enviado" : "falhou",
        error: delivery.ok ? null : delivery.error,
        sentBy: "system",
      });
    } catch (logError) {
      req.log.error({ err: logError, serviceId: updated.id }, "Failed to save service proposal WhatsApp log");
    }
    if (!delivery.ok) {
      req.log.error({
        serviceId: updated.id,
        teamAccountId: team.id,
        error: delivery.error,
      }, "Service proposal was saved but WhatsApp delivery failed");
      res.status(502).json({
        message: `A proposta foi salva, mas não chegou ao grupo: ${delivery.error}. Confira o grupo vinculado e tente enviar novamente.`,
      });
      return;
    }
    res.json({
      ...updated,
      files: await db.select().from(serviceFilesTable).where(eq(serviceFilesTable.serviceId, id)),
      proposalNotificationSent: true,
    });
  } catch (err) {
    if (err instanceof Error && err.message === "SERVICE_NOT_FOUND") {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    if (err instanceof Error && err.message === "PROPOSAL_ALREADY_ACCEPTED") {
      res.status(409).json({ message: "A proposta já foi aceita e não pode ser substituída." });
      return;
    }
    req.log.error({ err }, "Failed to send service proposal");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/services", async (req, res) => {
  try {
    const parsed = createServiceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    if (parsed.data.execucaoServicoId != null) {
      const linkError = await validateVisitLink(
        { id: -1, projectId: parsed.data.projectId ?? null, tipoServico: parsed.data.tipoServico ?? null },
        parsed.data.execucaoServicoId,
      );
      if (linkError) {
        res.status(400).json({ message: linkError });
        return;
      }
    }
    const assignment = parsed.data.equipeExecucao
      ? await installerDefaults(parsed.data.equipeExecucao, {}, req.body) : null;
    const [service] = await db.insert(servicesTable).values({ ...parsed.data, ...assignment?.patch }).returning();
    await applyProfileGroup(service.projectId, "instalacao", assignment?.profile);
    res.status(201).json({ ...service, files: [] });
  } catch (err) {
    req.log.error({ err }, "Failed to create service");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/services/:id", async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const [service] = await db.select().from(servicesTable).where(eq(servicesTable.id, id));
    if (!service) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    const [files, members] = await Promise.all([
      db.select().from(serviceFilesTable).where(eq(serviceFilesTable.serviceId, id)),
      loadServiceMembers(id),
    ]);
    res.json({ ...service, files, members });
  } catch (err) {
    req.log.error({ err }, "Failed to get service");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Nota de qualidade pós-serviço (administração) ────────────────────────────

router.get("/services/:id/quality-rating", async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const [row] = await db.select().from(serviceQualityRatingsTable).where(eq(serviceQualityRatingsTable.serviceId, id));
    res.json(row ?? null);
  } catch (err) {
    req.log.error({ err }, "Failed to load quality rating");
    res.status(500).json({ message: "Internal server error" });
  }
});

const qualityRatingSchema = z.object({
  rating: z.number().int().min(1).max(5),
  notes: z.string().trim().max(2000).nullish(),
});

router.put("/services/:id/quality-rating", async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const parsed = qualityRatingSchema.safeParse(req.body);
    if (isNaN(id) || !parsed.success) {
      res.status(400).json({ message: "Informe uma nota de 1 a 5." });
      return;
    }
    const [service] = await db.select().from(servicesTable).where(eq(servicesTable.id, id));
    if (!service) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    if (service.status !== "Concluído") {
      res.status(409).json({ message: "A nota só pode ser registrada após a conclusão do serviço." });
      return;
    }
    const teamCondition =
      service.propostaStatus === "assinada" && service.propostaEquipeContaId
        ? eq(installerAccountsTable.id, service.propostaEquipeContaId)
        : service.equipeExecucao
          ? eq(installerAccountsTable.teamName, service.equipeExecucao)
          : undefined;
    const [account] = teamCondition
      ? await db.select({ id: installerAccountsTable.id }).from(installerAccountsTable).where(teamCondition).limit(1)
      : [];
    if (!account) {
      res.status(400).json({ message: "O serviço não tem equipe cadastrada para receber a nota." });
      return;
    }
    const now = new Date();
    const values = { accountId: account.id, rating: parsed.data.rating, notes: parsed.data.notes ?? null, ratedBy: "admin" };
    const [row] = await db
      .insert(serviceQualityRatingsTable)
      .values({ serviceId: id, ...values })
      .onConflictDoUpdate({ target: serviceQualityRatingsTable.serviceId, set: { ...values, updatedAt: now } })
      .returning();
    res.json(row);
  } catch (err) {
    req.log.error({ err }, "Failed to save quality rating");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Visita Técnica: materiais e cadeia até a liberação ──────────────────────

router.get("/services/:id/materials-chain", async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const [service] = await db
      .select({ id: servicesTable.id, execucaoServicoId: servicesTable.execucaoServicoId })
      .from(servicesTable)
      .where(eq(servicesTable.id, id));
    if (!service) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    res.json(await loadMaterialChain(id));
  } catch (err) {
    req.log.error({ err }, "Failed to load material chain");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.put("/services/:id/materials", async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const parsed = materialItemsSchema.safeParse(req.body);
    if (isNaN(id) || !parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.success ? undefined : parsed.error.issues });
      return;
    }
    const [service] = await db
      .select({ id: servicesTable.id, execucaoServicoId: servicesTable.execucaoServicoId })
      .from(servicesTable)
      .where(eq(servicesTable.id, id));
    if (!service) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    if (service.execucaoServicoId == null) {
      res.status(409).json({ message: "Vincule a visita a um serviço de execução antes de registrar materiais." });
      return;
    }
    const lock = await materialListLockReason(id);
    if (lock) {
      res.status(409).json({ message: lock });
      return;
    }
    res.json(await replaceMaterialItems(id, parsed.data.items));
  } catch (err) {
    req.log.error({ err }, "Failed to save material list");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/services/:id/materials", async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    res.json(await loadMaterialItems(id));
  } catch (err) {
    req.log.error({ err }, "Failed to load material list");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/services/:id/execution", async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    res.json(await loadExecution(id));
  } catch (err) {
    req.log.error({ err }, "Failed to load service execution");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.patch("/services/:id", async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const parsed = updateServiceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    if (parsed.data.execucaoServicoId != null) {
      const [visit] = await db
        .select({ id: servicesTable.id, projectId: servicesTable.projectId, tipoServico: servicesTable.tipoServico })
        .from(servicesTable)
        .where(eq(servicesTable.id, id));
      if (!visit) {
        res.status(404).json({ message: "Serviço não encontrado" });
        return;
      }
      const linkError = await validateVisitLink(
        {
          id,
          projectId: parsed.data.projectId !== undefined ? parsed.data.projectId : visit.projectId,
          tipoServico: parsed.data.tipoServico !== undefined ? parsed.data.tipoServico : visit.tipoServico,
        },
        parsed.data.execucaoServicoId,
      );
      if (linkError) {
        res.status(400).json({ message: linkError });
        return;
      }
    }
    if (
      parsed.data.equipeExecucao !== undefined ||
      parsed.data.name !== undefined ||
      parsed.data.tipoServico !== undefined ||
      parsed.data.endereco !== undefined
    ) {
      const [existing] = await db
        .select({
          propostaStatus: servicesTable.propostaStatus,
          equipeExecucao: servicesTable.equipeExecucao,
          name: servicesTable.name,
          tipoServico: servicesTable.tipoServico,
          endereco: servicesTable.endereco,
        })
        .from(servicesTable)
        .where(eq(servicesTable.id, id))
        .limit(1);
      if (!existing) {
        res.status(404).json({ message: "Serviço não encontrado" });
        return;
      }
      if (
        ["enviada", "aceita"].includes(existing.propostaStatus) &&
        ((parsed.data.name !== undefined && parsed.data.name !== existing.name) ||
          (parsed.data.tipoServico !== undefined && parsed.data.tipoServico !== existing.tipoServico) ||
          (parsed.data.endereco !== undefined && parsed.data.endereco !== existing.endereco))
      ) {
        res.status(409).json({
          message: "Nome, tipo e endereço ficam bloqueados enquanto a equipe analisa ou assina o contrato.",
        });
        return;
      }
      if (
        parsed.data.equipeExecucao &&
        ["enviada", "aceita"].includes(existing.propostaStatus) &&
        parsed.data.equipeExecucao !== existing.equipeExecucao
      ) {
        res.status(409).json({ message: "A equipe só será atribuída após a assinatura do contrato." });
        return;
      }
    }
    const [before] = await db.select().from(servicesTable).where(eq(servicesTable.id, id));
    const assignment = before && parsed.data.equipeExecucao
      && parsed.data.equipeExecucao !== before.equipeExecucao
      ? await installerDefaults(parsed.data.equipeExecucao, before, req.body) : null;
    const [service] = await db
      .update(servicesTable)
      .set({ ...parsed.data, ...assignment?.patch, updatedAt: new Date() })
      .where(eq(servicesTable.id, id))
      .returning();
    if (!service) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    await applyProfileGroup(service.projectId, "instalacao", assignment?.profile);
    const files = await db
      .select()
      .from(serviceFilesTable)
      .where(eq(serviceFilesTable.serviceId, id));
    res.json({ ...service, files });
  } catch (err) {
    req.log.error({ err }, "Failed to update service");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.delete("/services/:id", async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const [service] = await db.select({ id: servicesTable.id }).from(servicesTable).where(eq(servicesTable.id, id));
    if (!service) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    await db.transaction(async (tx) => {
      await tx.delete(serviceFilesTable).where(eq(serviceFilesTable.serviceId, id));
      await tx.delete(serviceTeamMembersTable).where(eq(serviceTeamMembersTable.serviceId, id));
      await tx.delete(serviceQualityRatingsTable).where(eq(serviceQualityRatingsTable.serviceId, id));
      const returnIds = (
        await tx.select({ id: serviceReturnsTable.id }).from(serviceReturnsTable).where(eq(serviceReturnsTable.serviceId, id))
      ).map((r) => r.id);
      if (returnIds.length) {
        await tx.delete(serviceReturnPhotosTable).where(inArray(serviceReturnPhotosTable.returnId, returnIds));
        await tx.delete(serviceReturnsTable).where(eq(serviceReturnsTable.serviceId, id));
      }
      await tx.delete(serviceMaterialItemsTable).where(eq(serviceMaterialItemsTable.visitServiceId, id));
      await tx.update(servicesTable).set({ execucaoServicoId: null }).where(eq(servicesTable.execucaoServicoId, id));
      await tx.update(projectPurchasesTable).set({ serviceId: null }).where(eq(projectPurchasesTable.serviceId, id));
      await tx.delete(servicesTable).where(eq(servicesTable.id, id));
    });
    res.status(204).end();
  } catch (err) {
    req.log.error({ err }, "Failed to delete service");
    res.status(500).json({ message: "Internal server error" });
  }
});

const addFileSchema = insertServiceFileSchema.omit({ serviceId: true });

router.post("/services/:id/files", async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const parsed = addFileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const [file] = await db
      .insert(serviceFilesTable)
      .values({ ...parsed.data, serviceId: id })
      .returning();
    res.status(201).json(file);
  } catch (err) {
    req.log.error({ err }, "Failed to add service file");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.delete("/files/:fileId", async (req, res) => {
  try {
    const fileId = parseInt(req.params.fileId, 10);
    await db.delete(serviceFilesTable).where(eq(serviceFilesTable.id, fileId));
    res.status(204).end();
  } catch (err) {
    req.log.error({ err }, "Failed to delete service file");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Assign team members to a service ─────────────────────────────────────────

const setMembersSchema = z.object({ memberIds: z.array(z.number().int()) });

router.put("/services/:id/members", async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const parsed = setMembersSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }

    const [service] = await db
      .select()
      .from(servicesTable)
      .where(eq(servicesTable.id, id))
      .limit(1);
    if (!service) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }

    // Every assigned member must belong to the installer account whose team is
    // assigned to this service (services.equipeExecucao).
    if (parsed.data.memberIds.length) {
      if (!service.equipeExecucao) {
        res.status(400).json({ message: "Defina a equipe de execução do serviço antes de atribuir membros" });
        return;
      }
      const accountCondition =
        service.propostaStatus === "assinada" && service.propostaEquipeContaId
          ? eq(installerAccountsTable.id, service.propostaEquipeContaId)
          : eq(installerAccountsTable.teamName, service.equipeExecucao);
      const [account] = await db
        .select({ id: installerAccountsTable.id })
        .from(installerAccountsTable)
        .where(accountCondition)
        .limit(1);
      if (!account) {
        res.status(400).json({ message: "Equipe de execução não corresponde a nenhuma equipe cadastrada" });
        return;
      }
      const validMembers = await db
        .select({ id: installerTeamMembersTable.id })
        .from(installerTeamMembersTable)
        .where(
          and(
            eq(installerTeamMembersTable.accountId, account.id),
            inArray(installerTeamMembersTable.id, parsed.data.memberIds)
          )
        );
      if (validMembers.length !== new Set(parsed.data.memberIds).size) {
        res.status(400).json({ message: "Um ou mais membros não pertencem à equipe deste serviço" });
        return;
      }
    }

    await db.transaction(async (tx) => {
      await tx.delete(serviceTeamMembersTable).where(eq(serviceTeamMembersTable.serviceId, id));
      if (parsed.data.memberIds.length) {
        await tx
          .insert(serviceTeamMembersTable)
          .values(parsed.data.memberIds.map((memberId) => ({ serviceId: id, memberId })));
      }
      // Admin-set line-ups are approved by definition; clearing all members
      // resets any pending escalation.
      await tx
        .update(servicesTable)
        .set(
          parsed.data.memberIds.length
            ? {
                escalacaoStatus: "aprovada",
                escalacaoDecididaPor: "admin",
                escalacaoDecididaEm: new Date(),
                updatedAt: new Date(),
              }
            : {
                escalacaoStatus: null,
                escalacaoEnviadaPor: null,
                escalacaoEnviadaEm: null,
                escalacaoDecididaPor: null,
                escalacaoDecididaEm: null,
                updatedAt: new Date(),
              }
        )
        .where(eq(servicesTable.id, id));
    });
    res.json({ members: await loadServiceMembers(id) });
  } catch (err) {
    req.log.error({ err }, "Failed to set service members");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Escalação proposta pelo instalador: aprovar / recusar ────────────────────

const escalacaoDecisionSchema = z.object({
  decision: z.enum(["aprovada", "recusada"]),
});

router.post("/services/:id/escalacao/decision", async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const parsed = escalacaoDecisionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const [service] = await db.select().from(servicesTable).where(eq(servicesTable.id, id));
    if (!service) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    if (service.escalacaoStatus !== "pendente") {
      res.status(409).json({ message: "Não há escalação pendente para este serviço" });
      return;
    }
    await db.transaction(async (tx) => {
      // Rejecting removes the proposed line-up so the installer can resubmit.
      if (parsed.data.decision === "recusada") {
        await tx.delete(serviceTeamMembersTable).where(eq(serviceTeamMembersTable.serviceId, id));
      }
      await tx
        .update(servicesTable)
        .set({
          escalacaoStatus: parsed.data.decision,
          escalacaoDecididaPor: "admin",
          escalacaoDecididaEm: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(servicesTable.id, id));
    });
    const [updated] = await db.select().from(servicesTable).where(eq(servicesTable.id, id));
    res.json({ ...updated, members: await loadServiceMembers(id) });
  } catch (err) {
    req.log.error({ err }, "Failed to decide escalação");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Upload contract or comprovante (kind via path) ───────────────────────────

async function handleServiceUpload(
  serviceId: number,
  field: "contratoUrl" | "comprovanteUrl",
  file: Express.Multer.File
) {
  const uploadURL = await objectStorage.getObjectEntityUploadURL();
  const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
  const gcsRes = await fetch(uploadURL, {
    method: "PUT",
    body: file.buffer,
    headers: { "Content-Type": file.mimetype },
  });
  if (!gcsRes.ok) throw new Error("storage upload failed");
  const fileUrl = `/api/storage${objectPath}`;
  const patch: Record<string, unknown> = { [field]: fileUrl, updatedAt: new Date() };
  // Uploading a contract moves it into "enviado" (ready for signature).
  if (field === "contratoUrl") patch.contratoStatus = "enviado";
  const [updated] = await db
    .update(servicesTable)
    .set(patch)
    .where(eq(servicesTable.id, serviceId))
    .returning();
  return updated;
}

router.post("/services/:id/contract/upload", uploadSingle, async (req, res) => {
  const id = parseInt(String(req.params.id), 10);
  if (isNaN(id) || !req.file) {
    res.status(400).json({ message: "Requisição inválida" });
    return;
  }
  if (!ALLOWED_UPLOAD_TYPES.includes(req.file.mimetype)) {
    res.status(400).json({ message: "Tipo não permitido. Use PDF, JPG ou PNG." });
    return;
  }
  try {
    const updated = await handleServiceUpload(id, "contratoUrl", req.file);
    if (!updated) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    res.json(updated);
  } catch (err) {
    req.log.error({ err }, "Failed to upload contract");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/services/:id/comprovante/upload", uploadSingle, async (req, res) => {
  const id = parseInt(String(req.params.id), 10);
  if (isNaN(id) || !req.file) {
    res.status(400).json({ message: "Requisição inválida" });
    return;
  }
  if (!ALLOWED_UPLOAD_TYPES.includes(req.file.mimetype)) {
    res.status(400).json({ message: "Tipo não permitido. Use PDF, JPG ou PNG." });
    return;
  }
  try {
    const updated = await handleServiceUpload(id, "comprovanteUrl", req.file);
    if (!updated) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    res.json(updated);
  } catch (err) {
    req.log.error({ err }, "Failed to upload comprovante");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/services/:id/lighting-design/upload", uploadSingle, async (req, res) => {
  const id = Number.parseInt(String(req.params.id), 10);
  if (!Number.isInteger(id) || !req.file) {
    res.status(400).json({ message: "Requisição inválida" });
    return;
  }
  if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(req.file.mimetype)) {
    res.status(400).json({ message: "Envie um PDF ou imagem JPG, PNG ou WebP." });
    return;
  }
  try {
    const [service] = await db
      .select({ id: servicesTable.id, tipoServico: servicesTable.tipoServico })
      .from(servicesTable)
      .where(eq(servicesTable.id, id))
      .limit(1);
    if (!service) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    if (serviceChecklistKey(service.tipoServico) !== "instalacao_usina") {
      res.status(400).json({ message: "O projeto luminotécnico só pode ser anexado a serviços de instalação." });
      return;
    }
    const uploadURL = await objectStorage.getObjectEntityUploadURL();
    const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
    const storageResponse = await fetch(uploadURL, {
      method: "PUT",
      body: req.file.buffer,
      headers: { "Content-Type": req.file.mimetype },
    });
    if (!storageResponse.ok) throw new Error("storage upload failed");
    const [file] = await db
      .insert(serviceFilesTable)
      .values({
        serviceId: id,
        kind: "projeto_luminotecnico",
        name: req.file.originalname,
        url: `/api/storage${objectPath}`,
      })
      .returning();
    res.status(201).json(file);
  } catch (err) {
    req.log.error({ err }, "Failed to upload service lighting design");
    res.status(500).json({ message: "Falha ao enviar projeto luminotécnico" });
  }
});

export default router;
