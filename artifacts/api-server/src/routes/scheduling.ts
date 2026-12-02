import { Router, type IRouter, type Request, type Response } from "express";
import { resolvePortalSession } from "../lib/auth";
import { portalSessionCanWrite } from "../lib/client-view-access";
import { db } from "@workspace/db";
import { schedulingRequestsTable, projectsTable, DEFAULT_SECTION_VISIBILITY, type SectionVisibility } from "@workspace/db/schema";
import { eq, desc } from "drizzle-orm";
import { sendWhatsApp } from "../lib/notifications";

const router: IRouter = Router();

const SOLO_TEAM_PHONE = process.env.SOLO_TEAM_PHONE ?? "5511999999999";

async function requireAuth(req: Request, res: Response): Promise<{ projectId: number; isReadOnlyView: boolean } | null> {
  const token = req.cookies?.solo_session;
  const viewToken = req.cookies?.solo_view_session;
  if (!token && !viewToken) {
    res.status(401).json({ message: "Não autenticado" });
    return null;
  }
  const session = await resolvePortalSession(token, viewToken);
  if (!session) {
    res.status(401).json({ message: "Sessão expirada" });
    return null;
  }
  return session;
}

async function checkSchedulingEnabled(projectId: number, res: Response): Promise<boolean> {
  const [proj] = await db
    .select({ sectionVisibility: projectsTable.sectionVisibility })
    .from(projectsTable)
    .where(eq(projectsTable.id, projectId));
  const sv = (proj?.sectionVisibility as SectionVisibility) ?? { ...DEFAULT_SECTION_VISIBILITY };
  if (sv.scheduling === false) {
    res.status(403).json({ message: "Agendamento desativado para este projeto." });
    return false;
  }
  return true;
}

router.get("/scheduling", async (req: Request, res: Response) => {
  const session = await requireAuth(req, res);
  if (!session) return;
  if (!(await checkSchedulingEnabled(session.projectId, res))) return;

  const requests = await db
    .select()
    .from(schedulingRequestsTable)
    .where(eq(schedulingRequestsTable.projectId, session.projectId))
    .orderBy(desc(schedulingRequestsTable.createdAt));

  res.json(
    requests.map((r) => ({
      id: r.id,
      projectId: r.projectId,
      requestedDate: r.requestedDate,
      notes: r.notes,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
    }))
  );
});

router.post("/scheduling", async (req: Request, res: Response) => {
  const session = await requireAuth(req, res);
  if (!session) return;
  if (!portalSessionCanWrite(session.isReadOnlyView)) {
    res.status(403).json({ message: "Agendamentos estão desativados na visualização somente leitura." });
    return;
  }
  if (!(await checkSchedulingEnabled(session.projectId, res))) return;

  const { requestedDate, notes } = req.body as { requestedDate?: string; notes?: string };
  if (!requestedDate) {
    res.status(400).json({ message: "requestedDate é obrigatório" });
    return;
  }

  // Prevent duplicate pending requests
  const existing = await db
    .select()
    .from(schedulingRequestsTable)
    .where(eq(schedulingRequestsTable.projectId, session.projectId))
    .orderBy(desc(schedulingRequestsTable.createdAt))
    .limit(1);

  const activeStatuses = ["pending", "confirmed"];
  if (existing.length > 0 && activeStatuses.includes(existing[0].status)) {
    res.status(409).json({ message: "Já existe uma solicitação ativa para este projeto." });
    return;
  }

  const [project] = await db
    .select()
    .from(projectsTable)
    .where(eq(projectsTable.id, session.projectId));

  const [created] = await db
    .insert(schedulingRequestsTable)
    .values({ projectId: session.projectId, requestedDate, notes: notes ?? null })
    .returning();

  const clientName = project?.clientName ?? "Cliente";
  const message = `☀️ *Solo Energia* — Nova solicitação de agendamento\n\nCliente: *${clientName}*\nData preferida: *${requestedDate}*${notes ? `\nObservações: ${notes}` : ""}\n\nAcesse o painel para confirmar.`;

  sendWhatsApp(SOLO_TEAM_PHONE, message).catch(() => {});

  res.status(201).json({
    id: created.id,
    projectId: created.projectId,
    requestedDate: created.requestedDate,
    notes: created.notes,
    status: created.status,
    createdAt: created.createdAt.toISOString(),
  });
});

// Client confirms their availability after team has confirmed the date
router.patch("/scheduling/:id/confirm-client", async (req: Request, res: Response) => {
  const session = await requireAuth(req, res);
  if (!session) return;
  if (!portalSessionCanWrite(session.isReadOnlyView)) {
    res.status(403).json({ message: "Agendamentos estão desativados na visualização somente leitura." });
    return;
  }
  if (!(await checkSchedulingEnabled(session.projectId, res))) return;

  const id = Number(req.params.id);
  if (!id || isNaN(id)) {
    res.status(400).json({ message: "ID inválido" });
    return;
  }

  const [request] = await db
    .select()
    .from(schedulingRequestsTable)
    .where(eq(schedulingRequestsTable.id, id));

  if (!request || request.projectId !== session.projectId) {
    res.status(404).json({ message: "Solicitação não encontrada" });
    return;
  }

  if (request.status !== "confirmed") {
    res.status(400).json({ message: "A equipe ainda não confirmou esta visita." });
    return;
  }

  const [updated] = await db
    .update(schedulingRequestsTable)
    .set({ status: "client_confirmed" })
    .where(eq(schedulingRequestsTable.id, id))
    .returning();

  res.json({
    id: updated.id,
    projectId: updated.projectId,
    requestedDate: updated.requestedDate,
    notes: updated.notes,
    status: updated.status,
    createdAt: updated.createdAt.toISOString(),
  });
});

export default router;
