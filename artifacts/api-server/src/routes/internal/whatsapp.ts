/**
 * Notificação por WhatsApp direto do ERP.
 *
 * GET  /internal/whatsapp/templates            — catálogo de templates
 * GET  /internal/whatsapp/:projectId/contexto  — destinos + variáveis já preenchidas
 * POST /internal/whatsapp/:projectId/grupos    — cria o grupo do público (idempotente)
 * POST /internal/whatsapp/:projectId/enviar    — envia a mensagem e registra no log
 * GET  /internal/whatsapp/:projectId/historico — o que já foi enviado
 */
import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import {
  projectsTable,
  plantsTable,
  servicesTable,
  projectPurchasesTable,
  homologacaoTechniciansTable,
  whatsappGroupsTable,
  whatsappSendsTable,
  WHATSAPP_GROUP_KINDS,
  WHATSAPP_GROUP_KIND_LABELS,
  type WhatsappGroupKind,
} from "@workspace/db/schema";
import { eq, and, ne, desc, isNotNull } from "drizzle-orm";
import { z } from "zod/v4";
import multer from "multer";
import { ObjectStorageService } from "../../lib/objectStorage";
import {
  AUTO_FILL_OPTIONS,
  TEMPLATE_CATEGORIAS,
  contextDefaults,
  type TemplateContext,
} from "../../lib/whatsapp-templates";
import {
  listarTemplatesAtivos,
  listarTemplatesAdmin,
  criarTemplate,
  atualizarTemplate,
  excluirTemplate,
  restaurarPadrao,
  extrairChaves,
} from "../../lib/template-store";
import {
  ensureGroup,
  findGroup,
  listarGruposDisponiveis,
  vincularGrupo,
  desvincularGrupo,
} from "../../lib/whatsapp-groups";
import {
  isPlausibleBrazilianPhone,
  isWhatsAppConfigured,
  sendButtons,
  sendMedia,
  sendText,
} from "../../lib/whatsmiau";
import { getClientIntakeUrl } from "../../lib/messaging";
import { isAllowedClientIntakeDestination } from "../../lib/client-intake-invitation";
import { resolveAssignedContactPhone } from "../../lib/profile-defaults";

const router: IRouter = Router();
const objectStorage = new ObjectStorageService();
const attachmentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const kindSchema = z.enum(WHATSAPP_GROUP_KINDS);

/** Catálogo para o bloco de envio: só os ativos, já no formato de uso. */
router.get("/whatsapp/templates", async (req, res) => {
  try {
    const templates = await listarTemplatesAtivos();
    res.json({ categorias: TEMPLATE_CATEGORIAS, templates });
  } catch (err) {
    req.log.error({ err }, "Falha ao listar templates");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Administração da biblioteca ──────────────────────────────────────────────

const templateSchema = z.object({
  code: z
    .string()
    .min(2)
    .max(20)
    .regex(/^[A-Za-z0-9-]+$/, "Use só letras, números e hífen"),
  categoria: z.string().min(1),
  nome: z.string().min(1),
  quandoUsar: z.string().default(""),
  publico: z.enum(["cliente", "equipe"]).default("cliente"),
  body: z.string().min(1).max(4096),
  attachmentUrl: z.string().url().nullish(),
  attachmentName: z.string().max(180).nullish(),
  attachmentMimeType: z.string().max(120).nullish(),
  actions: z
    .array(
      z.object({
        kind: z.enum(["reply", "link"]),
        label: z.string().min(1).max(60),
        value: z.string().min(1).max(500),
      }),
    )
    .max(3)
    .default([]),
  ativo: z.boolean().default(true),
  sortOrder: z.coerce.number().int().optional(),
  vars: z
    .array(
      z.object({
        key: z.string(),
        label: z.string(),
        auto: z.string().optional(),
        multiline: z.boolean().optional(),
      }),
    )
    .optional(),
});

router.get("/whatsapp/templates/admin", async (req, res) => {
  try {
    res.json({
      categorias: TEMPLATE_CATEGORIAS,
      autoFills: AUTO_FILL_OPTIONS,
      templates: await listarTemplatesAdmin(),
    });
  } catch (err) {
    req.log.error({ err }, "Falha ao listar templates (admin)");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/whatsapp/templates", async (req, res) => {
  try {
    const parsed = templateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    res.status(201).json(await criarTemplate(parsed.data));
  } catch (err: any) {
    if (err?.code === "23505") {
      res.status(409).json({ message: "Já existe um template com esse código" });
      return;
    }
    req.log.error({ err }, "Falha ao criar template");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/whatsapp/templates/attachment", attachmentUpload.single("file"), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ message: "Selecione um arquivo" });
    return;
  }
  try {
    const { uploadURL, objectPath } = await objectStorage.getPublicObjectUploadURL();
    const upload = await fetch(uploadURL, {
      method: "PUT",
      body: req.file.buffer,
      headers: { "Content-Type": req.file.mimetype || "application/octet-stream" },
    });
    if (!upload.ok) {
      res.status(502).json({ message: "Não foi possível salvar o arquivo" });
      return;
    }
    const origin = `${req.protocol}://${req.get("host")}`;
    res.status(201).json({
      url: `${origin}/api/storage/public-objects/${objectPath}`,
      name: req.file.originalname,
      mimeType: req.file.mimetype || "application/octet-stream",
    });
  } catch (err) {
    req.log.error({ err }, "Falha ao subir anexo de template");
    res.status(500).json({ message: "Não foi possível subir o arquivo" });
  }
});

router.patch("/whatsapp/templates/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const parsed = templateSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const row = await atualizarTemplate(id, parsed.data);
    if (!row) {
      res.status(404).json({ message: "Template não encontrado" });
      return;
    }
    res.json(row);
  } catch (err: any) {
    if (err?.code === "23505") {
      res.status(409).json({ message: "Já existe um template com esse código" });
      return;
    }
    req.log.error({ err }, "Falha ao atualizar template");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.delete("/whatsapp/templates/:id", async (req, res) => {
  try {
    await excluirTemplate(parseInt(req.params.id, 10));
    res.status(204).end();
  } catch (err) {
    req.log.error({ err }, "Falha ao excluir template");
    res.status(500).json({ message: "Internal server error" });
  }
});

/** Traz de volta os templates de fábrica que foram apagados. Não sobrescreve. */
router.post("/whatsapp/templates/restaurar-padrao", async (req, res) => {
  try {
    res.json({ restaurados: await restaurarPadrao() });
  } catch (err) {
    req.log.error({ err }, "Falha ao restaurar templates padrão");
    res.status(500).json({ message: "Internal server error" });
  }
});

/** Prévia das variáveis que o corpo gera — o editor usa enquanto se digita. */
router.post("/whatsapp/templates/chaves", (req, res) => {
  const body = typeof req.body?.body === "string" ? req.body.body : "";
  res.json({ chaves: extrairChaves(body) });
});

// ─── Contexto do projeto ──────────────────────────────────────────────────────

interface Destino {
  id: string;
  tipo: "grupo" | "privado";
  kind: WhatsappGroupKind;
  label: string;
  /** JID de grupo ou telefone normalizável; null quando o destino ainda não existe. */
  jid: string | null;
  detalhe: string;
  /** Grupo ainda não criado: o front oferece o botão de criar. */
  podeCriar: boolean;
}

router.get("/whatsapp/:projectId/contexto", async (req, res) => {
  try {
    const projectId = parseInt(req.params.projectId, 10);
    const [project] = await db.select().from(projectsTable).where(eq(projectsTable.id, projectId));
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }

    const [homologacaoTechnician] = project.homologacaoTechnicianId == null
      ? []
      : await db.select({ name: homologacaoTechniciansTable.name })
          .from(homologacaoTechniciansTable)
          .where(eq(homologacaoTechniciansTable.id, project.homologacaoTechnicianId))
          .limit(1);
    const portalBase = (process.env.PORTAL_URL ?? "").replace(/\/+$/, "");
    const [plant] = await db
      .select({
        potencia: plantsTable.potenciaInstaladaKwp,
        concessionaria: plantsTable.concessionaria,
        monitoramento: plantsTable.monitoramentoUrl,
      })
      .from(plantsTable)
      .where(eq(plantsTable.projectId, projectId))
      .limit(1);

    const [servico] = await db
      .select({ equipe: servicesTable.equipeExecucao })
      .from(servicesTable)
      .where(and(eq(servicesTable.projectId, projectId), ne(servicesTable.status, "Cancelado")))
      .orderBy(desc(servicesTable.id))
      .limit(1);

    const [compra] = await db
      .select({
        transportadora: projectPurchasesTable.transportadora,
        rastreio: projectPurchasesTable.codigoRastreio,
      })
      .from(projectPurchasesTable)
      .where(
        and(
          eq(projectPurchasesTable.projectId, projectId),
          isNotNull(projectPurchasesTable.codigoRastreio),
        ),
      )
      .orderBy(desc(projectPurchasesTable.id))
      .limit(1);

    const potencia = plant?.potencia ?? project.systemPower ?? null;
    const contexto: TemplateContext = {
      primeiroNome: project.clientName.split(" ")[0],
      nomeCliente: project.clientName,
      potencia: potencia ? `${potencia} kWp` : "",
      cidadeUf: [project.city, project.state].filter(Boolean).join("/"),
      valorProjeto: formatBRL(project.valorProjeto ?? project.receitaBruta),
      equipe: servico?.equipe ?? "",
      concessionaria: plant?.concessionaria ?? "Enel",
      transportadora: compra?.transportadora ?? project.trackingCarrier ?? "",
      codigoRastreio: compra?.rastreio ?? project.trackingCode ?? "",
      linkPortal: process.env.PORTAL_URL?.replace(/\/+$/, "") ?? "",
      linkFormulario: getClientIntakeUrl(projectId),
      linkMonitoramento: plant?.monitoramento ?? "",
      tecnicoHomologacao: homologacaoTechnician?.name ?? "",
      valorHomologacao: project.homologacaoValor == null ? "" : formatBRL(project.homologacaoValor),
      linkAceiteHomologacao: portalBase ? `${portalBase}/homologacao/projetos/${projectId}` : "",
    };

    const grupos = await db
      .select()
      .from(whatsappGroupsTable)
      .where(eq(whatsappGroupsTable.projectId, projectId));
    const porKind = new Map(grupos.map((g) => [g.kind as WhatsappGroupKind, g]));

    const destinos: Destino[] = [];

    // Privado do cliente — sempre primeiro, é o caminho mais usado.
    const telefoneOk = project.clientPhone && isPlausibleBrazilianPhone(project.clientPhone);
    destinos.push({
      id: "privado:cliente",
      tipo: "privado",
      kind: "cliente",
      label: "Privado do cliente",
      jid: telefoneOk ? project.clientPhone : null,
      detalhe: project.clientPhone
        ? telefoneOk
          ? project.clientPhone
          : `${project.clientPhone} — número inválido`
        : "Projeto sem telefone cadastrado",
      podeCriar: false,
    });

    for (const kind of WHATSAPP_GROUP_KINDS) {
      const g = porKind.get(kind);
      destinos.push({
        id: `grupo:${kind}`,
        tipo: "grupo",
        kind,
        label: WHATSAPP_GROUP_KIND_LABELS[kind],
        jid: g?.jid ?? null,
        detalhe: g ? g.subject : "Grupo ainda não criado",
        podeCriar: !g,
      });
    }

    // Privado da equipe de instalação e do técnico de homologação.
    if (project.homologacaoTechnicianId != null) {
      const [tecnico] = await db
        .select({ nome: homologacaoTechniciansTable.name, telefone: homologacaoTechniciansTable.phone })
        .from(homologacaoTechniciansTable)
        .where(eq(homologacaoTechniciansTable.id, project.homologacaoTechnicianId));
      if (tecnico) {
        const telefone = resolveAssignedContactPhone(project.homologacaoPhone, tecnico.telefone);
        const ok = telefone && isPlausibleBrazilianPhone(telefone);
        destinos.push({
          id: "privado:homologacao",
          tipo: "privado",
          kind: "homologacao",
          label: `Privado — ${tecnico.nome}`,
          jid: ok ? telefone : null,
          detalhe: ok ? (telefone as string) : "Técnico sem telefone cadastrado",
          podeCriar: false,
        });
      }
    }

    res.json({
      configurado: isWhatsAppConfigured(),
      projeto: {
        id: project.id,
        clientName: project.clientName,
        clientPhone: project.clientPhone,
        potencia,
      },
      contexto: { ...contexto, ...contextDefaults(contexto) },
      destinos,
    });
  } catch (err) {
    req.log.error({ err }, "Falha ao montar contexto de WhatsApp");
    res.status(500).json({ message: "Internal server error" });
  }
});

function formatBRL(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "";
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

// ─── Grupos ───────────────────────────────────────────────────────────────────

router.post("/whatsapp/:projectId/grupos", async (req, res) => {
  try {
    const projectId = parseInt(req.params.projectId, 10);
    const parsed = z.object({ kind: kindSchema }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Público inválido", errors: parsed.error.issues });
      return;
    }
    if (!isWhatsAppConfigured()) {
      res.status(503).json({ message: "WhatsApp não configurado no servidor" });
      return;
    }

    const { group, criado, avisos } = await ensureGroup(projectId, parsed.data.kind);
    res.status(criado ? 201 : 200).json({ group, criado, avisos });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erro desconhecido";
    req.log.error({ err }, "Falha ao criar grupo de WhatsApp");
    res.status(502).json({ message: msg });
  }
});

router.get("/whatsapp/:projectId/grupos", async (req, res) => {
  try {
    const projectId = parseInt(req.params.projectId, 10);
    const rows = await db
      .select()
      .from(whatsappGroupsTable)
      .where(eq(whatsappGroupsTable.projectId, projectId));
    res.json(rows);
  } catch (err) {
    req.log.error({ err }, "Falha ao listar grupos de WhatsApp");
    res.status(500).json({ message: "Internal server error" });
  }
});

/**
 * Grupos que já existem no WhatsApp da Solo, para apontar qual é o do projeto.
 * Com ?projectId, vêm ordenados pela parecença com o nome do cliente.
 */
router.get("/whatsapp/grupos-disponiveis", async (req, res) => {
  try {
    if (!isWhatsAppConfigured()) {
      res.status(503).json({ message: "WhatsApp não configurado no servidor" });
      return;
    }
    let clientName: string | undefined;
    const projectId = req.query.projectId ? parseInt(String(req.query.projectId), 10) : NaN;
    if (Number.isFinite(projectId)) {
      const [p] = await db
        .select({ name: projectsTable.clientName })
        .from(projectsTable)
        .where(eq(projectsTable.id, projectId));
      clientName = p?.name;
    }
    const { grupos, erro } = await listarGruposDisponiveis(clientName);
    if (erro) {
      res.status(502).json({ message: `Não deu para listar os grupos: ${erro}` });
      return;
    }
    res.json({ grupos, clientName: clientName ?? null });
  } catch (err) {
    req.log.error({ err }, "Falha ao listar grupos disponíveis");
    res.status(500).json({ message: "Internal server error" });
  }
});

/** Aponta um grupo que já existe para o projeto, sem alterar nada no grupo. */
router.post("/whatsapp/:projectId/grupos/vincular", async (req, res) => {
  try {
    const projectId = parseInt(req.params.projectId, 10);
    const parsed = z
      .object({ kind: kindSchema, jid: z.string().endsWith("@g.us") })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const group = await vincularGrupo(projectId, parsed.data.kind, parsed.data.jid);
    res.status(201).json({ group });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erro desconhecido";
    req.log.error({ err }, "Falha ao vincular grupo");
    res.status(502).json({ message: msg });
  }
});

/** Solta o vínculo. O grupo continua existindo no WhatsApp, intacto. */
router.delete("/whatsapp/:projectId/grupos/:kind", async (req, res) => {
  try {
    const projectId = parseInt(req.params.projectId, 10);
    const parsed = kindSchema.safeParse(req.params.kind);
    if (!parsed.success) {
      res.status(400).json({ message: "Público inválido" });
      return;
    }
    await desvincularGrupo(projectId, parsed.data);
    res.status(204).end();
  } catch (err) {
    req.log.error({ err }, "Falha ao desvincular grupo");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Envio ────────────────────────────────────────────────────────────────────

const enviarSchema = z.object({
  destinoId: z.string().min(1),
  /** Texto final, já editado pelo operador — é ele que vai para o WhatsApp. */
  texto: z.string().min(1).max(4096),
  templateCode: z.string().optional(),
  attachmentUrl: z.string().url().nullish(),
  attachmentName: z.string().max(180).nullish(),
  attachmentMimeType: z.string().max(120).nullish(),
  actions: z
    .array(
      z.object({
        kind: z.enum(["reply", "link"]),
        label: z.string().min(1).max(60),
        value: z.string().min(1).max(500),
      }),
    )
    .max(3)
    .default([]),
  /** Cria o grupo na hora se o destino for um grupo que ainda não existe. */
  criarGrupoSeNecessario: z.boolean().default(false),
});

router.post("/whatsapp/:projectId/enviar", async (req, res) => {
  try {
    const projectId = parseInt(req.params.projectId, 10);
    const parsed = enviarSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    if (!isWhatsAppConfigured()) {
      res.status(503).json({ message: "WhatsApp não configurado no servidor" });
      return;
    }
    const {
      destinoId,
      texto,
      templateCode,
      attachmentUrl,
      attachmentName,
      attachmentMimeType,
      actions,
      criarGrupoSeNecessario,
    } = parsed.data;

    const [tipo, kindRaw] = destinoId.split(":");
    const kindParsed = kindSchema.safeParse(kindRaw);
    if ((tipo !== "grupo" && tipo !== "privado") || !kindParsed.success) {
      res.status(400).json({ message: "Destino inválido" });
      return;
    }
    const kind = kindParsed.data;
    if (templateCode === "PRJ-01" && !isAllowedClientIntakeDestination(tipo, kind)) {
      res.status(400).json({ message: "O formulário só pode ser enviado ao cliente ou ao grupo do cliente" });
      return;
    }

    const [project] = await db.select().from(projectsTable).where(eq(projectsTable.id, projectId));
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }

    const avisos: string[] = [];
    let target: string | null = null;
    let label = "";

    if (tipo === "grupo") {
      let group = await findGroup(projectId, kind);
      if (!group && criarGrupoSeNecessario) {
        const r = await ensureGroup(projectId, kind);
        group = r.group;
        avisos.push(...r.avisos);
      }
      if (!group) {
        res.status(409).json({ message: "Grupo ainda não criado para este projeto", precisaCriar: true });
        return;
      }
      target = group.jid;
      label = WHATSAPP_GROUP_KIND_LABELS[kind];
    } else if (kind === "cliente") {
      target = project.clientPhone;
      label = "Privado do cliente";
      if (!target) {
        res.status(422).json({ message: "Projeto sem telefone do cliente" });
        return;
      }
    } else if (kind === "homologacao") {
      if (project.homologacaoTechnicianId == null) {
        res.status(422).json({ message: "Nenhum técnico de homologação atribuído" });
        return;
      }
      const [tecnico] = await db
        .select({ nome: homologacaoTechniciansTable.name, telefone: homologacaoTechniciansTable.phone })
        .from(homologacaoTechniciansTable)
        .where(eq(homologacaoTechniciansTable.id, project.homologacaoTechnicianId));
      target = resolveAssignedContactPhone(project.homologacaoPhone, tecnico?.telefone);
      label = `Privado — ${tecnico?.nome ?? "técnico"}`;
      if (!target) {
        res.status(422).json({ message: "Técnico de homologação sem telefone cadastrado" });
        return;
      }
    } else {
      res.status(400).json({ message: "Envio privado não disponível para este público" });
      return;
    }

    if (tipo === "privado" && !isPlausibleBrazilianPhone(target)) {
      res.status(422).json({ message: `Número inválido: ${target}` });
      return;
    }

    const linkActions = actions.filter((action) => action.kind === "link");
    for (const action of linkActions) {
      try {
        new URL(action.value);
      } catch {
        res.status(400).json({ message: `Link inválido no botão "${action.label}"` });
        return;
      }
    }
    const replyActions = actions.filter((action) => action.kind === "reply");
    const textoComLinks =
      linkActions.length > 0
        ? `${texto}\n\n${linkActions.map((action) => `🔗 ${action.label}: ${action.value}`).join("\n")}`
        : texto;

    let envio;
    if (attachmentUrl) {
      envio = await sendMedia(
        target,
        attachmentUrl,
        replyActions.length > 0 ? undefined : textoComLinks,
        attachmentName ?? undefined,
        attachmentMimeType ?? undefined,
      );
    } else if (replyActions.length === 0) {
      envio = await sendText(target, textoComLinks);
    } else {
      envio = await sendButtons(target, textoComLinks, replyActions.map((action) => ({
        type: "reply" as const,
        displayText: action.label,
        id: action.value,
      })));
    }

    if (envio.ok && attachmentUrl && replyActions.length > 0) {
      envio = await sendButtons(
        target,
        textoComLinks,
        replyActions.map((action) => ({
          type: "reply" as const,
          displayText: action.label,
          id: action.value,
        })),
      );
    }

    // O log guarda a falha também: saber que a tentativa existiu evita mandar
    // duas vezes achando que a primeira não saiu.
    const [registro] = await db
      .insert(whatsappSendsTable)
      .values({
        projectId,
        templateCode: templateCode ?? null,
        targetType: tipo,
        targetKind: kind,
        targetJid: target,
        targetLabel: label,
          body: textoComLinks,
          attachmentUrl: attachmentUrl ?? null,
          attachmentName: attachmentName ?? null,
          actions,
        status: envio.ok ? "enviado" : "falhou",
        error: envio.ok ? null : envio.error,
        sentBy: "admin",
      })
      .returning();

    if (!envio.ok) {
      res.status(502).json({ message: `Não foi enviado: ${envio.error}`, envio: registro });
      return;
    }
    res.status(201).json({ envio: registro, avisos });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erro desconhecido";
    req.log.error({ err }, "Falha ao enviar WhatsApp");
    res.status(500).json({ message: msg });
  }
});

router.get("/whatsapp/:projectId/historico", async (req, res) => {
  try {
    const projectId = parseInt(req.params.projectId, 10);
    const rows = await db
      .select()
      .from(whatsappSendsTable)
      .where(eq(whatsappSendsTable.projectId, projectId))
      .orderBy(desc(whatsappSendsTable.createdAt))
      .limit(50);
    res.json(rows);
  } catch (err) {
    req.log.error({ err }, "Falha ao listar histórico de WhatsApp");
    res.status(500).json({ message: "Internal server error" });
  }
});

export default router;
