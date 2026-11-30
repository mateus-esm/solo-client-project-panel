import { useState, useRef, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { FileCheck2, Loader2, Upload, ExternalLink, AlertCircle, CheckCircle2, RotateCw } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { trackEvent, trackHomologacaoStageChanged } from "@/lib/analytics";
import {
  KANBAN_STAGES,
  KANBAN_MAIN_STAGES,
  KANBAN_SIDE_STAGES,
  KANBAN_LABELS,
  homologacaoGet,
  homologacaoPatch,
  homologacaoPost,
  type Processo,
  type KanbanStage,
} from "@/lib/homologacao-api";

/**
 * Ficha do processo Enel — shared by the technician portal and the admin
 * internal project page. `basePath` selects the API surface:
 *   technician: /homologacao/projects/:id/processo (+ /art-nf upload)
 *   admin:      /internal/projects/:id/processo (no upload endpoint — admin
 *               may still toggle ART paga and edit all fields)
 */
export function ProcessoFicha({
  projectId,
  basePath,
  uploadPath,
}: {
  projectId: number;
  basePath: string;
  uploadPath?: string;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const queryKey = ["processo", basePath, projectId];
  const isAdminView = basePath.startsWith("/internal/");
  const reminderSettingsKey = ["homologacao-reminder-settings"];
  const fileInput = useRef<HTMLInputElement>(null);
  const hashNavigated = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [intervalDraft, setIntervalDraft] = useState("");
  const [startTimeDraft, setStartTimeDraft] = useState("09:00");
  const [endTimeDraft, setEndTimeDraft] = useState("17:00");
  const [timeZoneDraft, setTimeZoneDraft] = useState("America/Sao_Paulo");
  const [allowedDaysDraft, setAllowedDaysDraft] = useState([1, 2, 3, 4, 5]);

  const { data: processo, isLoading } = useQuery<Processo>({
    queryKey,
    queryFn: () => homologacaoGet<Processo>(basePath),
    refetchInterval: isAdminView ? 30_000 : false,
  });
  const { data: reminderSettings } = useQuery<{
    intervalHours: number;
    startTime: string;
    endTime: string;
    timeZone: string;
    allowedDays: number[];
  }>({
    queryKey: reminderSettingsKey,
    queryFn: () => homologacaoGet("/internal/homologacao/reminder-settings"),
    enabled: isAdminView,
  });
  useEffect(() => {
    if (!reminderSettings) return;
    setIntervalDraft(String(reminderSettings.intervalHours));
    setStartTimeDraft(reminderSettings.startTime);
    setEndTimeDraft(reminderSettings.endTime);
    setTimeZoneDraft(reminderSettings.timeZone);
    setAllowedDaysDraft(reminderSettings.allowedDays);
  }, [reminderSettings]);
  useEffect(() => {
    if (
      !isAdminView
      || (processo?.reminder?.lastStatus !== "falhou" && !processo?.reminder?.waitingForWindow)
    ) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [isAdminView, processo?.reminder?.lastStatus, processo?.reminder?.waitingForWindow]);
  useEffect(() => {
    if (hashNavigated.current || isLoading || !processo || !window.location.hash) return;
    const targetId = decodeURIComponent(window.location.hash.slice(1));
    const target = document.getElementById(targetId);
    if (target) {
      hashNavigated.current = true;
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [isLoading, processo]);

  const [draft, setDraft] = useState<Partial<Processo> | null>(null);
  const merged = { ...(processo ?? {}), ...(draft ?? {}) } as Processo;

  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) => homologacaoPatch<Processo>(basePath, body),
    onSuccess: (data, variables) => {
      const previous = queryClient.getQueryData<Processo>(queryKey);
      const technicianCompletedRequiredDetails =
        !isAdminView
        && (previous?.missingDetails?.length ?? 0) > 0
        && data.missingDetails?.length === 0;
      queryClient.setQueryData(queryKey, data);
      setDraft(null);
      if (variables.kanbanStage !== undefined) {
        trackHomologacaoStageChanged(previous?.kanbanStage, data.kanbanStage);
      }
      if (technicianCompletedRequiredDetails) {
        trackEvent("homologacao_required_details_completed");
      }
      queryClient.invalidateQueries({ queryKey: ["homologacao-kanban"] });
      queryClient.invalidateQueries({ queryKey: ["internal-projects"] });
      toast({ title: "Ficha atualizada" });
    },
    onError: (err: Error) =>
      toast({ title: "Erro", description: err.message, variant: "destructive" }),
  });
  const saveReminderSettings = useMutation({
    mutationFn: () =>
      homologacaoPatch<{
        intervalHours: number;
        startTime: string;
        endTime: string;
        timeZone: string;
        allowedDays: number[];
      }>("/internal/homologacao/reminder-settings", {
        intervalHours: Number(intervalDraft),
        startTime: startTimeDraft,
        endTime: endTimeDraft,
        timeZone: timeZoneDraft.trim(),
        allowedDays: allowedDaysDraft,
      }),
    onSuccess: (settings) => {
      queryClient.setQueryData(reminderSettingsKey, settings);
      toast({ title: "Configuração de lembretes salva" });
    },
    onError: (err: Error) =>
      toast({ title: "Erro", description: err.message, variant: "destructive" }),
  });
  const retryReminder = useMutation({
    mutationFn: () =>
      homologacaoPost<{ status: "enviado" | "falhou"; error: string | null }>(
        `/internal/projects/${projectId}/processo/reminder/retry`,
      ),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey });
      toast({
        title: result.status === "enviado" ? "Lembrete enviado" : "Falha no envio",
        description: result.error ?? undefined,
        variant: result.status === "falhou" ? "destructive" : "default",
      });
    },
    onError: (err: Error) =>
      toast({ title: "Não foi possível tentar novamente", description: err.message, variant: "destructive" }),
  });

  function saveField(field: keyof Processo) {
    const value = (merged as any)[field];
    patch.mutate({ [field]: value === "" ? null : value });
  }

  function saveExpectedDate(stage: (typeof KANBAN_MAIN_STAGES)[number], date: string) {
    const dates = { ...(merged.datasPrevistas ?? {}), [stage]: date };
    patch.mutate({ datasPrevistas: dates });
  }

  function moveToStage(stage: KanbanStage) {
    patch.mutate({ kanbanStage: stage });
  }

  function recordInspectionRequest() {
    patch.mutate({ vistoriaSolicitadaAt: new Date().toISOString() });
  }

  async function uploadNf(file: File) {
    if (!uploadPath) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`/api${uploadPath}`, {
        method: "POST",
        credentials: "include",
        body: fd,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err as any).message ?? "Falha no upload");
      }
      const data = await res.json();
      if (!isAdminView) trackEvent("homologacao_art_invoice_uploaded");
      queryClient.setQueryData(queryKey, data);
      toast({ title: "Nota fiscal da ART anexada" });
    } catch (err) {
      toast({
        title: "Erro no upload",
        description: (err as Error).message,
        variant: "destructive",
      });
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  if (isLoading || !processo) {
    return (
      <div className="bg-card border border-white/5 rounded-3xl p-6 flex items-center justify-center">
        <Loader2 className="w-5 h-5 text-primary animate-spin" />
      </div>
    );
  }

  const inputCls =
    "w-full min-h-10 bg-background border border-white/15 rounded-xl px-3 py-2 text-sm text-foreground focus:outline-none focus:border-primary/60 focus:ring-1 focus:ring-primary/30";
  const labelCls = "block text-xs font-medium text-muted-foreground mb-1.5";

  const links = (merged.linksEnel ?? "")
    .split(/\s+/)
    .filter((l) => l.startsWith("http"));
  const missingDetails = merged.missingDetails ?? [];
  const reminder = merged.reminder;
  const formatTimestamp = (value?: string | null) =>
    value ? new Date(value).toLocaleString("pt-BR") : "—";
  const formatTimestampInTimeZone = (value: string, timeZone: string) =>
    new Intl.DateTimeFormat("pt-BR", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone,
    }).format(new Date(value));
  const waitingForReminderWindow = Boolean(
    reminder?.waitingForWindow
    && reminder.nextAt
    && Date.parse(reminder.nextAt) > nowMs
    && missingDetails.length > 0
    && reminder.technicianId != null,
  );
  const retryAtCandidates = [
    reminder?.nextAt ? Date.parse(reminder.nextAt) : Number.NaN,
    reminder?.lastAttemptAt && reminderSettings
      ? Date.parse(reminder.lastAttemptAt) + reminderSettings.intervalHours * 60 * 60 * 1_000
      : Number.NaN,
  ].filter(Number.isFinite);
  const retryAtMs = retryAtCandidates.length ? Math.max(...retryAtCandidates) : null;
  const retryCooldownMs = retryAtMs === null ? 0 : Math.max(0, retryAtMs - nowMs);
  const retryCoolingDown = retryCooldownMs > 0;
  const formatCountdown = (milliseconds: number) => {
    const totalSeconds = Math.ceil(milliseconds / 1_000);
    const days = Math.floor(totalSeconds / 86_400);
    const hours = Math.floor((totalSeconds % 86_400) / 3_600);
    const minutes = Math.floor((totalSeconds % 3_600) / 60);
    const seconds = totalSeconds % 60;
    const time = [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
    return days ? `${days}d ${time}` : time;
  };

  return (
    <div className="bg-card border border-white/5 rounded-3xl p-6">
      <h2 className="text-sm font-medium text-foreground flex items-center gap-2 mb-4">
        <FileCheck2 className="w-4 h-4 text-primary" /> Ficha do Processo — Enel
      </h2>

      {merged.enelStatus && (
        <div className="mb-5 rounded-2xl border border-primary/20 bg-primary/[0.04] p-4" data-testid={`status-enel-email-${projectId}`}>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Última atualização recebida da Enel</p>
          <p className="mt-1 text-sm font-semibold text-foreground">{merged.enelStatus}</p>
          {merged.enelStatusUpdatedAt && (
            <p className="mt-1 text-xs text-muted-foreground">
              Recebida em {formatTimestamp(merged.enelStatusUpdatedAt)}
            </p>
          )}
        </div>
      )}

      {missingDetails.length > 0 ? (
        <div className="mb-5 rounded-2xl border border-amber-400/25 bg-amber-400/5 p-4" data-testid={`status-missing-required-details-${projectId}`}>
          <p className="text-sm font-medium text-amber-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4" /> Próxima ação: preencher {missingDetails[0].label}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Faltam {missingDetails.length} dado(s) obrigatório(s). Links, e-mail, datas e ART são opcionais.
          </p>
          <ul className="mt-3 space-y-1">
            {missingDetails.map((detail) => (
              <li key={detail.field}>
                <a href={`#${detail.anchor}`} className="text-sm text-amber-300 hover:underline" data-testid={`link-missing-field-${detail.field}`}>
                  Preencher {detail.label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="mb-5 rounded-2xl border border-green-500/20 bg-green-500/5 p-4 text-sm text-green-300 flex items-center gap-2" data-testid={`status-required-details-complete-${projectId}`}>
          <CheckCircle2 className="w-4 h-4" /> Dados obrigatórios preenchidos.
        </div>
      )}

      {isAdminView && (
        <div className="mb-5 grid gap-3 md:grid-cols-2 rounded-2xl bg-background/50 p-4" data-testid={`panel-reminder-admin-${projectId}`}>
          <div>
            <p className="text-xs font-medium text-foreground">Lembrete automático ao técnico</p>
            <p className="text-xs text-muted-foreground mt-1">
              Último status: {reminder?.lastStatus === "enviado" ? "Enviado" : reminder?.lastStatus === "falhou" ? "Falhou" : reminder?.lastStatus === "enviando" ? "Em andamento" : reminder?.lastStatus === "agendado" ? "Agendado" : reminder?.lastStatus === "concluido" ? "Encerrado — dados completos" : reminder?.lastStatus === "cancelado" ? "Cancelado — projeto sem pendências elegíveis" : "Nenhuma tentativa"}
              {reminder?.lastSentAt ? ` · enviado em ${formatTimestamp(reminder.lastSentAt)}` : ""}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              Próximo lembrete: {formatTimestamp(reminder?.nextAt)}
            </p>
            {waitingForReminderWindow && reminder?.nextAt && reminderSettings && (
              <p
                className="mt-2 text-xs text-muted-foreground"
                data-testid={`text-reminder-window-wait-${projectId}`}
              >
                O lembrete venceu fora dos dias ou horários permitidos. Próxima janela:{" "}
                {formatTimestampInTimeZone(reminder.nextAt, reminderSettings.timeZone)}{" "}
                ({reminderSettings.timeZone}).
              </p>
            )}
            {reminder?.lastStatus === "falhou" && reminder.canRetry && (
              <>
                <p className="mt-2 text-xs text-destructive" data-testid={`text-reminder-error-${projectId}`}>
                  Motivo da falha: {reminder.lastError || "Não há detalhe registrado para esta tentativa."}
                </p>
                {retryCoolingDown && retryAtMs !== null && (
                  <p className="mt-2 text-xs text-muted-foreground" data-testid={`text-reminder-retry-availability-${projectId}`}>
                    Nova tentativa disponível em {formatTimestamp(new Date(retryAtMs).toISOString())} (em {formatCountdown(retryCooldownMs)}).
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => retryReminder.mutate()}
                  disabled={retryReminder.isPending || retryCoolingDown}
                  className="mt-3 inline-flex items-center gap-2 rounded-xl border border-primary/30 px-3 py-2 text-xs text-primary hover:bg-primary/10 disabled:opacity-50"
                  data-testid={`button-retry-reminder-${projectId}`}
                >
                  <RotateCw className={`h-3.5 w-3.5 ${retryReminder.isPending ? "animate-spin" : ""}`} />
                  {retryReminder.isPending
                    ? "Tentando…"
                    : retryCoolingDown
                      ? `Disponível em ${formatCountdown(retryCooldownMs)}`
                      : "Tentar novamente"}
                </button>
              </>
            )}
          </div>
          <form
            className="grid gap-3 md:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault();
              saveReminderSettings.mutate();
            }}
          >
            <div>
              <label htmlFor={`reminder-interval-${projectId}`} className={labelCls}>Intervalo (horas, de 1 a 168)</label>
              <input
                id={`reminder-interval-${projectId}`}
                type="number"
                min={1}
                max={168}
                step={1}
                required
                value={intervalDraft}
                onChange={(event) => setIntervalDraft(event.target.value)}
                className={inputCls}
                data-testid={`input-reminder-interval-${projectId}`}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor={`reminder-start-${projectId}`} className={labelCls}>Início permitido</label>
                <input
                  id={`reminder-start-${projectId}`}
                  type="time"
                  required
                  value={startTimeDraft}
                  onChange={(event) => setStartTimeDraft(event.target.value)}
                  className={inputCls}
                  data-testid={`input-reminder-start-${projectId}`}
                />
              </div>
              <div>
                <label htmlFor={`reminder-end-${projectId}`} className={labelCls}>Fim permitido</label>
                <input
                  id={`reminder-end-${projectId}`}
                  type="time"
                  required
                  value={endTimeDraft}
                  onChange={(event) => setEndTimeDraft(event.target.value)}
                  className={inputCls}
                  data-testid={`input-reminder-end-${projectId}`}
                />
              </div>
            </div>
            <div>
              <label htmlFor={`reminder-timezone-${projectId}`} className={labelCls}>Fuso horário (IANA)</label>
              <input
                id={`reminder-timezone-${projectId}`}
                type="text"
                required
                value={timeZoneDraft}
                onChange={(event) => setTimeZoneDraft(event.target.value)}
                className={inputCls}
                placeholder="America/Sao_Paulo"
                data-testid={`input-reminder-timezone-${projectId}`}
              />
            </div>
            <fieldset className="min-w-0">
              <legend className={labelCls}>Dias permitidos</legend>
              <div className="flex flex-wrap gap-x-3 gap-y-2">
                {[
                  { day: 0, label: "Dom" },
                  { day: 1, label: "Seg" },
                  { day: 2, label: "Ter" },
                  { day: 3, label: "Qua" },
                  { day: 4, label: "Qui" },
                  { day: 5, label: "Sex" },
                  { day: 6, label: "Sáb" },
                ].map(({ day, label }) => (
                  <label key={day} className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={allowedDaysDraft.includes(day)}
                      onChange={() => setAllowedDaysDraft((days) =>
                        days.includes(day)
                          ? days.filter((value) => value !== day)
                          : [...days, day].sort(),
                      )}
                      className="accent-[hsl(var(--primary))]"
                      data-testid={`checkbox-reminder-day-${day}-${projectId}`}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            <button
              type="submit"
              disabled={
                saveReminderSettings.isPending
                || !intervalDraft
                || Number(intervalDraft) < 1
                || Number(intervalDraft) > 168
                || !allowedDaysDraft.length
                || startTimeDraft >= endTimeDraft
                || !timeZoneDraft.trim()
              }
              className="md:col-span-2 justify-self-start rounded-xl bg-primary px-3 py-2 text-xs text-primary-foreground disabled:opacity-50"
              data-testid={`button-save-reminder-settings-${projectId}`}
            >
              {saveReminderSettings.isPending ? "Salvando…" : "Salvar configuração"}
            </button>
          </form>
        </div>
      )}

      <div className="mb-5 rounded-2xl border border-primary/20 bg-primary/[0.045] p-4 sm:p-5" data-testid={`homologacao-current-phase-${projectId}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-muted-foreground">Fase atual do fluxo de homologação</p>
            <p className="mt-1 text-lg font-semibold leading-tight text-foreground">{KANBAN_LABELS[merged.kanbanStage]}</p>
            {KANBAN_SIDE_STAGES.includes(merged.kanbanStage as (typeof KANBAN_SIDE_STAGES)[number])
              && merged.previousKanbanStage && (
                <p className="mt-2 inline-flex rounded-lg border border-white/10 bg-background/50 px-2.5 py-1.5 text-xs text-muted-foreground">
                  Ao retomar, volta para {KANBAN_LABELS[merged.previousKanbanStage]}.
                </p>
              )}
          </div>
          <div className="w-full md:w-80">
            <label htmlFor={`homologacao-stage-${projectId}`} className={labelCls}>Ação · mover projeto para outra fase</label>
            <select
              id={`homologacao-stage-${projectId}`}
              value={merged.kanbanStage}
              onChange={(event) => moveToStage(event.target.value as KanbanStage)}
              disabled={patch.isPending}
              className={inputCls}
              data-testid={`select-homologacao-stage-${projectId}`}
            >
              {KANBAN_STAGES
                .filter((stage) =>
                  !KANBAN_SIDE_STAGES.includes(merged.kanbanStage as (typeof KANBAN_SIDE_STAGES)[number])
                  || KANBAN_SIDE_STAGES.includes(stage as (typeof KANBAN_SIDE_STAGES)[number])
                  || stage === merged.previousKanbanStage
                )
                .map((stage) => <option key={stage} value={stage}>{KANBAN_LABELS[stage]}</option>)}
            </select>
          </div>
        </div>
        <div className="mt-4">
          <p className="text-xs font-medium text-foreground/80 mb-2">
            Checklist automático <span className="ml-1 text-muted-foreground">· {merged.stageChecklist?.filter((item) => item.done).length ?? 0} de {merged.stageChecklist?.length ?? 0} concluídos</span>
          </p>
          {merged.stageChecklist?.length ? (
            <ul className="grid gap-2 sm:grid-cols-2">
              {merged.stageChecklist.map((item) => (
                <li
                  key={item.id}
                  className={`rounded-xl border px-3 py-2.5 text-sm leading-snug ${item.done
                    ? "border-emerald-500/20 bg-emerald-500/5 text-emerald-300"
                    : "border-white/10 bg-background/50 text-foreground/75"}`}
                  data-testid={`homologacao-criterion-${item.id}-${projectId}`}
                >
                  <span aria-hidden="true" className="mr-1">{item.done ? "✓" : "○"}</span>{item.label}
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl border border-white/10 bg-background/40 px-3 py-3 text-sm text-muted-foreground">Sem itens automáticos nesta fase lateral.</p>
          )}
        </div>
      </div>

      <div className="mb-5 rounded-2xl border border-white/5 bg-background/40 p-4 sm:p-5">
        <p className="text-sm font-semibold text-foreground mb-1">Prazos previstos por fase</p>
        <p className="text-xs text-muted-foreground mb-4">Datas estimadas para acompanhamento do fluxo.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {KANBAN_MAIN_STAGES.map((stage) => (
            <div key={stage}>
              <label htmlFor={`homologacao-date-${stage}-${projectId}`} className={labelCls}>{KANBAN_LABELS[stage]}</label>
              <input
                id={`homologacao-date-${stage}-${projectId}`}
                type="date"
                value={merged.datasPrevistas?.[stage] ?? ""}
                onChange={(event) => setDraft((current) => ({
                  ...current,
                  datasPrevistas: { ...(merged.datasPrevistas ?? {}), [stage]: event.target.value },
                }))}
                onBlur={() => {
                  const value = draft?.datasPrevistas?.[stage];
                  if (value !== undefined) saveExpectedDate(stage, value);
                }}
                className={inputCls}
                data-testid={`input-homologacao-date-${stage}-${projectId}`}
              />
            </div>
          ))}
        </div>
      </div>

        <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor={`processo-dataEnvio-${projectId}`} className={labelCls}>Data de envio à concessionária</label>
          <input
            id={`processo-dataEnvio-${projectId}`}
            type="date"
            className={inputCls}
            value={merged.dataEnvio ?? ""}
            onChange={(event) => setDraft((current) => ({ ...current, dataEnvio: event.target.value || null }))}
            onBlur={() => draft?.dataEnvio !== undefined && saveField("dataEnvio")}
            data-testid={`input-homologacao-data-envio-${projectId}`}
          />
        </div>
        <div>
          <label htmlFor={`processo-dataAprovacao-${projectId}`} className={labelCls}>Data da aprovação</label>
          <input
            id={`processo-dataAprovacao-${projectId}`}
            type="date"
            className={inputCls}
            value={merged.dataAprovacao ?? ""}
            onChange={(event) => setDraft((current) => ({ ...current, dataAprovacao: event.target.value || null }))}
            onBlur={() => draft?.dataAprovacao !== undefined && saveField("dataAprovacao")}
            data-testid={`input-homologacao-data-aprovacao-${projectId}`}
          />
        </div>
        <div>
          <label htmlFor={`processo-dataVistoria-${projectId}`} className={labelCls}>Data da vistoria</label>
          <input
            id={`processo-dataVistoria-${projectId}`}
            type="date"
            className={inputCls}
            value={merged.dataVistoria ?? ""}
            onChange={(event) => setDraft((current) => ({ ...current, dataVistoria: event.target.value || null }))}
            onBlur={() => draft?.dataVistoria !== undefined && saveField("dataVistoria")}
            data-testid={`input-homologacao-data-vistoria-${projectId}`}
          />
        </div>
        <div>
          <label htmlFor={`processo-dataAtivacao-${projectId}`} className={labelCls}>Data da ativação</label>
          <input
            id={`processo-dataAtivacao-${projectId}`}
            type="date"
            className={inputCls}
            value={merged.dataAtivacao ?? ""}
            onChange={(event) => setDraft((current) => ({ ...current, dataAtivacao: event.target.value || null }))}
            onBlur={() => draft?.dataAtivacao !== undefined && saveField("dataAtivacao")}
            data-testid={`input-homologacao-data-ativacao-${projectId}`}
          />
        </div>
        <div className="flex flex-wrap items-end gap-2 md:col-span-2">
          <button
            type="button"
            onClick={recordInspectionRequest}
            disabled={patch.isPending || Boolean(merged.vistoriaSolicitadaAt)}
            className="min-h-10 rounded-xl border border-white/15 px-3 py-2 text-xs font-medium text-foreground hover:bg-white/5 disabled:opacity-50"
            data-testid={`button-homologacao-inspection-request-${projectId}`}
          >
            {merged.vistoriaSolicitadaAt
              ? `Vistoria solicitada em ${new Date(merged.vistoriaSolicitadaAt).toLocaleDateString("pt-BR")}`
              : "Registrar solicitação de vistoria"}
          </button>
          {isAdminView && merged.kanbanStage === "aprovacao" && (
            <button
              type="button"
              onClick={() => patch.mutate({ montagemConcluidaAt: new Date().toISOString() })}
              disabled={patch.isPending || Boolean(merged.montagemConcluidaAt)}
              className="min-h-10 rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50"
              data-testid={`button-homologacao-assembly-complete-${projectId}`}
            >
              {merged.montagemConcluidaAt ? "Montagem concluída" : "Confirmar montagem concluída"}
            </button>
          )}
          {isAdminView && merged.kanbanStage === "pagamento" && (
            <button
              type="button"
              onClick={() => patch.mutate({ pagamentoLiberadoAt: new Date().toISOString() })}
              disabled={patch.isPending || Boolean(merged.pagamentoLiberadoAt)}
              className="min-h-10 rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50"
              data-testid={`button-homologacao-payment-release-${projectId}`}
            >
              {merged.pagamentoLiberadoAt ? "Pagamento liberado" : "Liberar pagamento"}
            </button>
          )}
        </div>
      </div>

      {merged.stageHistory?.length > 0 && (
        <div className="mt-5 rounded-2xl border border-white/5 bg-background/40 p-4 sm:p-5">
          <p className="text-sm font-semibold text-foreground mb-3">Histórico de movimentações</p>
          <ol className="space-y-2">
            {[...merged.stageHistory].reverse().slice(0, 8).map((entry) => (
              <li key={entry.id} className="grid gap-1 rounded-xl border border-white/5 bg-card/60 px-3 py-2.5 text-xs sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center" data-testid={`homologacao-history-${entry.id}`}>
                <span className="min-w-0 text-foreground">
                  {entry.fromStage ? `${KANBAN_LABELS[entry.fromStage as KanbanStage] ?? entry.fromStage} → ` : "Entrada → "}
                  <span className="font-semibold">{KANBAN_LABELS[entry.toStage as KanbanStage] ?? entry.toStage}</span>
                </span>
                <span className="text-muted-foreground">
                  {entry.actorLabel} · {new Date(entry.createdAt).toLocaleString("pt-BR")}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
      <div className="mt-4 grid md:grid-cols-2 gap-4">
        <div>
          <label htmlFor="processo-ucNumero" className={labelCls}>Nº do cliente (UC) · obrigatório</label>
          <input
            id="processo-ucNumero"
            className={inputCls}
            value={merged.ucNumero ?? ""}
            onChange={(e) => setDraft((d) => ({ ...d, ucNumero: e.target.value }))}
            onBlur={() => draft?.ucNumero !== undefined && saveField("ucNumero")}
            placeholder="Unidade consumidora"
            data-testid={`input-uc-numero-${projectId}`}
          />
        </div>
        <div>
          <label htmlFor="processo-numeroSolicitacao" className={labelCls}>Nº de solicitação · obrigatório</label>
          <input
            id="processo-numeroSolicitacao"
            className={inputCls}
            value={merged.numeroSolicitacao ?? ""}
            onChange={(e) => setDraft((d) => ({ ...d, numeroSolicitacao: e.target.value }))}
            onBlur={() => draft?.numeroSolicitacao !== undefined && saveField("numeroSolicitacao")}
            placeholder="Protocolo na Enel"
            data-testid={`input-numero-solicitacao-${projectId}`}
          />
        </div>
        <div>
          <label className={labelCls}>E-mail de acompanhamento</label>
          <input
            className={inputCls}
            type="email"
            value={merged.emailAcompanhamento ?? ""}
            onChange={(e) => setDraft((d) => ({ ...d, emailAcompanhamento: e.target.value }))}
            onBlur={() => draft?.emailAcompanhamento !== undefined && saveField("emailAcompanhamento")}
            placeholder="E-mail cadastrado na Enel"
          />
        </div>
        <div className="md:col-span-2">
          <label className={labelCls}>Links de acompanhamento (Enel) — um por linha</label>
          <textarea
            className={`${inputCls} resize-none`}
            rows={2}
            value={merged.linksEnel ?? ""}
            onChange={(e) => setDraft((d) => ({ ...d, linksEnel: e.target.value }))}
            onBlur={() => draft?.linksEnel !== undefined && saveField("linksEnel")}
            placeholder="https://..."
          />
          {links.length > 0 && (
            <div className="flex flex-wrap gap-2 mt-2">
              {links.map((l, i) => (
                <a
                  key={i}
                  href={l}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-primary flex items-center gap-1 hover:underline"
                >
                  <ExternalLink className="w-3 h-3" /> Link {i + 1}
                </a>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ART */}
      <div className="mt-5 flex flex-col md:flex-row md:items-center gap-3 bg-background/50 rounded-2xl px-4 py-3">
        <label className="flex items-center gap-2 text-sm text-foreground cursor-pointer">
          <input
            type="checkbox"
            checked={merged.artPaga}
            onChange={(e) => patch.mutate({ artPaga: e.target.checked })}
            className="accent-[hsl(var(--primary))] w-4 h-4"
          />
          ART paga
        </label>
        <div className="flex items-center gap-3 md:ml-auto">
          {merged.artNfUrl && (
            <a
              href={merged.artNfUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-primary hover:underline flex items-center gap-1"
            >
              <ExternalLink className="w-3 h-3" /> Ver NF da ART
            </a>
          )}
          {uploadPath && (
            <>
              <input
                ref={fileInput}
                type="file"
                accept=".pdf,.jpg,.jpeg,.png"
                className="hidden"
                onChange={(e) => e.target.files?.[0] && uploadNf(e.target.files[0])}
              />
              <button
                onClick={() => fileInput.current?.click()}
                disabled={uploading}
                className="text-xs bg-primary/10 text-primary rounded-lg px-3 py-1.5 flex items-center gap-1 hover:bg-primary/20 disabled:opacity-50"
              >
                {uploading ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Upload className="w-3 h-3" />
                )}
                {merged.artNfUrl ? "Substituir NF" : "Anexar NF da ART"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
