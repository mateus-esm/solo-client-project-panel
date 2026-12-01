export type FinancePeriod = "all" | "week" | "month" | "custom";

export interface DateRange {
  startDate: string | null;
  endDate: string | null;
}

function dateInSaoPaulo(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function addCalendarDays(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

export function expectedHomologacaoPaymentDate(input: {
  dataAtivacao?: string | null;
  montagemConcluidaAt?: Date | string | null;
  estimatedActivation?: string | null;
  dataConclusaoPrevista?: string | null;
}): string | null {
  const source = input.dataAtivacao
    ?? (input.montagemConcluidaAt
      ? new Date(input.montagemConcluidaAt).toISOString().slice(0, 10)
      : null)
    ?? input.estimatedActivation
    ?? input.dataConclusaoPrevista;
  if (!source || !/^\d{4}-\d{2}-\d{2}$/.test(source)) return null;
  return addCalendarDays(source, 5);
}

export function getHomologacaoFinanceRange(
  period: FinancePeriod,
  startDate: string | null,
  endDate: string | null,
  now = new Date(),
): DateRange {
  if (period === "all") return { startDate: null, endDate: null };
  if (period === "custom") return { startDate, endDate };

  const today = dateInSaoPaulo(now);
  if (period === "month") {
    const start = `${today.slice(0, 7)}-01`;
    const nextMonth = addCalendarDays(
      `${today.slice(0, 7)}-01`,
      new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate(),
    );
    return { startDate: start, endDate: addCalendarDays(nextMonth, -1) };
  }

  const weekday = new Date(`${today}T00:00:00.000Z`).getUTCDay();
  const daysFromMonday = (weekday + 6) % 7;
  const start = addCalendarDays(today, -daysFromMonday);
  return { startDate: start, endDate: addCalendarDays(start, 6) };
}

export function isDateInRange(date: string | null, range: DateRange): boolean {
  if (!date) return range.startDate === null && range.endDate === null;
  if (range.startDate && date < range.startDate) return false;
  if (range.endDate && date > range.endDate) return false;
  return true;
}

export function summarizeHomologacaoFinanceRows<T extends {
  pago: boolean;
  valor: number;
  dataReferencia: string | null;
}>(rows: T[], range: DateRange): { projects: T[]; totals: { recebido: number; aReceber: number; total: number } } {
  const projects = rows.filter((row) => isDateInRange(row.dataReferencia, range));
  const recebido = projects.filter((row) => row.pago).reduce((sum, row) => sum + row.valor, 0);
  const aReceber = projects.filter((row) => !row.pago).reduce((sum, row) => sum + row.valor, 0);
  return { projects, totals: { recebido, aReceber, total: recebido + aReceber } };
}
