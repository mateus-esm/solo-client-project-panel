import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  LayoutDashboard,
  ClipboardCheck,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  FileWarning,
  Calendar,
  ChevronRight,
  Zap,
  MapPin,
  AlertCircle as MissingDetailsIcon,
} from "lucide-react";
import { HomologacaoLayout } from "@/components/homologacao-layout";
import { homologacaoGet, type DashboardData, KANBAN_LABELS } from "@/lib/homologacao-api";

const STAGE_LABELS: Record<string, string> = {
  projeto_homologacao: "Homologação",
  pendencias: "Pendências",
  pausado: "Pausado",
};

const DEADLINE_LABELS: Record<string, string> = {
  ...KANBAN_LABELS,
  conclusao: "Conclusão prevista",
};

function formatDate(d: string): string {
  try {
    return new Date(`${d}T00:00:00`).toLocaleDateString("pt-BR");
  } catch {
    return d;
  }
}

function StatCard({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string;
  value: number;
  icon: React.ComponentType<{ className?: string }>;
  tone?: string;
}) {
  return (
    <div className="bg-card border border-white/5 rounded-2xl p-4">
      <Icon className={`w-4 h-4 mb-2 ${tone ?? "text-primary"}`} />
      <p className="text-2xl font-display text-foreground">{value}</p>
      <p className="text-xs text-muted-foreground mt-0.5">{label}</p>
    </div>
  );
}

export default function HomologacaoDashboardPage() {
  const { data, isLoading } = useQuery<DashboardData>({
    queryKey: ["homologacao-dashboard"],
    queryFn: () => homologacaoGet<DashboardData>("/homologacao/dashboard"),
  });

  return (
    <HomologacaoLayout>
      <div className="mb-6">
        <h1 className="text-2xl font-display text-foreground flex items-center gap-2">
          <LayoutDashboard className="w-5 h-5 text-primary" /> Dashboard
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Visão geral dos seus projetos de homologação
        </p>
      </div>

      {isLoading || !data ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-6 h-6 text-primary animate-spin" />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
            <StatCard label="Total atribuídos" value={data.totals.total} icon={ClipboardCheck} />
            <StatCard label="Em andamento" value={data.totals.emAndamento} icon={Loader2} />
            <StatCard
              label="Com pendências"
              value={data.totals.comPendencias}
              icon={AlertTriangle}
              tone="text-yellow-400"
            />
            <StatCard
              label="Concluídos"
              value={data.totals.concluidos}
              icon={CheckCircle2}
              tone="text-green-400"
            />
            <StatCard
              label="ART pendente"
              value={data.totals.artPendentes}
              icon={FileWarning}
              tone="text-orange-400"
            />
          </div>

          <div className="grid md:grid-cols-2 gap-5">
            {data.projectsNeedingDetails.length > 0 && (
              <div className="md:col-span-2 bg-card border border-amber-400/20 rounded-3xl p-6" data-testid="panel-projects-needing-details">
                <h2 className="text-sm font-medium text-foreground flex items-center gap-2 mb-4">
                  <MissingDetailsIcon className="w-4 h-4 text-amber-400" /> Dados obrigatórios pendentes
                </h2>
                <div className="space-y-2">
                  {data.projectsNeedingDetails.map((project) => (
                    <Link
                      key={project.id}
                      href={`/homologacao/projetos/${project.id}#${project.missingDetails[0]?.anchor ?? "processo-ucNumero"}`}
                      className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 bg-background/50 rounded-xl px-4 py-3 hover:bg-background/80 transition-colors"
                      data-testid={`link-missing-details-${project.id}`}
                    >
                      <span className="text-sm text-foreground">{project.clientName}</span>
                      <span className="text-xs text-amber-400">
                        Próxima ação: {project.nextRequiredAction} · faltam: {project.missingDetails.map((detail) => detail.label).join(", ")}
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
            <div className="bg-card border border-white/5 rounded-3xl p-6">
              <h2 className="text-sm font-medium text-foreground flex items-center gap-2 mb-4">
                <Calendar className="w-4 h-4 text-primary" /> Próximos passos
              </h2>
              {data.upcomingDeadlines.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhum prazo cadastrado.</p>
              ) : (
                <div className="space-y-2">
                  {data.upcomingDeadlines.map((project) => (
                    <details
                      key={project.projectId}
                      className="group rounded-xl bg-background/50"
                      data-testid={`details-upcoming-project-${project.projectId}`}
                    >
                      <summary
                        className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3 hover:bg-background/80 transition-colors [&::-webkit-details-marker]:hidden"
                        data-testid={`summary-upcoming-project-${project.projectId}`}
                      >
                        <span className="min-w-0 truncate text-sm text-foreground">{project.clientName}</span>
                        <span className="flex shrink-0 items-center gap-2">
                          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">
                            {project.count} {project.count === 1 ? "prazo" : "prazos"}
                          </span>
                          <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-90" />
                        </span>
                      </summary>
                      <div className="space-y-1 px-3 pb-3">
                        {project.deadlines.map((deadline, index) => (
                          <Link
                            key={`${deadline.label}-${deadline.date}-${index}`}
                            href={`/homologacao/projetos/${project.projectId}`}
                            className="flex items-center justify-between gap-3 rounded-lg px-3 py-2 hover:bg-card transition-colors"
                            data-testid={`link-upcoming-deadline-${project.projectId}-${index}`}
                          >
                            <span className="text-xs text-muted-foreground">
                              {DEADLINE_LABELS[deadline.label] ?? deadline.label}
                            </span>
                            <span className={`shrink-0 text-xs ${deadline.overdue ? "text-destructive" : "text-muted-foreground"}`}>
                              {deadline.overdue ? "Vencido · " : ""}
                              {formatDate(deadline.date)}
                            </span>
                          </Link>
                        ))}
                      </div>
                    </details>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-card border border-white/5 rounded-3xl p-6">
              <h2 className="text-sm font-medium text-foreground flex items-center gap-2 mb-4">
                <ClipboardCheck className="w-4 h-4 text-primary" /> Projetos ativos
              </h2>
              {data.recentProjects.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhum projeto ativo.</p>
              ) : (
                <div className="space-y-2">
                  {data.recentProjects.map((p) => (
                    <Link key={p.id} href={`/homologacao/projetos/${p.id}`} className="flex items-center justify-between gap-3 bg-background/50 rounded-xl px-4 py-3 hover:bg-background/80 transition-colors group">
                        <div className="min-w-0">
                          <p className="text-sm text-foreground truncate">{p.clientName}</p>
                          <p className="text-xs text-muted-foreground flex items-center gap-2">
                            <span className="flex items-center gap-1">
                              <Zap className="w-3 h-3 text-primary" /> {p.systemPower} kWp
                            </span>
                            <span className="flex items-center gap-1">
                              <MapPin className="w-3 h-3" /> {p.city}/{p.state}
                            </span>
                          </p>
                          {p.nextRequiredAction && (
                            <p className="text-xs text-amber-400 mt-1">
                              Próxima ação: preencher {p.nextRequiredAction}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs bg-primary/10 text-primary px-2 py-0.5 rounded-full">
                            {STAGE_LABELS[p.stage] ?? p.stage}
                          </span>
                          <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-foreground" />
                        </div>
                                          </Link>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </HomologacaoLayout>
  );
}
