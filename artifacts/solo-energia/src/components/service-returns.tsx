import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, CheckCircle2, Paperclip, Plus, RotateCcw, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { api, type InstallerAccount, type ReturnStatus, type ServiceReturnItem } from "@/lib/internal-api";

const NONE = "__none__";
const REASONS = ["Defeito no equipamento", "Pendência de instalação", "Ajuste solicitado pelo cliente", "Falha de comunicação / monitoramento", "Acabamento ou organização"];

const STATUS: Record<ReturnStatus, { label: string; cls: string }> = {
  aberto: { label: "Aberto", cls: "bg-amber-500/15 text-amber-600" },
  agendado: { label: "Agendado", cls: "bg-primary/15 text-primary" },
  concluido: { label: "Concluído", cls: "bg-emerald-500/15 text-emerald-600" },
  cancelado: { label: "Cancelado", cls: "bg-muted text-muted-foreground" },
};

const fmt = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
const toLocalInput = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

async function uploadPhoto(returnId: number, file: File) {
  const body = new FormData();
  body.append("file", file);
  const res = await fetch(`/api/internal/returns/${returnId}/photos`, { method: "POST", credentials: "include", body });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message ?? "Falha ao enviar foto");
}

function useTeams() {
  return useQuery<InstallerAccount[]>({
    queryKey: ["internal-installers"],
    queryFn: () => api.get<InstallerAccount[]>("/internal/installers"),
  });
}

function ReturnRow({ item, teams }: { item: ServiceReturnItem; teams: InstallerAccount[] }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState("");
  const [closing, setClosing] = useState<"close" | "cancel" | null>(null);
  const open = item.status === "aberto" || item.status === "agendado";
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["internal-returns"] });
    qc.invalidateQueries({ queryKey: ["internal-team-scorecard"] });
  };
  const onError = (e: Error) => toast({ title: "Erro", description: e.message, variant: "destructive" });

  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.patch(`/internal/returns/${item.id}`, body),
    onSuccess: refresh,
    onError,
  });
  const finish = useMutation({
    mutationFn: (kind: "close" | "cancel") => api.post(`/internal/returns/${item.id}/${kind}`, { resolutionNote: note }),
    onSuccess: () => { setClosing(null); setNote(""); refresh(); },
    onError,
  });
  const photo = useMutation({
    mutationFn: (file: File) => uploadPhoto(item.id, file),
    onSuccess: refresh,
    onError,
  });

  return (
    <div className="rounded-xl bg-background/50 p-3 space-y-2" data-testid={`return-${item.id}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-foreground font-medium">{item.reason}</p>
          <p className="text-xs text-muted-foreground">
            {item.serviceName ?? `Serviço #${item.serviceId}`} · aberto por {item.openedBy} em {fmt(item.createdAt)}
          </p>
          <p className="text-xs text-muted-foreground">
            Equipe: {item.teamName ?? "não atribuída"}
            {item.scheduledAt ? ` · agendado para ${fmt(item.scheduledAt)}` : ""}
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${STATUS[item.status].cls}`}>{STATUS[item.status].label}</span>
      </div>
      {item.description && <p className="text-sm whitespace-pre-wrap">{item.description}</p>}
      {item.photos.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {item.photos.map((p) => (
            <a key={p.id} href={p.url} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline inline-flex items-center gap-1">
              <Paperclip className="h-3 w-3" /> {p.name ?? "Foto"}
            </a>
          ))}
        </div>
      )}
      {item.resolutionNote && (
        <p className="text-xs rounded-lg bg-muted/40 p-2">
          <span className="font-medium">{item.status === "cancelado" ? "Motivo do cancelamento" : "Resolução"}</span>
          {item.closedBy ? ` (${item.closedBy}${item.closedAt ? `, ${fmt(item.closedAt)}` : ""})` : ""}: {item.resolutionNote}
        </p>
      )}
      {open && (
        <div className="space-y-2 border-t border-white/5 pt-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <Label className="text-xs">Equipe responsável</Label>
              <Select
                value={item.accountId != null ? String(item.accountId) : NONE}
                onValueChange={(v) => patch.mutate({ accountId: v === NONE ? null : Number(v) })}
              >
                <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Não atribuída</SelectItem>
                  {teams.map((t) => <SelectItem key={t.id} value={String(t.id)}>{t.teamName}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs flex items-center gap-1"><CalendarClock className="h-3 w-3" /> Agendamento</Label>
              <Input
                type="datetime-local"
                className="h-8"
                defaultValue={toLocalInput(item.scheduledAt)}
                onBlur={(e) => {
                  if (e.target.value !== toLocalInput(item.scheduledAt)) {
                    patch.mutate({ scheduledAt: e.target.value ? new Date(e.target.value).toISOString() : null });
                  }
                }}
              />
            </div>
          </div>
          {closing ? (
            <div className="space-y-2">
              <Textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={closing === "close" ? "Como o retorno foi resolvido?" : "Motivo do cancelamento"}
                rows={2}
              />
              <div className="flex gap-2">
                <Button size="sm" disabled={note.trim().length < 3 || finish.isPending} onClick={() => finish.mutate(closing)}>
                  Confirmar
                </Button>
                <Button size="sm" variant="ghost" onClick={() => { setClosing(null); setNote(""); }}>Voltar</Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <input ref={fileRef} type="file" accept="image/*" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) photo.mutate(f); e.target.value = ""; }} />
              <Button size="sm" variant="secondary" disabled={photo.isPending} onClick={() => fileRef.current?.click()}>
                <Paperclip className="h-3.5 w-3.5 mr-1" /> Foto
              </Button>
              <Button size="sm" onClick={() => setClosing("close")}><CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Concluir</Button>
              <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setClosing("cancel")}>
                <XCircle className="h-3.5 w-3.5 mr-1" /> Cancelar
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function OpenReturnForm({ serviceId, teams, onDone }: { serviceId: number; teams: InstallerAccount[]; onDone: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [reason, setReason] = useState("");
  const [description, setDescription] = useState("");
  const [accountId, setAccountId] = useState(NONE);
  const [scheduledAt, setScheduledAt] = useState("");
  const [files, setFiles] = useState<File[]>([]);

  const create = useMutation({
    mutationFn: async () => {
      const created = await api.post<ServiceReturnItem>(`/internal/services/${serviceId}/returns`, {
        reason,
        description: description || null,
        accountId: accountId === NONE ? null : Number(accountId),
        scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : null,
      });
      const failed: string[] = [];
      for (const f of files) {
        try { await uploadPhoto(created.id, f); } catch { failed.push(f.name); }
      }
      return failed;
    },
    onSuccess: (failed) => {
      qc.invalidateQueries({ queryKey: ["internal-returns"] });
      qc.invalidateQueries({ queryKey: ["internal-team-scorecard"] });
      toast(failed.length
        ? { title: "Retorno aberto", description: `Não foi possível enviar: ${failed.join(", ")}. Anexe novamente no retorno.`, variant: "destructive" }
        : { title: "Retorno aberto" });
      onDone();
    },
    onError: (e: Error) => toast({ title: "Erro ao abrir retorno", description: e.message, variant: "destructive" }),
  });

  return (
    <div className="rounded-xl border border-primary/20 p-3 space-y-2">
      <Label className="text-xs">Motivo</Label>
      <Input list="return-reasons" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: Defeito no equipamento" className="h-8" />
      <datalist id="return-reasons">{REASONS.map((r) => <option key={r} value={r} />)}</datalist>
      <Label className="text-xs">Descrição</Label>
      <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <Label className="text-xs">Equipe responsável</Label>
          <Select value={accountId} onValueChange={setAccountId}>
            <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Equipe que executou o serviço</SelectItem>
              {teams.map((t) => <SelectItem key={t.id} value={String(t.id)}>{t.teamName}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label className="text-xs">Agendamento (opcional)</Label>
          <Input type="datetime-local" className="h-8" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />
        </div>
      </div>
      <div>
        <Label className="text-xs">Fotos (opcional)</Label>
        <Input type="file" accept="image/*" multiple className="h-9" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
      </div>
      <div className="flex gap-2">
        <Button size="sm" disabled={reason.trim().length < 3 || create.isPending} onClick={() => create.mutate()}>Abrir retorno</Button>
        <Button size="sm" variant="ghost" onClick={onDone}>Cancelar</Button>
      </div>
    </div>
  );
}

/** Histórico de retornos por serviço, projeto ou equipe. Com `serviceId`, permite abrir novos retornos. */
export function ReturnsPanel({
  serviceId,
  projectId,
  accountId,
  title = "Retornos",
  canOpen = false,
}: {
  serviceId?: number;
  projectId?: number;
  accountId?: number;
  title?: string;
  canOpen?: boolean;
}) {
  const [opening, setOpening] = useState(false);
  const { data: teams = [] } = useTeams();
  const qs = new URLSearchParams();
  if (serviceId !== undefined) qs.set("serviceId", String(serviceId));
  if (projectId !== undefined) qs.set("projectId", String(projectId));
  if (accountId !== undefined) qs.set("accountId", String(accountId));
  const { data, isLoading } = useQuery<ServiceReturnItem[]>({
    queryKey: ["internal-returns", { serviceId, projectId, accountId }],
    queryFn: () => api.get<ServiceReturnItem[]>(`/internal/returns?${qs}`),
  });

  return (
    <div className="bg-background/50 rounded-xl p-4 space-y-2" data-testid="returns-panel">
      <div className="flex items-center justify-between">
        <Label className="text-xs flex items-center gap-1.5"><RotateCcw className="h-3.5 w-3.5" /> {title}</Label>
        {canOpen && serviceId !== undefined && !opening && (
          <Button size="sm" variant="secondary" className="h-7" onClick={() => setOpening(true)}>
            <Plus className="h-3.5 w-3.5 mr-1" /> Abrir retorno
          </Button>
        )}
      </div>
      {opening && serviceId !== undefined && <OpenReturnForm serviceId={serviceId} teams={teams} onDone={() => setOpening(false)} />}
      {isLoading ? (
        <div className="h-10 rounded-lg bg-background/50 animate-pulse" />
      ) : !data || data.length === 0 ? (
        <p className="text-xs text-muted-foreground">Nenhum retorno registrado.</p>
      ) : (
        <div className="space-y-2">{data.map((r) => <ReturnRow key={r.id} item={r} teams={teams} />)}</div>
      )}
    </div>
  );
}
