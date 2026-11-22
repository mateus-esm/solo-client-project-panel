/**
 * Execução ao vivo de serviços: sessões de trabalho, RDO e avisos ao grupo.
 */
import { db } from "@workspace/db";
import {
  servicesTable,
  serviceFilesTable,
  serviceWorkSessionsTable,
  serviceDailyReportsTable,
  notificationTemplatesTable,
  whatsappSendsTable,
  type NotifyResult,
  type ServiceDailyReport,
  type ServiceWorkSession,
} from "@workspace/db/schema";
import { and, asc, eq, isNull, lt, ne, sql } from "drizzle-orm";
import { z } from "zod/v4";
import { logger } from "./logger";
import { sendText } from "./whatsmiau";
import { findGroup } from "./whatsapp-groups";
import { renderTemplate, TEMPLATE_BY_CODE } from "./whatsapp-templates";
import { EXECUTION_TEMPLATE_CODES } from "./execution-templates";
import { SERVICE_CHECKLISTS, serviceChecklistKey } from "./service-checklists";

type ServiceRow = typeof servicesTable.$inferSelect;

const TZ = "America/Sao_Paulo";
// O Brasil não tem horário de verão desde 2019: São Paulo é UTC-3 o ano todo.
const SP_OFFSET = "-03:00";
export const REMINDER_HOUR = 17;
export const REMINDER_MINUTE = 30;

// ─── Tempo (America/Sao_Paulo) ────────────────────────────────────────────────

export function spDateString(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

export function spTimeString(d: Date): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

function spDateBr(d: Date): string {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: TZ }).format(d);
}

/** Instante em que o lembrete do dia `dateStr` (YYYY-MM-DD) passa a valer. */
export function reminderCutoff(dateStr: string): Date {
  const hh = String(REMINDER_HOUR).padStart(2, "0");
  const mm = String(REMINDER_MINUTE).padStart(2, "0");
  return new Date(`${dateStr}T${hh}:${mm}:00${SP_OFFSET}`);
}

// ─── RDO ──────────────────────────────────────────────────────────────────────

const optionalCount = z.number().int().min(0).max(100000).nullish();
const optionalText = z.string().trim().max(4000).nullish();

export const rdoSchema = z.object({
  modulesInstalled: optionalCount,
  stringsDone: optionalCount,
  hoursWorked: z.number().gt(0).max(24),
  headcount: z.number().int().min(1).max(200),
  progressPercent: z.number().int().min(0).max(100),
  occurrences: optionalText,
  difficulties: optionalText,
  weather: z.string().trim().min(1).max(500),
  safety: z.string().trim().min(1).max(2000),
  nextSteps: optionalText,
});
export type RdoInput = z.infer<typeof rdoSchema>;

export const endExecutionSchema = z.object({
  kind: z.enum(["dia", "final"]),
  rdo: rdoSchema,
});

export function formatRdoSummary(r: RdoInput | ServiceDailyReport): string {
  const lines: string[] = [];
  if (r.modulesInstalled != null) lines.push(`• Módulos instalados: ${r.modulesInstalled}`);
  if (r.stringsDone != null) lines.push(`• Strings concluídas: ${r.stringsDone}`);
  lines.push(`• Horas trabalhadas: ${r.hoursWorked}h`);
  lines.push(`• Pessoas no serviço: ${r.headcount}`);
  lines.push(`• Avanço do serviço: ${r.progressPercent}%`);
  lines.push(`• Clima: ${r.weather}`);
  lines.push(`• Segurança: ${r.safety}`);
  if (r.occurrences) lines.push(`• Ocorrências: ${r.occurrences}`);
  if (r.difficulties) lines.push(`• Dificuldades: ${r.difficulties}`);
  if (r.nextSteps) lines.push(`• Próximos passos: ${r.nextSteps}`);
  return lines.join("\n");
}

// ─── Checklist (regra de conclusão preservada) ───────────────────────────────

/** Itens do checklist que ainda impedem a conclusão (feitos + evidência exigida). */
export async function pendingChecklistItems(service: ServiceRow): Promise<string[]> {
  const templateKey = serviceChecklistKey(service.tipoServico);
  const template = templateKey ? SERVICE_CHECKLISTS[templateKey] : null;
  if (!template) return [];
  const progress = service.checklistData ?? {};
  const checks = await Promise.all(
    template.items.map(async (item) => {
      const state = progress[item.key];
      if (!item.evidenceRequired || !state?.done) return { item, complete: Boolean(state?.done) };
      const [evidence] = await db
        .select({ id: serviceFilesTable.id })
        .from(serviceFilesTable)
        .where(
          and(
            eq(serviceFilesTable.serviceId, service.id),
            eq(serviceFilesTable.kind, `evidence:${item.key}`),
          ),
        )
        .limit(1);
      return { item, complete: Boolean(evidence) };
    }),
  );
  return checks.filter((c) => !c.complete).map((c) => c.item.label);
}

// ─── Templates ────────────────────────────────────────────────────────────────

/** Garante que o template existe no banco (instalações antigas já semeadas). */
async function loadTemplate(code: string) {
  const factory = TEMPLATE_BY_CODE.get(code);
  if (!factory) throw new Error(`Template ${code} não existe no catálogo`);
  await db
    .insert(notificationTemplatesTable)
    .values({
      code: factory.code,
      categoria: factory.categoria,
      nome: factory.nome,
      quandoUsar: factory.quandoUsar,
      publico: factory.publico,
      vars: factory.vars,
      body: factory.body,
      ativo: true,
      sortOrder: 900,
    })
    .onConflictDoNothing();
  const [row] = await db
    .select()
    .from(notificationTemplatesTable)
    .where(eq(notificationTemplatesTable.code, code));
  return row;
}

/**
 * Envia o template ao grupo de instalação do projeto do serviço e registra o
 * resultado no log de envios. Nunca lança: o resultado (inclusive falha) volta
 * para ser gravado na sessão e exibido ao técnico e ao admin.
 */
export async function notifyServiceGroup(
  service: Pick<ServiceRow, "id" | "projectId">,
  code: string,
  values: Record<string, string | undefined>,
): Promise<NotifyResult> {
  const at = new Date().toISOString();
  const fail = (error: string): NotifyResult => {
    logger.error({ serviceId: service.id, code, error }, "Aviso de execução ao grupo não enviado");
    return { status: "falhou", error, at };
  };
  try {
    const template = await loadTemplate(code);
    if (!template.ativo) return fail("Template arquivado na biblioteca — nada foi enviado");
    if (service.projectId == null) return fail("Serviço sem projeto vinculado — sem grupo para avisar");
    const group = await findGroup(service.projectId, "instalacao");
    if (!group) return fail("Projeto sem grupo de WhatsApp da equipe de instalação vinculado");

    const text = renderTemplate(template.body, values);
    const envio = await sendText(group.jid, text);
    await db.insert(whatsappSendsTable).values({
      projectId: service.projectId,
      templateCode: code,
      targetType: "grupo",
      targetKind: "instalacao",
      targetJid: group.jid,
      targetLabel: "Grupo da equipe de instalação",
      body: text,
      status: envio.ok ? "enviado" : "falhou",
      error: envio.ok ? null : envio.error,
      sentBy: "execucao",
    });
    return envio.ok ? { status: "enviado", at } : fail(envio.error);
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

export function startMessageValues(
  service: Pick<ServiceRow, "name" | "equipeExecucao">,
  session: Pick<ServiceWorkSession, "startedAt" | "teamOnSite">,
) {
  const names = session.teamOnSite;
  return {
    servico: service.name,
    data: spDateBr(session.startedAt),
    hora: spTimeString(session.startedAt),
    equipe: service.equipeExecucao ?? "Equipe de execução",
    membros: names.length ? names.map((n) => `• ${n}`).join("\n") : "",
  };
}

export function endMessageCode(kind: "dia" | "final") {
  return kind === "final" ? EXECUTION_TEMPLATE_CODES.conclusao : EXECUTION_TEMPLATE_CODES.fimDia;
}

export function endMessageValues(
  service: Pick<ServiceRow, "name">,
  session: Pick<ServiceWorkSession, "startedAt">,
  endedAt: Date,
  rdo: ServiceDailyReport,
) {
  return {
    servico: service.name,
    data: spDateBr(session.startedAt),
    inicio: spTimeString(session.startedAt),
    fim: spTimeString(endedAt),
    relatorio: formatRdoSummary(rdo),
  };
}

// ─── Leitura (portal e ERP) ──────────────────────────────────────────────────

export async function loadExecution(serviceId: number) {
  const [sessions, reports, files] = await Promise.all([
    db
      .select()
      .from(serviceWorkSessionsTable)
      .where(eq(serviceWorkSessionsTable.serviceId, serviceId))
      .orderBy(asc(serviceWorkSessionsTable.startedAt)),
    db
      .select()
      .from(serviceDailyReportsTable)
      .where(eq(serviceDailyReportsTable.serviceId, serviceId)),
    db
      .select()
      .from(serviceFilesTable)
      .where(and(eq(serviceFilesTable.serviceId, serviceId), sql`${serviceFilesTable.kind} LIKE 'rdo:%'`)),
  ]);
  const reportBySession = new Map(reports.map((r) => [r.sessionId, r]));
  return sessions.map((s) => ({
    ...s,
    report: reportBySession.get(s.id) ?? null,
    photos: files.filter((f) => f.kind === `rdo:${s.id}`),
  }));
}

// ─── Lembrete das 17:30 ──────────────────────────────────────────────────────

/**
 * Avisa o grupo uma vez por dia por sessão ainda aberta (sem RDO) depois das
 * 17:30. `now` é injetável para teste. Devolve quantas sessões foram avisadas.
 */
export async function runRdoReminders(now: Date = new Date()): Promise<number> {
  const today = spDateString(now);
  const cutoff = reminderCutoff(today);
  if (now < cutoff) return 0;

  const open = await db
    .select({ session: serviceWorkSessionsTable, service: servicesTable })
    .from(serviceWorkSessionsTable)
    .innerJoin(servicesTable, eq(serviceWorkSessionsTable.serviceId, servicesTable.id))
    .where(
      and(
        isNull(serviceWorkSessionsTable.endedAt),
        // Quem começou depois das 17:30 de hoje ainda não "perdeu" o horário.
        lt(serviceWorkSessionsTable.startedAt, cutoff),
        sql`${serviceWorkSessionsTable.reminderDate} IS DISTINCT FROM ${today}`,
        ne(servicesTable.status, "Concluído"),
      ),
    );

  let sent = 0;
  for (const { session, service } of open) {
    // Reivindica atomicamente: duas instâncias não mandam o mesmo lembrete.
    const [claimed] = await db
      .update(serviceWorkSessionsTable)
      .set({ reminderDate: today })
      .where(
        and(
          eq(serviceWorkSessionsTable.id, session.id),
          isNull(serviceWorkSessionsTable.endedAt),
          sql`${serviceWorkSessionsTable.reminderDate} IS DISTINCT FROM ${today}`,
        ),
      )
      .returning({ id: serviceWorkSessionsTable.id });
    if (!claimed) continue;

    const result = await notifyServiceGroup(service, EXECUTION_TEMPLATE_CODES.lembrete, {
      servico: service.name,
      inicio: spTimeString(session.startedAt),
    });
    await db
      .update(serviceWorkSessionsTable)
      .set({ reminderNotify: result })
      .where(eq(serviceWorkSessionsTable.id, session.id));
    sent += 1;
  }
  return sent;
}

let reminderTimer: NodeJS.Timeout | null = null;
let reminderRunning = false;

export function startRdoReminderJob(intervalMs = 60_000): void {
  if (reminderTimer) return;
  reminderTimer = setInterval(() => {
    if (reminderRunning) return;
    reminderRunning = true;
    runRdoReminders()
      .catch((err) => logger.error({ err }, "Falha no job de lembrete do RDO"))
      .finally(() => {
        reminderRunning = false;
      });
  }, intervalMs);
  reminderTimer.unref();
}

