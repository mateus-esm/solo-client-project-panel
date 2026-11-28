import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Loader2,
  Mail,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Unplug,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { api, type InternalProject } from "@/lib/internal-api";
import { Button } from "@/components/ui/button";

const BASE = "/internal/homologacao/gmail";
const ENEL_STATUS_OPTIONS = [
  "Em análise pela Enel",
  "Pendência solicitada pela Enel",
  "Aprovada pela Enel",
  "Solicitação concluída pela Enel",
  "Solicitação negada pela Enel",
] as const;

interface GmailMonitorStatus {
  connected: boolean;
  connectedEmail: string | null;
  senderAddress: string;
  syncEnabled: boolean;
  lastSyncAt: string | null;
  lastSyncStatus: string;
  lastSyncError: string | null;
  oauthConfigured: boolean;
  callbackUri: string;
}

interface EnelEmailEvent {
  id: number;
  gmailMessageId: string;
  sender: string;
  subject: string | null;
  receivedAt: string | null;
  requestNumber: string | null;
  projectId: number | null;
  projectName: string | null;
  detectedStatus: string | null;
  previousStatus: string | null;
  outcome: string;
  reviewReason: string | null;
  notificationStatus: string;
  notifiedAt: string | null;
  createdAt: string;
}

function dateLabel(value: string | null) {
  if (!value) return "—";
  return new Date(value).toLocaleString("pt-BR");
}

function syncLabel(status: string) {
  if (status === "ok") return "Sincronização concluída";
  if (status === "syncing") return "Sincronização em andamento";
  if (status === "failed") return "Falha na última sincronização";
  if (status === "connected") return "Conta conectada";
  return "Aguardando conexão";
}

function notificationLabel(status: string) {
  if (status === "sent") return "Aviso enviado ao grupo";
  if (status === "failed") return "Falha no WhatsApp";
  if (status === "no_group") return "Projeto sem grupo de homologação";
  if (status === "sending") return "Enviando aviso";
  return "Sem aviso enviado";
}

function ReviewEvent({
  event,
  projects,
  onResolve,
  isPending,
}: {
  event: EnelEmailEvent;
  projects: InternalProject[];
  onResolve: (input: { eventId: number; projectId: number; requestNumber: string; status: string }) => void;
  isPending: boolean;
}) {
  const [projectId, setProjectId] = useState(event.projectId ? String(event.projectId) : "");
  const [requestNumber, setRequestNumber] = useState(event.requestNumber ?? "");
  const [status, setStatus] = useState<string>(event.detectedStatus ?? ENEL_STATUS_OPTIONS[0]);

  return (
    <div className="rounded-xl border border-amber-400/20 bg-amber-400/[0.04] p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">{event.subject || "E-mail de atualização da Enel"}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {dateLabel(event.receivedAt)} · {event.sender}
          </p>
          <a
            className="mt-1 inline-flex text-xs text-primary hover:underline"
            href={`https://mail.google.com/mail/u/0/#all/${encodeURIComponent(event.gmailMessageId)}`}
            target="_blank"
            rel="noreferrer"
          >
            Abrir mensagem no Gmail
          </a>
          {event.reviewReason && <p className="mt-2 text-xs text-amber-200">{event.reviewReason}</p>}
        </div>
        <span className="rounded-full border border-amber-400/30 px-2.5 py-1 text-xs text-amber-200">
          Revisão necessária
        </span>
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <label className="text-xs text-muted-foreground">
          Projeto
          <select
            className="mt-1 w-full rounded-lg border border-white/10 bg-background px-3 py-2 text-sm text-foreground"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
          >
            <option value="">Selecione o projeto</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>{project.clientName} · #{project.id}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-muted-foreground">
          Nº da solicitação na ficha
          <input
            className="mt-1 w-full rounded-lg border border-white/10 bg-background px-3 py-2 text-sm text-foreground"
            inputMode="numeric"
            value={requestNumber}
            onChange={(e) => setRequestNumber(e.target.value)}
          />
        </label>
        <label className="text-xs text-muted-foreground">
          Status confirmado
          <select
            className="mt-1 w-full rounded-lg border border-white/10 bg-background px-3 py-2 text-sm text-foreground"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            {ENEL_STATUS_OPTIONS.map((option) => <option key={option}>{option}</option>)}
          </select>
        </label>
        <div className="flex items-end">
          <Button
            type="button"
            className="w-full"
            disabled={isPending || !projectId || requestNumber.trim().length < 6}
            onClick={() => onResolve({
              eventId: event.id,
              projectId: Number(projectId),
              requestNumber: requestNumber.trim(),
              status,
            })}
          >
            {isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
            Confirmar e atualizar
          </Button>
        </div>
      </div>
    </div>
  );
}

export function EnelGmailMonitor({ projects }: { projects: InternalProject[] }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [senderDraft, setSenderDraft] = useState("");
  const [oauthNotice, setOauthNotice] = useState("");
  const statusQuery = useQuery<GmailMonitorStatus>({
    queryKey: ["homologacao-gmail-status"],
    queryFn: () => api.get(`${BASE}/status`),
    refetchInterval: 30_000,
  });
  const eventsQuery = useQuery<EnelEmailEvent[]>({
    queryKey: ["homologacao-gmail-events"],
    queryFn: () => api.get(`${BASE}/events`),
    refetchInterval: 30_000,
  });
  const status = statusQuery.data;

  useEffect(() => {
    if (status) setSenderDraft(status.senderAddress);
  }, [status?.senderAddress]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const value = params.get("gmail");
    if (!value) return;
    const messages: Record<string, string> = {
      connected: "Conta Gmail conectada. A sincronização automática está ativa.",
      denied: "A autorização do Gmail foi cancelada.",
      invalid: "O retorno do Google estava incompleto. Inicie a conexão novamente.",
      failed: "Não foi possível concluir a conexão Gmail. Confira o OAuth e tente novamente.",
    };
    setOauthNotice(messages[value] ?? "");
    params.delete("gmail");
    const query = params.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
    void queryClient.invalidateQueries({ queryKey: ["homologacao-gmail-status"] });
  }, [queryClient]);

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["homologacao-gmail-status"] });
    void queryClient.invalidateQueries({ queryKey: ["homologacao-gmail-events"] });
  };
  const syncMutation = useMutation({
    mutationFn: () => api.post<{ scanned?: number; updated?: number; needsReview?: number; message?: string }>(`${BASE}/sync`, {}),
    onSuccess: (result) => {
      toast({ title: "Sincronização concluída", description: `${result.scanned ?? 0} e-mail(s) conferidos · ${result.updated ?? 0} status atualizado(s).` });
      refreshAll();
    },
    onError: (error: Error) => toast({ title: "Falha ao sincronizar", description: error.message, variant: "destructive" }),
  });
  const saveSettingsMutation = useMutation({
    mutationFn: (input: { senderAddress: string; syncEnabled: boolean }) => api.patch(`${BASE}/settings`, input),
    onSuccess: () => {
      toast({ title: "Configuração salva" });
      refreshAll();
    },
    onError: (error: Error) => toast({ title: "Não foi possível salvar", description: error.message, variant: "destructive" }),
  });
  const disconnectMutation = useMutation({
    mutationFn: () => api.post(`${BASE}/disconnect`, {}),
    onSuccess: () => {
      toast({ title: "Conta Gmail desconectada" });
      refreshAll();
    },
    onError: (error: Error) => toast({ title: "Falha ao desconectar", description: error.message, variant: "destructive" }),
  });
  const resolveMutation = useMutation({
    mutationFn: (input: { eventId: number; projectId: number; requestNumber: string; status: string }) => {
      const { eventId, ...body } = input;
      return api.post(`${BASE}/events/${eventId}/resolve`, body);
    },
    onSuccess: () => {
      toast({ title: "Status confirmado", description: "O processo foi atualizado e o grupo de homologação foi notificado." });
      refreshAll();
    },
    onError: (error: Error) => toast({ title: "Não foi possível confirmar", description: error.message, variant: "destructive" }),
  });
  const retryMutation = useMutation({
    mutationFn: (eventId: number) => api.post(`${BASE}/events/${eventId}/retry-notification`, {}),
    onSuccess: () => {
      toast({ title: "Aviso reenviado ao grupo" });
      refreshAll();
    },
    onError: (error: Error) => toast({ title: "Falha ao reenviar", description: error.message, variant: "destructive" }),
  });

  const currentOriginMatchesCallback = useMemo(() => {
    if (!status?.callbackUri) return false;
    try {
      return new URL(status.callbackUri).origin === window.location.origin;
    } catch {
      return false;
    }
  }, [status?.callbackUri]);
  const reviewEvents = (eventsQuery.data ?? []).filter((event) => event.outcome === "needs_review");
  const failedNotifications = (eventsQuery.data ?? []).filter(
    (event) => event.outcome === "updated" && ["failed", "no_group"].includes(event.notificationStatus),
  );

  return (
    <section className="mb-5 rounded-2xl border border-white/10 bg-card p-4 sm:p-5" aria-labelledby="enel-gmail-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex gap-3">
          <div className="mt-0.5 rounded-xl bg-primary/10 p-2.5 text-primary"><Mail className="h-5 w-5" /></div>
          <div>
            <h2 id="enel-gmail-title" className="font-semibold text-foreground">Atualizações automáticas da Enel</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Lê apenas o remetente autorizado, relaciona o número da solicitação e atualiza o processo.
            </p>
          </div>
        </div>
        {status?.connected && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-green-500/30 bg-green-500/10 px-3 py-1 text-xs text-green-300">
            <CheckCircle2 className="h-3.5 w-3.5" /> Conectado
          </span>
        )}
      </div>

      {oauthNotice && (
        <div className="mt-4 rounded-xl border border-primary/20 bg-primary/5 px-3 py-2 text-sm text-foreground">{oauthNotice}</div>
      )}

      {statusQuery.isLoading ? (
        <div className="mt-5 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando conexão…</div>
      ) : statusQuery.error ? (
        <div role="alert" className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-destructive/25 p-3 text-sm">
          <span>Não foi possível carregar a configuração Gmail.</span>
          <Button size="sm" variant="outline" onClick={() => statusQuery.refetch()}>Tentar novamente</Button>
        </div>
      ) : status && (
        <>
          <div className="mt-4 grid gap-3 lg:grid-cols-[1fr_auto]">
            <div className="rounded-xl bg-background/60 p-3">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <span className="font-medium text-foreground">{status.connectedEmail || "Nenhuma conta conectada"}</span>
                <span className="text-muted-foreground">· {syncLabel(status.lastSyncStatus)}</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Última verificação: {dateLabel(status.lastSyncAt)} · Remetente: {status.senderAddress}
              </p>
              {status.lastSyncError && <p className="mt-2 text-xs text-destructive">{status.lastSyncError}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              {status.connected ? (
                <>
                  <Button size="sm" onClick={() => syncMutation.mutate()} disabled={syncMutation.isPending}>
                    {syncMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                    Sincronizar agora
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => saveSettingsMutation.mutate({ senderAddress: senderDraft, syncEnabled: !status.syncEnabled })}
                    disabled={saveSettingsMutation.isPending}
                  >
                    {status.syncEnabled ? <Pause className="mr-2 h-4 w-4" /> : <Play className="mr-2 h-4 w-4" />}
                    {status.syncEnabled ? "Pausar" : "Retomar"}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => disconnectMutation.mutate()} disabled={disconnectMutation.isPending}>
                    <Unplug className="mr-2 h-4 w-4" /> Desconectar
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  onClick={() => { window.location.assign(`${BASE}/connect`); }}
                  disabled={!status.oauthConfigured || !currentOriginMatchesCallback}
                >
                  <Mail className="mr-2 h-4 w-4" /> Conectar conta Gmail
                </Button>
              )}
            </div>
          </div>

          {!status.oauthConfigured && (
            <div className="mt-3 flex gap-2 rounded-xl border border-amber-400/20 bg-amber-400/[0.04] p-3 text-xs text-amber-100">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Configure GMAIL_OAUTH_CLIENT_ID e GMAIL_OAUTH_CLIENT_SECRET nos Secrets do Replit. No Google Cloud, habilite a Gmail API, crie um cliente OAuth Web e cadastre o endereço de retorno abaixo.
              </span>
            </div>
          )}
          {status.oauthConfigured && !currentOriginMatchesCallback && !status.connected && (
            <div className="mt-3 rounded-xl border border-amber-400/20 bg-amber-400/[0.04] p-3 text-xs text-amber-100">
              Para manter a conexão na mesma base de dados, abra esta página no endereço configurado do portal e autorize por lá.
            </div>
          )}

          <div className="mt-4 grid gap-3 rounded-xl border border-white/5 p-3 md:grid-cols-[1fr_auto] md:items-end">
            <label className="text-xs text-muted-foreground">
              E-mail oficial monitorado
              <input
                type="email"
                value={senderDraft}
                onChange={(event) => setSenderDraft(event.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-background px-3 py-2 text-sm text-foreground"
                disabled={!status.connected}
              />
            </label>
            <Button
              size="sm"
              variant="outline"
              disabled={!status.connected || saveSettingsMutation.isPending || senderDraft === status.senderAddress}
              onClick={() => saveSettingsMutation.mutate({ senderAddress: senderDraft, syncEnabled: status.syncEnabled })}
            >
              Salvar remetente
            </Button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <ShieldCheck className="h-4 w-4 text-primary" />
            <span>Acesso somente de leitura. Senhas e conteúdo integral dos e-mails não são guardados nem enviados ao WhatsApp.</span>
            <button
              type="button"
              className="inline-flex items-center gap-1 text-primary hover:underline"
              onClick={() => {
                void navigator.clipboard.writeText(status.callbackUri);
                toast({ title: "Endereço de retorno copiado" });
              }}
            >
              <Copy className="h-3.5 w-3.5" /> Copiar retorno OAuth
            </button>
          </div>
        </>
      )}

      <div className="mt-5 border-t border-white/5 pt-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-medium text-foreground">E-mails recentes</h3>
            <p className="text-xs text-muted-foreground">Atualização automática a cada cinco minutos; itens incertos ficam para revisão.</p>
          </div>
          <Button size="sm" variant="ghost" onClick={refreshAll} aria-label="Atualizar histórico">
            <RotateCw className="h-4 w-4" />
          </Button>
        </div>

        {eventsQuery.isLoading ? (
          <p className="text-sm text-muted-foreground">Carregando histórico…</p>
        ) : eventsQuery.error ? (
          <p role="alert" className="text-sm text-destructive">Não foi possível carregar o histórico.</p>
        ) : (eventsQuery.data ?? []).length === 0 ? (
          <p className="rounded-xl border border-dashed border-white/10 p-4 text-sm text-muted-foreground">Nenhum e-mail novo encontrado.</p>
        ) : (
          <div className="space-y-3">
            {reviewEvents.map((event) => (
              <ReviewEvent
                key={event.id}
                event={event}
                projects={projects}
                onResolve={(input) => resolveMutation.mutate(input)}
                isPending={resolveMutation.isPending}
              />
            ))}
            {failedNotifications.map((event) => (
              <div key={event.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/20 p-3">
                <div>
                  <p className="text-sm text-foreground">{event.projectName || "Projeto"} · {event.requestNumber || "sem número"}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{event.detectedStatus} · {notificationLabel(event.notificationStatus)} · {dateLabel(event.receivedAt)}</p>
                </div>
                <Button size="sm" variant="outline" onClick={() => retryMutation.mutate(event.id)} disabled={retryMutation.isPending}>
                  <RotateCw className="mr-2 h-4 w-4" /> Tentar avisar de novo
                </Button>
              </div>
            ))}
            {(eventsQuery.data ?? []).filter((event) => event.outcome !== "needs_review" && !failedNotifications.some((failed) => failed.id === event.id)).map((event) => (
              <div key={event.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/5 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm text-foreground">
                    {event.projectName || "E-mail da Enel"}{event.requestNumber ? ` · ${event.requestNumber}` : ""}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {event.detectedStatus || event.reviewReason || "Sem status detectado"} · {dateLabel(event.receivedAt)}
                  </p>
                </div>
                <span className={`inline-flex items-center gap-1.5 text-xs ${event.outcome === "updated" ? "text-green-300" : "text-muted-foreground"}`}>
                  {event.outcome === "updated" ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertCircle className="h-3.5 w-3.5" />}
                  {event.outcome === "updated" ? notificationLabel(event.notificationStatus) : event.outcome === "unchanged" ? "Sem mudança de status" : event.outcome === "ignored_sender" ? "Remetente não autorizado" : "Processado"}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
