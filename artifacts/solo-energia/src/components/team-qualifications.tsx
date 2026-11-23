import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ShieldCheck, Star, Trash2, Plus, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import {
  api,
  type InstallerAccount,
  type QualificationStatus,
  type QualificationSummary,
  type ServiceItem,
  type ServiceQualityRating,
  type TeamQualification,
  type TeamScorecard,
} from "@/lib/internal-api";

const QK = ["internal-installers"];

/** Lista sugerida (orientação) — deve ser confirmada pelo responsável de segurança/jurídico da Solo. */
export const SUGGESTED_QUALIFICATIONS: { key: string; label: string; required?: boolean }[] = [
  { key: "nr10", label: "NR-10 — Segurança em instalações e serviços em eletricidade", required: true },
  { key: "nr35", label: "NR-35 — Trabalho em altura", required: true },
  { key: "nr06", label: "NR-06 — Equipamentos de proteção individual (EPI)" },
  { key: "nr18", label: "NR-18 — Segurança na construção civil" },
  { key: "nr01", label: "NR-01 — Disposições gerais e gerenciamento de riscos (PGR)" },
  { key: "aso", label: "ASO — Atestado de saúde ocupacional" },
];
const OTHER = "outro";

export function qualificationLabel(q: Pick<TeamQualification, "type" | "customName">): string {
  if (q.type === OTHER) return q.customName || "Outra qualificação";
  const found = SUGGESTED_QUALIFICATIONS.find((s) => s.key === q.type);
  return found ? found.label.split(" — ")[0] : q.type;
}

const STATUS_STYLE: Record<QualificationStatus, { label: string; cls: string }> = {
  valida: { label: "Válida", cls: "text-green-400 border-green-400/30 bg-green-400/10" },
  vencendo: { label: "Vencendo", cls: "text-amber-400 border-amber-400/30 bg-amber-400/10" },
  vencida: { label: "Vencida", cls: "text-destructive border-destructive/30 bg-destructive/10" },
  sem_validade: { label: "Sem validade", cls: "text-muted-foreground border-white/10 bg-white/5" },
};

const fmtDate = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");

export function GuidanceNote() {
  return (
    <p className="text-[11px] text-muted-foreground">
      A lista de qualificações é uma sugestão de orientação e deve ser confirmada pelo responsável de segurança/jurídico
      da Solo; não constitui aconselhamento legal.
    </p>
  );
}

/** Aviso de obrigatórias ausentes e certificados vencidos/vencendo. */
export function QualificationWarning({ summary, teamName }: { summary: QualificationSummary; teamName?: string }) {
  const missing = summary.missingRequired.map((k) => qualificationLabel({ type: k, customName: null }));
  if (!missing.length && !summary.expired && !summary.expiring) return null;
  return (
    <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-500 space-y-0.5" data-testid="qualification-warning">
      {teamName && <p className="font-medium flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Qualificações de {teamName}</p>}
      {missing.length > 0 && <p>Sem certificado válido de: <strong>{missing.join(", ")}</strong> (conforme orientação da Solo, a confirmar).</p>}
      {summary.expired > 0 && <p>{summary.expired} certificado(s) vencido(s).</p>}
      {summary.expiring > 0 && <p>{summary.expiring} certificado(s) vencendo em até 30 dias.</p>}
    </div>
  );
}

function QualificationRow({ q, owner }: { q: TeamQualification; owner: string }) {
  const qc = useQueryClient();
  const del = useMutation({
    mutationFn: () => api.del(`/internal/installers/qualifications/${q.id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: QK }),
  });
  const st = STATUS_STYLE[q.status];
  return (
    <div className="flex items-center gap-2 py-1.5 text-xs">
      <span className={`px-1.5 py-0.5 rounded border ${st.cls}`}>{st.label}</span>
      <div className="flex-1 min-w-0">
        <p className="text-foreground truncate">{qualificationLabel(q)} · {owner}</p>
        <p className="text-muted-foreground truncate">
          {q.number ? `Nº ${q.number} · ` : ""}Emissão {fmtDate(q.issuedAt)} · Validade {fmtDate(q.expiresAt)}
        </p>
      </div>
      {q.fileUrl && (
        <a href={q.fileUrl} target="_blank" rel="noreferrer" className="text-primary" title={q.fileName ?? "Arquivo"}>
          <Paperclip className="w-3.5 h-3.5" />
        </a>
      )}
      <Button size="sm" variant="ghost" className="text-destructive h-7 px-2" onClick={() => del.mutate()}>
        <Trash2 className="w-3.5 h-3.5" />
      </Button>
    </div>
  );
}

export function QualificationsSection({ account }: { account: InstallerAccount }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(false);
  const blank = { type: "nr35", customName: "", number: "", issuedAt: "", expiresAt: "", memberId: "empresa" };
  const [form, setForm] = useState(blank);
  const [file, setFile] = useState<File | null>(null);

  const add = useMutation({
    mutationFn: async () => {
      const fd = new FormData();
      fd.append("type", form.type);
      if (form.type === OTHER) fd.append("customName", form.customName);
      if (form.number) fd.append("number", form.number);
      if (form.issuedAt) fd.append("issuedAt", form.issuedAt);
      if (form.expiresAt) fd.append("expiresAt", form.expiresAt);
      if (form.memberId !== "empresa") fd.append("memberId", form.memberId);
      if (file) fd.append("file", file);
      const res = await fetch(`/api/internal/installers/${account.id}/qualifications`, {
        method: "POST",
        credentials: "include",
        body: fd,
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message ?? "Falha ao salvar");
      return res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK });
      setForm(blank);
      setFile(null);
      setAdding(false);
      toast({ title: "Qualificação registrada" });
    },
    onError: (e: Error) => toast({ title: "Erro", description: e.message, variant: "destructive" }),
  });

  const memberName = (id: number | null) =>
    id == null ? "Empresa" : account.members.find((m) => m.id === id)?.name ?? "Membro removido";
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="border-t border-white/5 pt-2 mt-3 space-y-1">
      <div className="flex items-center justify-between">
        <p className="text-xs uppercase tracking-wider text-muted-foreground flex items-center gap-1">
          <ShieldCheck className="w-3.5 h-3.5" /> Qualificações
        </p>
        <Button size="sm" variant="ghost" className="h-7" onClick={() => setAdding((v) => !v)}>
          <Plus className="w-3.5 h-3.5 mr-1" /> Adicionar
        </Button>
      </div>
      <QualificationWarning summary={account.qualificationSummary} />
      {account.qualifications.length === 0 && <p className="text-xs text-muted-foreground py-1">Nenhuma qualificação registrada.</p>}
      {account.qualifications.map((q) => (
        <QualificationRow key={q.id} q={q} owner={memberName(q.memberId)} />
      ))}
      {adding && (
        <div className="rounded-xl bg-background/50 p-3 space-y-2 mt-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-xs">Tipo</Label>
              <Select value={form.type} onValueChange={(v) => setForm((f) => ({ ...f, type: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SUGGESTED_QUALIFICATIONS.map((s) => <SelectItem key={s.key} value={s.key}>{s.label.split(" — ")[0]}</SelectItem>)}
                  <SelectItem value={OTHER}>Outra (personalizada)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Titular</Label>
              <Select value={form.memberId} onValueChange={(v) => setForm((f) => ({ ...f, memberId: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="empresa">Empresa</SelectItem>
                  {account.members.map((m) => <SelectItem key={m.id} value={String(m.id)}>{m.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          {form.type === OTHER && (
            <div><Label className="text-xs">Nome da qualificação *</Label><Input value={form.customName} onChange={set("customName")} /></div>
          )}
          <div className="grid grid-cols-3 gap-2">
            <div><Label className="text-xs">Número</Label><Input value={form.number} onChange={set("number")} /></div>
            <div><Label className="text-xs">Emissão</Label><Input type="date" value={form.issuedAt} onChange={set("issuedAt")} /></div>
            <div><Label className="text-xs">Validade</Label><Input type="date" value={form.expiresAt} onChange={set("expiresAt")} /></div>
          </div>
          <div className="flex items-center gap-2">
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,application/pdf" className="hidden"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <Button size="sm" variant="secondary" onClick={() => fileRef.current?.click()}>
              <Paperclip className="w-3.5 h-3.5 mr-1" /> {file ? file.name : "Anexar certificado"}
            </Button>
            <Button size="sm" className="ml-auto" disabled={add.isPending || (form.type === OTHER && !form.customName.trim())} onClick={() => add.mutate()}>
              {add.isPending ? "Salvando..." : "Salvar"}
            </Button>
          </div>
          <GuidanceNote />
        </div>
      )}
    </div>
  );
}

export const PERIODS = [
  { value: "all", label: "Todo o período", days: null },
  { value: "30", label: "Últimos 30 dias", days: 30 },
  { value: "90", label: "Últimos 90 dias", days: 90 },
  { value: "365", label: "Últimos 12 meses", days: 365 },
] as const;

export function periodRange(value: string): { from?: string; to?: string } {
  const p = PERIODS.find((x) => x.value === value);
  if (!p?.days) return {};
  const fmt = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);
  const now = new Date();
  return { from: fmt(new Date(now.getTime() - p.days * 86_400_000)), to: fmt(now) };
}

export function useScorecards(period: string) {
  const { from, to } = periodRange(period);
  const qs = new URLSearchParams();
  if (from) qs.set("from", from);
  if (to) qs.set("to", to);
  return useQuery<TeamScorecard[]>({
    queryKey: ["internal-team-scorecard", period],
    queryFn: () => api.get<TeamScorecard[]>(`/internal/installers/scorecard${qs.size ? `?${qs}` : ""}`),
  });
}

export function ScorecardBlock({ card }: { card?: TeamScorecard }) {
  const cell = (label: string, value: string, hint?: string) => (
    <div className="rounded-lg bg-background/50 p-2 text-center" title={hint}>
      <p className="text-base text-foreground font-medium">{value}</p>
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
    </div>
  );
  if (!card) return <div className="h-14 rounded-lg bg-background/50 animate-pulse mb-3" />;
  return (
    <div className="grid grid-cols-4 gap-2 mb-3" data-testid="team-scorecard">
      {cell("Executados", String(card.servicesExecuted))}
      {cell("Qualidade", card.averageQuality != null ? `${card.averageQuality.toFixed(1)} ★` : "—", `${card.ratedServices} serviço(s) avaliado(s)`)}
      {cell("Com retorno", card.servicesWithReturn != null ? String(card.servicesWithReturn) : "—", "Serviços concluídos que tiveram ao menos um retorno")}
      {cell("Pendências", String(card.openPendencies), `${card.openServices} serviço(s) em aberto`)}
    </div>
  );
}

/** Nota de qualidade e observações, registrada pela administração após a conclusão. */
export function QualityRatingSection({ service }: { service: ServiceItem }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading } = useQuery<ServiceQualityRating | null>({
    queryKey: ["internal-service-rating", service.id],
    queryFn: () => api.get<ServiceQualityRating | null>(`/internal/services/${service.id}/quality-rating`),
  });
  const [draft, setDraft] = useState<{ rating: number; notes: string } | null>(null);
  const current = draft ?? { rating: data?.rating ?? 0, notes: data?.notes ?? "" };

  const save = useMutation({
    mutationFn: () => api.put(`/internal/services/${service.id}/quality-rating`, { rating: current.rating, notes: current.notes || null }),
    onSuccess: () => {
      setDraft(null);
      qc.invalidateQueries({ queryKey: ["internal-service-rating", service.id] });
      qc.invalidateQueries({ queryKey: ["internal-team-scorecard"] });
      toast({ title: "Avaliação registrada" });
    },
    onError: (e: Error) => toast({ title: "Erro", description: e.message, variant: "destructive" }),
  });

  if (isLoading) return null;
  return (
    <div className="bg-background/50 rounded-xl p-4 space-y-2">
      <Label className="text-xs flex items-center gap-1.5"><Star className="w-3.5 h-3.5" /> Qualidade do serviço (uso interno)</Label>
      <div className="flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" aria-label={`${n} estrela(s)`}
            onClick={() => setDraft({ ...current, rating: n })}>
            <Star className={`w-5 h-5 ${n <= current.rating ? "fill-amber-400 text-amber-400" : "text-muted-foreground"}`} />
          </button>
        ))}
      </div>
      <Textarea rows={2} placeholder="Observações sobre a execução" value={current.notes}
        onChange={(e) => setDraft({ ...current, notes: e.target.value })} />
      <Button size="sm" variant="secondary" disabled={!current.rating || save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? "Salvando..." : "Salvar avaliação"}
      </Button>
    </div>
  );
}
