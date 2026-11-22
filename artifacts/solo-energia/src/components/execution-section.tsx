import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ClipboardList } from "lucide-react";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/internal-api";

interface NotifyResult {
  status: "enviado" | "falhou";
  error?: string | null;
  at: string;
}

interface ExecutionSession {
  id: number;
  startedAt: string;
  startedBy: string;
  teamOnSite: string[];
  endedAt: string | null;
  endedBy: string | null;
  endKind: "dia" | "final" | null;
  startNotify: NotifyResult | null;
  endNotify: NotifyResult | null;
  reminderNotify: NotifyResult | null;
  report: {
    reportDate: string;
    modulesInstalled: number | null;
    stringsDone: number | null;
    hoursWorked: number;
    headcount: number;
    progressPercent: number;
    occurrences: string | null;
    difficulties: string | null;
    weather: string;
    safety: string;
    nextSteps: string | null;
    submittedBy: string;
  } | null;
  photos: { id: number; name: string | null; url: string }[];
}

const fmt = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });

function Notify({ label, n }: { label: string; n: NotifyResult | null }) {
  if (!n) return null;
  return n.status === "enviado" ? (
    <span className="inline-flex items-center gap-1 text-emerald-600">
      <CheckCircle2 className="h-3 w-3" /> {label}: enviado ao grupo
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-destructive">
      <AlertTriangle className="h-3 w-3" /> {label}: falhou — {n.error}
    </span>
  );
}

// Histórico de dias de trabalho e RDOs de um serviço (somente leitura).
export function ExecutionSection({ serviceId }: { serviceId: number }) {
  const { data, isLoading } = useQuery<ExecutionSession[]>({
    queryKey: ["internal-service-execution", serviceId],
    queryFn: () => api.get<ExecutionSession[]>(`/internal/services/${serviceId}/execution`),
  });

  return (
    <div className="rounded-xl bg-background/50 p-4" data-testid="section-execution">
      <Label className="flex items-center gap-1.5 text-xs">
        <ClipboardList className="h-3.5 w-3.5" /> Execução e RDO
      </Label>
      {isLoading ? (
        <p className="mt-2 text-xs text-muted-foreground">Carregando…</p>
      ) : !data || data.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">A equipe ainda não iniciou este serviço.</p>
      ) : (
        <div className="mt-3 space-y-3">
          {data.map((s, i) => (
            <div key={s.id} className="rounded-lg border border-border/60 p-3 text-xs space-y-1.5">
              <p className="font-medium">
                Dia {i + 1} — {fmt(s.startedAt)}
                {s.endedAt
                  ? ` até ${fmt(s.endedAt)} (${s.endKind === "final" ? "serviço concluído" : "dia encerrado"})`
                  : " (em andamento)"}
              </p>
              <p className="text-muted-foreground">
                Iniciado por {s.startedBy}
                {s.teamOnSite.length ? ` • No local: ${s.teamOnSite.join(", ")}` : ""}
              </p>
              <div className="flex flex-col gap-0.5">
                <Notify label="Início" n={s.startNotify} />
                <Notify label="Lembrete 17:30" n={s.reminderNotify} />
                <Notify label="Encerramento" n={s.endNotify} />
              </div>
              {s.report ? (
                <div className="mt-2 grid gap-1 rounded-md bg-muted/40 p-2">
                  <p className="font-medium">RDO de {s.report.reportDate.split("-").reverse().join("/")} — {s.report.submittedBy}</p>
                  <p>
                    {s.report.modulesInstalled != null && <>Módulos: {s.report.modulesInstalled} • </>}
                    {s.report.stringsDone != null && <>Strings: {s.report.stringsDone} • </>}
                    {s.report.hoursWorked}h • {s.report.headcount} pessoas • {s.report.progressPercent}% de avanço
                  </p>
                  <p>Clima: {s.report.weather}</p>
                  <p>Segurança: {s.report.safety}</p>
                  {s.report.occurrences && <p>Ocorrências: {s.report.occurrences}</p>}
                  {s.report.difficulties && <p>Dificuldades: {s.report.difficulties}</p>}
                  {s.report.nextSteps && <p>Próximos passos: {s.report.nextSteps}</p>}
                </div>
              ) : (
                s.endedAt == null && <p className="text-amber-600">RDO ainda não enviado.</p>
              )}
              {s.photos.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {s.photos.map((p) => (
                    <a key={p.id} href={p.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                      {p.name || `Foto ${p.id}`}
                    </a>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
