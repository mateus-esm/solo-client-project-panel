import type { HomologacaoProcesso } from "@workspace/db/schema";
import {
  HOMOLOGACAO_KANBAN_MAIN_STAGES,
  HOMOLOGACAO_KANBAN_SIDE_STAGES,
  normalizeHomologacaoStage,
} from "@workspace/db/homologacao-workflow";

export const REQUIRED_HOMOLOGACAO_DETAILS = [
  {
    field: "ucNumero",
    label: "Número da unidade consumidora (UC)",
    anchor: "processo-ucNumero",
  },
  {
    field: "numeroSolicitacao",
    label: "Número de solicitação da concessionária",
    anchor: "processo-numeroSolicitacao",
  },
] as const;

export type MissingHomologacaoDetail = (typeof REQUIRED_HOMOLOGACAO_DETAILS)[number];

type HomologacaoDetailsScope = Pick<HomologacaoProcesso, "ucNumero" | "numeroSolicitacao"> & {
  kanbanStage?: string | null;
  previousKanbanStage?: string | null;
};

const REQUIRED_DETAIL_STAGES: Record<MissingHomologacaoDetail["field"], (typeof HOMOLOGACAO_KANBAN_MAIN_STAGES)[number]> = {
  ucNumero: "projeto_eletrico",
  numeroSolicitacao: "envio_concessionaria",
};

export function missingHomologacaoDetails(processo: HomologacaoDetailsScope): MissingHomologacaoDetail[] {
  const stage = normalizeHomologacaoStage(processo.kanbanStage);
  if (stage === "concluido") return [];

  const effectiveStage = (HOMOLOGACAO_KANBAN_SIDE_STAGES as readonly string[]).includes(stage)
    ? normalizeHomologacaoStage(processo.previousKanbanStage)
    : stage;
  const currentIndex = HOMOLOGACAO_KANBAN_MAIN_STAGES.indexOf(
    effectiveStage as (typeof HOMOLOGACAO_KANBAN_MAIN_STAGES)[number],
  );

  return REQUIRED_HOMOLOGACAO_DETAILS.filter(({ field }) => {
    const requirementIndex = HOMOLOGACAO_KANBAN_MAIN_STAGES.indexOf(REQUIRED_DETAIL_STAGES[field]);
    return requirementIndex <= currentIndex && !processo[field]?.trim();
  });
}

export function isHomologacaoReminderProjectActive(input: {
  projectStage?: string | null;
  homologacaoPaid?: boolean | null;
  dataDePagamento?: string | null;
  kanbanStage?: string | null;
}): boolean {
  const stage = normalizeHomologacaoStage(input.kanbanStage);
  return input.projectStage !== "concluido"
    && input.projectStage !== "pausado"
    && input.projectStage !== "pendencias"
    && !input.homologacaoPaid
    && !input.dataDePagamento
    && stage !== "concluido"
    && !(HOMOLOGACAO_KANBAN_SIDE_STAGES as readonly string[]).includes(stage);
}

const PROJECT_TIME_ZONES: Record<string, string> = {
  AC: "America/Rio_Branco",
  AM: "America/Manaus",
  MT: "America/Cuiaba",
  MS: "America/Campo_Grande",
  RO: "America/Porto_Velho",
  RR: "America/Boa_Vista",
};

export function getProjectTimeZone(state?: string | null): string {
  return PROJECT_TIME_ZONES[(state ?? "").trim().toUpperCase()] ?? "America/Sao_Paulo";
}

function localDateParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return { year: Number(values.year), month: Number(values.month), day: Number(values.day) };
}

export function getProjectLocalDate(now: Date, timeZone: string): string {
  const local = localDateParts(now, timeZone);
  return `${String(local.year).padStart(4, "0")}-${String(local.month).padStart(2, "0")}-${String(local.day).padStart(2, "0")}`;
}

export function getProjectWeekWindow(now: Date, timeZone: string): { startDate: string; endDate: string } {
  const local = localDateParts(now, timeZone);
  const localDate = new Date(Date.UTC(local.year, local.month - 1, local.day));
  const daysSinceMonday = (localDate.getUTCDay() + 6) % 7;
  const monday = new Date(localDate);
  monday.setUTCDate(monday.getUTCDate() - daysSinceMonday);
  const sunday = new Date(monday);
  sunday.setUTCDate(sunday.getUTCDate() + 6);
  return {
    startDate: monday.toISOString().slice(0, 10),
    endDate: sunday.toISOString().slice(0, 10),
  };
}

export function isDeadlineCurrentWeekOrOverdue(
  deadline: string,
  now: Date,
  timeZone: string,
): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deadline)) return false;
  return deadline <= getProjectWeekWindow(now, timeZone).endDate;
}

export function isHomologacaoReminderDue(
  lastAttemptAt: Date | null,
  nextAt: Date | null,
  intervalHours: number,
  now = Date.now(),
): boolean {
  const intervalMs = intervalHours * 60 * 60 * 1000;
  if (lastAttemptAt && lastAttemptAt.getTime() + intervalMs > now) return false;
  if (nextAt && nextAt.getTime() > now) return false;
  return true;
}

export type HomologacaoReminderWindow = {
  startTime: string;
  endTime: string;
  timeZone: string;
  allowedDays: number[];
};

function getLocalParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const weekdayIndex: Record<string, number> = {
    Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
  };
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    weekday: weekdayIndex[values.weekday],
    minutes: Number(values.hour) * 60 + Number(values.minute),
  };
}

function minutesOfDay(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

export function isValidHomologacaoReminderTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(0);
    return true;
  } catch {
    return false;
  }
}

export function isInsideHomologacaoReminderWindow(
  now: Date,
  window: HomologacaoReminderWindow,
): boolean {
  const local = getLocalParts(now, window.timeZone);
  const minutes = local.minutes;
  return window.allowedDays.includes(local.weekday)
    && minutes >= minutesOfDay(window.startTime)
    && minutes < minutesOfDay(window.endTime);
}

function localDateTimeToInstant(
  year: number,
  month: number,
  day: number,
  minutes: number,
  timeZone: string,
): Date {
  const target = Date.UTC(year, month - 1, day, Math.floor(minutes / 60), minutes % 60);
  let candidate = target;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const local = getLocalParts(new Date(candidate), timeZone);
    const represented = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      Math.floor(local.minutes / 60),
      local.minutes % 60,
    );
    const difference = target - represented;
    if (difference === 0) return new Date(candidate);
    candidate += difference;
  }

  // A configured start can fall in a daylight-saving gap. Find the first
  // valid local minute after it on that date instead of scheduling in the past.
  for (let offset = -180; offset <= 180; offset += 1) {
    const instant = candidate + offset * 60_000;
    const local = getLocalParts(new Date(instant), timeZone);
    const targetDate = `${year}-${month}-${day}`;
    const localDate = `${local.year}-${local.month}-${local.day}`;
    if (localDate === targetDate && local.minutes >= minutes) {
      return new Date(instant);
    }
  }
  return new Date(candidate);
}

export function nextHomologacaoReminderWindowStart(
  now: Date,
  window: HomologacaoReminderWindow,
): Date {
  const local = getLocalParts(now, window.timeZone);
  const startMinutes = minutesOfDay(window.startTime);
  const endMinutes = minutesOfDay(window.endTime);
  for (let offset = 0; offset < 8; offset += 1) {
    const day = new Date(Date.UTC(local.year, local.month - 1, local.day + offset));
    if (!window.allowedDays.includes(day.getUTCDay())) continue;
    if (offset === 0 && local.minutes >= startMinutes && local.minutes < endMinutes) {
      return new Date(now);
    }
    if (offset === 0 && local.minutes >= endMinutes) continue;
    const start = localDateTimeToInstant(
      day.getUTCFullYear(),
      day.getUTCMonth() + 1,
      day.getUTCDate(),
      startMinutes,
      window.timeZone,
    );
    if (start.getTime() > now.getTime()) return start;
  }
  throw new Error("Could not find the next allowed homologação reminder window");
}

export function buildHomologacaoDetailsReminder(
  technicianName: string,
  projectId: number,
  clientName: string,
  missing: MissingHomologacaoDetail[],
  portalUrl: string,
): string {
  const missingLabels = missing.map(({ label }) => `• ${label}`).join("\n");
  const portalBase = portalUrl.replace(/\/+$/, "");
  return `Olá, ${technicianName.split(" ")[0]}! ☀️\n\nAinda faltam dados obrigatórios para avançar a homologação do projeto de ${clientName}:\n${missingLabels}\n\nPreencha os campos na ficha do processo:\n${portalBase}/homologacao/projetos/${projectId}#${missing[0]?.anchor ?? "processo-ucNumero"}\n\n— Equipe Solo Energia`;
}
