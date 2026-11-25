import type { HomologacaoProcesso } from "@workspace/db/schema";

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

export function missingHomologacaoDetails(
  processo: Pick<HomologacaoProcesso, "ucNumero" | "numeroSolicitacao">,
): MissingHomologacaoDetail[] {
  return REQUIRED_HOMOLOGACAO_DETAILS.filter(({ field }) => !processo[field]?.trim());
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
