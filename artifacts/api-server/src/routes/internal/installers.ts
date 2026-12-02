import { Router, type IRouter, type RequestHandler } from "express";
import { db } from "@workspace/db";
import {
  installerAccountsTable,
  installerSessionsTable,
  installerTeamMembersTable,
  teamQualificationsTable,
  servicesTable,
  serviceQualityRatingsTable,
  serviceReturnsTable,
} from "@workspace/db/schema";
import { eq, and } from "drizzle-orm";
import { withStatus, summarizeQualifications, todaySaoPaulo } from "../../lib/qualifications";
import { pendingChecklistItems } from "../../lib/execution";
import { z } from "zod/v4";
import multer from "multer";
import { hashPassword, verifyPassword } from "../../lib/installerAuth";
import { ObjectStorageService } from "../../lib/objectStorage";
import { profileDefaultsShape } from "../../lib/profile-defaults";

const router: IRouter = Router();
const objectStorage = new ObjectStorageService();

const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/jpg", "application/pdf"];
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

const accountColumns = {
  id: installerAccountsTable.id,
  name: installerAccountsTable.name,
  email: installerAccountsTable.email,
  teamName: installerAccountsTable.teamName,
  razaoSocial: installerAccountsTable.razaoSocial,
  cnpj: installerAccountsTable.cnpj,
  responsavelNome: installerAccountsTable.responsavelNome,
  responsavelTelefone: installerAccountsTable.responsavelTelefone,
  pixKey: installerAccountsTable.pixKey,
  formaPagamento: installerAccountsTable.formaPagamento,
  bankDetails: installerAccountsTable.bankDetails,
  contactEmail: installerAccountsTable.contactEmail,
  whatsappGroupJid: installerAccountsTable.whatsappGroupJid,
  whatsappGroupName: installerAccountsTable.whatsappGroupName,
  createdAt: installerAccountsTable.createdAt,
};

// ─── List installer accounts (with members) ───────────────────────────────────

router.get("/installers", async (req, res) => {
  try {
    const accounts = await db.select(accountColumns).from(installerAccountsTable);
    const members = await db.select().from(installerTeamMembersTable);
    const byAccount = new Map<number, typeof members>();
    for (const m of members) {
      const list = byAccount.get(m.accountId) ?? [];
      list.push(m);
      byAccount.set(m.accountId, list);
    }
    const quals = await db.select().from(teamQualificationsTable);
    const qualsByAccount = new Map<number, typeof quals>();
    for (const q of quals) {
      const list = qualsByAccount.get(q.accountId) ?? [];
      list.push(q);
      qualsByAccount.set(q.accountId, list);
    }
    const today = todaySaoPaulo();
    res.json(
      accounts.map((a) => {
        const list = qualsByAccount.get(a.id) ?? [];
        return {
          ...a,
          members: byAccount.get(a.id) ?? [],
          qualifications: list.map((q) => withStatus(q, today)),
          qualificationSummary: summarizeQualifications(list, today),
        };
      }),
    );
  } catch (err) {
    req.log.error({ err }, "Failed to list installer accounts");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Qualificações (NR-10, NR-35...) ──────────────────────────────────────────

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const qualificationSchema = z.object({
  type: z.string().trim().min(1),
  customName: z.string().trim().optional(),
  number: z.string().trim().optional(),
  issuedAt: ymd.optional(),
  expiresAt: ymd.optional(),
  memberId: z.coerce.number().int().optional(),
});

router.post("/installers/:id/qualifications", uploadSingle, async (req, res) => {
  try {
    const accountId = parseInt(String(req.params.id), 10);
    if (isNaN(accountId)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    // Campos de formulário vazios chegam como "" — tratar como ausentes.
    const body = Object.fromEntries(Object.entries(req.body ?? {}).filter(([, v]) => v !== ""));
    const parsed = qualificationSchema.safeParse(body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const d = parsed.data;
    if (d.type === "outro" && !d.customName) {
      res.status(400).json({ message: "Informe o nome da qualificação." });
      return;
    }
    if (d.issuedAt && d.expiresAt && d.expiresAt < d.issuedAt) {
      res.status(400).json({ message: "A validade não pode ser anterior à emissão." });
      return;
    }
    const [account] = await db
      .select({ id: installerAccountsTable.id })
      .from(installerAccountsTable)
      .where(eq(installerAccountsTable.id, accountId));
    if (!account) {
      res.status(404).json({ message: "Conta não encontrada" });
      return;
    }
    if (d.memberId !== undefined) {
      const [member] = await db
        .select({ id: installerTeamMembersTable.id })
        .from(installerTeamMembersTable)
        .where(and(eq(installerTeamMembersTable.id, d.memberId), eq(installerTeamMembersTable.accountId, accountId)));
      if (!member) {
        res.status(400).json({ message: "Membro não pertence a esta equipe." });
        return;
      }
    }
    let fileUrl: string | null = null;
    let fileName: string | null = null;
    if (req.file) {
      if (!ALLOWED_IMAGE_TYPES.includes(req.file.mimetype)) {
        res.status(400).json({ message: "Tipo não permitido. Use JPG, PNG ou PDF." });
        return;
      }
      const uploadURL = await objectStorage.getObjectEntityUploadURL();
      const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
      const gcsRes = await fetch(uploadURL, {
        method: "PUT",
        body: req.file.buffer,
        headers: { "Content-Type": req.file.mimetype },
      });
      if (!gcsRes.ok) {
        res.status(502).json({ message: "Falha ao enviar para o armazenamento" });
        return;
      }
      fileUrl = `/api/storage${objectPath}`;
      fileName = req.file.originalname;
    }
    const [row] = await db
      .insert(teamQualificationsTable)
      .values({
        accountId,
        memberId: d.memberId ?? null,
        type: d.type,
        customName: d.type === "outro" ? d.customName ?? null : null,
        number: d.number ?? null,
        issuedAt: d.issuedAt ?? null,
        expiresAt: d.expiresAt ?? null,
        fileUrl,
        fileName,
      })
      .returning();
    res.status(201).json(withStatus(row));
  } catch (err) {
    req.log.error({ err }, "Failed to create qualification");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.delete("/installers/qualifications/:qid", async (req, res) => {
  try {
    const qid = parseInt(String(req.params.qid), 10);
    if (isNaN(qid)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    await db.delete(teamQualificationsTable).where(eq(teamQualificationsTable.id, qid));
    res.status(204).end();
  } catch (err) {
    req.log.error({ err }, "Failed to delete qualification");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Scorecard por equipe ─────────────────────────────────────────────────────
// ?from=YYYY-MM-DD&to=YYYY-MM-DD filtra pela data de conclusão (término, ou última
// atualização quando sem término). "Serviços com retorno" conta serviços concluídos
// da equipe que tiveram ao menos um retorno não cancelado (de qualquer equipe).

router.get("/installers/scorecard", async (req, res) => {
  try {
    const from = typeof req.query.from === "string" && ymd.safeParse(req.query.from).success ? req.query.from : null;
    const to = typeof req.query.to === "string" && ymd.safeParse(req.query.to).success ? req.query.to : null;
    const accounts = await db
      .select({ id: installerAccountsTable.id, teamName: installerAccountsTable.teamName })
      .from(installerAccountsTable);
    const services = await db.select().from(servicesTable);
    const ratings = await db.select().from(serviceQualityRatingsTable);
    const returnRows = await db.select({ serviceId: serviceReturnsTable.serviceId, status: serviceReturnsTable.status }).from(serviceReturnsTable);
    const servicesWithReturnIds = new Set(returnRows.filter((r) => r.status !== "cancelado").map((r) => r.serviceId));
    const ratingByService = new Map(ratings.map((r) => [r.serviceId, r]));
    const inPeriod = (d: Date) => {
      const day = todaySaoPaulo(d);
      return (!from || day >= from) && (!to || day <= to);
    };
    const result = [];
    for (const a of accounts) {
      const mine = services.filter(
        (s) => s.propostaEquipeContaId === a.id && s.propostaStatus === "assinada"
          ? true
          : s.equipeExecucao === a.teamName,
      );
      const done = mine.filter((s) => s.status === "Concluído" && inPeriod(s.dataTermino ?? s.updatedAt));
      const rated = done.map((s) => ratingByService.get(s.id)).filter((r): r is NonNullable<typeof r> => !!r);
      const open = mine.filter((s) => s.status === "Agendado" || s.status === "Em Execução");
      const pendencies = (await Promise.all(open.map((s) => pendingChecklistItems(s)))).reduce(
        (sum, items) => sum + items.length,
        0,
      );
      result.push({
        accountId: a.id,
        servicesExecuted: done.length,
        ratedServices: rated.length,
        averageQuality: rated.length ? Math.round((rated.reduce((s, r) => s + r.rating, 0) / rated.length) * 10) / 10 : null,
        servicesWithReturn: done.filter((s) => servicesWithReturnIds.has(s.id)).length,
        openPendencies: pendencies,
        openServices: open.length,
      });
    }
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "Failed to compute team scorecard");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Create installer account ─────────────────────────────────────────────────

const createInstallerSchema = z.object({
  ...profileDefaultsShape,
  name: z.string().min(1),
  email: z.string().email(),
  teamName: z.string().min(1),
  password: z.string().min(8),
  razaoSocial: z.string().optional(),
  cnpj: z.string().optional(),
  responsavelNome: z.string().optional(),
  responsavelTelefone: z.string().optional(),
});

router.post("/installers", async (req, res) => {
  try {
    const parsed = createInstallerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const { name, email, teamName, password, ...company } = parsed.data;
    const passwordHash = hashPassword(password);
    const [account] = await db
      .insert(installerAccountsTable)
      .values({ name, email: email.toLowerCase().trim(), teamName, passwordHash, ...company })
      .returning(accountColumns);
    res.status(201).json({ ...account, members: [] });
  } catch (err: any) {
    if (err?.constraint === "installer_accounts_email_unique") {
      res.status(409).json({ message: "E-mail já cadastrado" });
      return;
    }
    req.log.error({ err }, "Failed to create installer account");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Update installer company details ─────────────────────────────────────────

const updateInstallerSchema = z.object({
  ...profileDefaultsShape,
  name: z.string().min(1).optional(),
  teamName: z.string().min(1).optional(),
  email: z.string().email().optional(),
  password: z.string().min(8).optional(),
  razaoSocial: z.string().nullish(),
  cnpj: z.string().nullish(),
  responsavelNome: z.string().nullish(),
  responsavelTelefone: z.string().nullish(),
});

router.patch("/installers/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const parsed = updateInstallerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const { email, password, ...rest } = parsed.data;
    const patch: Record<string, unknown> = { ...rest };
    if (email !== undefined) patch.email = email.toLowerCase().trim();
    if (password !== undefined) patch.passwordHash = hashPassword(password);
    if (Object.keys(patch).length === 0) {
      res.status(400).json({ message: "Nada para atualizar" });
      return;
    }
    // Credencial trocada → derruba sessões antigas na mesma transação.
    const account = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(installerAccountsTable)
        .set(patch)
        .where(eq(installerAccountsTable.id, id))
        .returning(accountColumns);
      if (row && (password !== undefined || email !== undefined)) {
        await tx.delete(installerSessionsTable).where(eq(installerSessionsTable.accountId, id));
      }
      return row;
    });
    if (!account) {
      res.status(404).json({ message: "Conta não encontrada" });
      return;
    }
    res.json(account);
  } catch (err: any) {
    if (err?.constraint === "installer_accounts_email_unique" || err?.code === "23505") {
      res.status(409).json({ message: "E-mail já cadastrado" });
      return;
    }
    req.log.error({ err }, "Failed to update installer account");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Validate installer credentials (admin sanity check, no session created) ──

const validateAuthSchema = z.object({ password: z.string().min(1) });

router.post("/installers/:id/validate-auth", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const parsed = validateAuthSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const [account] = await db
      .select({ email: installerAccountsTable.email, passwordHash: installerAccountsTable.passwordHash })
      .from(installerAccountsTable)
      .where(eq(installerAccountsTable.id, id));
    if (!account) {
      res.status(404).json({ message: "Conta não encontrada" });
      return;
    }
    res.json({ ok: verifyPassword(parsed.data.password, account.passwordHash), email: account.email });
  } catch (err) {
    req.log.error({ err }, "Failed to validate installer credentials");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Team members ─────────────────────────────────────────────────────────────

const createMemberSchema = z.object({
  name: z.string().min(1),
  documento: z.string().optional(),
});

router.post("/installers/:id/members", async (req, res) => {
  try {
    const accountId = parseInt(req.params.id, 10);
    if (isNaN(accountId)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const parsed = createMemberSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const [member] = await db
      .insert(installerTeamMembersTable)
      .values({ accountId, name: parsed.data.name, documento: parsed.data.documento ?? null })
      .returning();
    res.status(201).json(member);
  } catch (err) {
    req.log.error({ err }, "Failed to create team member");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.delete("/installers/members/:memberId", async (req, res) => {
  try {
    const memberId = parseInt(String(req.params.memberId), 10);
    if (isNaN(memberId)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    await db.delete(teamQualificationsTable).where(eq(teamQualificationsTable.memberId, memberId));
    await db.delete(installerTeamMembersTable).where(eq(installerTeamMembersTable.id, memberId));
    res.status(204).end();
  } catch (err) {
    req.log.error({ err }, "Failed to delete team member");
    res.status(500).json({ message: "Internal server error" });
  }
});

// Upload member photo or ID document. ?kind=photo|doc
router.post("/installers/members/:memberId/upload", uploadSingle, async (req, res) => {
  const memberId = parseInt(String(req.params.memberId), 10);
  const kind = String(req.query.kind ?? "photo");
  if (isNaN(memberId)) {
    res.status(400).json({ message: "ID inválido" });
    return;
  }
  if (kind !== "photo" && kind !== "doc") {
    res.status(400).json({ message: "kind inválido (use photo ou doc)" });
    return;
  }
  if (!req.file) {
    res.status(400).json({ message: "Arquivo não enviado" });
    return;
  }
  const { mimetype, buffer } = req.file;
  if (!ALLOWED_IMAGE_TYPES.includes(mimetype)) {
    res.status(400).json({ message: "Tipo não permitido. Use JPG, PNG ou PDF." });
    return;
  }
  try {
    const [member] = await db
      .select()
      .from(installerTeamMembersTable)
      .where(eq(installerTeamMembersTable.id, memberId));
    if (!member) {
      res.status(404).json({ message: "Membro não encontrado" });
      return;
    }
    const uploadURL = await objectStorage.getObjectEntityUploadURL();
    const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
    const gcsRes = await fetch(uploadURL, { method: "PUT", body: buffer, headers: { "Content-Type": mimetype } });
    if (!gcsRes.ok) {
      res.status(502).json({ message: "Falha ao enviar para o armazenamento" });
      return;
    }
    const fileUrl = `/api/storage${objectPath}`;
    const [updated] = await db
      .update(installerTeamMembersTable)
      .set(kind === "photo" ? { photoUrl: fileUrl } : { docUrl: fileUrl })
      .where(eq(installerTeamMembersTable.id, memberId))
      .returning();
    res.json(updated);
  } catch (err) {
    req.log.error({ err }, "Failed to upload member file");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Reset installer password ─────────────────────────────────────────────────

const resetPasswordSchema = z.object({
  password: z.string().min(8),
});

router.patch("/installers/:id/password", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const parsed = resetPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const passwordHash = hashPassword(parsed.data.password);
    const [account] = await db
      .update(installerAccountsTable)
      .set({ passwordHash })
      .where(eq(installerAccountsTable.id, id))
      .returning({
        id: installerAccountsTable.id,
        name: installerAccountsTable.name,
        email: installerAccountsTable.email,
        teamName: installerAccountsTable.teamName,
      });
    if (!account) {
      res.status(404).json({ message: "Conta não encontrada" });
      return;
    }
    res.json({ ok: true, ...account });
  } catch (err) {
    req.log.error({ err }, "Failed to reset installer password");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Delete installer account ─────────────────────────────────────────────────

router.delete("/installers/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    // Delete sessions first
    await db
      .delete(installerSessionsTable)
      .where(eq(installerSessionsTable.accountId, id));
    await db.delete(teamQualificationsTable).where(eq(teamQualificationsTable.accountId, id));
    await db
      .delete(installerAccountsTable)
      .where(eq(installerAccountsTable.id, id));
    res.status(204).end();
  } catch (err) {
    req.log.error({ err }, "Failed to delete installer account");
    res.status(500).json({ message: "Internal server error" });
  }
});

export default router;
