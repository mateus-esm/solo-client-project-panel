import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { AlertCircle, CheckCircle2, ExternalLink, FileCheck2, MapPin, Search, Wallet, Zap } from "lucide-react";
import { InternalLayout } from "@/components/internal-layout";
import { EnelGmailMonitor } from "@/components/enel-gmail-monitor";
import { HomologacaoReclassification } from "@/components/homologacao-reclassification";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, formatBRL, STAGE_LABELS, subStageTitle, type InternalProject, type Technician } from "@/lib/internal-api";
import { isHomologacaoProject } from "@/lib/homologacao-projects";
import {
  HOMOLOGACAO_KANBAN_LABELS,
  HOMOLOGACAO_KANBAN_SIDE_STAGES,
  HOMOLOGACAO_KANBAN_STAGES,
  type HomologacaoKanbanStage,
} from "@workspace/db/homologacao-workflow";

const ALL = "__all__";
const PAID = "__paid__";
const UNPAID = "__unpaid__";

function subStageLabel(project: InternalProject) {
  const title = subStageTitle(project.stage, project.subStage);
  if (title) return title;
  const raw = project.subStage?.replace(/^homologacao_/, "").replaceAll("_", " ");
  if (!raw) return STAGE_LABELS[project.stage] ?? project.stage;
  return raw.replace(/\b\w/g, (letter) => letter.toLocaleUpperCase("pt-BR"));
}

function paidClass(paid: boolean) {
  return paid
    ? "border-green-500/30 bg-green-500/10 text-green-400"
    : "border-amber-500/30 bg-amber-500/10 text-amber-300";
}

export default function HomologacaoPage() {
  const [search, setSearch] = useState("");
  const [paymentFilter, setPaymentFilter] = useState(ALL);
  const { data: projects, isLoading, error, refetch } = useQuery<InternalProject[]>({
    queryKey: ["internal-projects", "homologacao"],
    queryFn: async () => {
      const projects = await api.get<InternalProject[]>("/internal/projects");
      return projects.filter(isHomologacaoProject);
    },
  });
  const { data: technicians, isLoading: techniciansLoading, error: techniciansError, refetch: refetchTechnicians } = useQuery<Technician[]>({
    queryKey: ["internal-technicians"],
    queryFn: async () => {
      const result = await api.get<Technician[]>("/internal/technicians");
      if (!Array.isArray(result)) throw new Error("Resposta inválida ao carregar técnicos.");
      return result;
    },
  });
  const technicianName = useMemo(
    () => new Map((technicians ?? []).map((tech) => [tech.id, tech.name])),
    [technicians],
  );
  const visibleProjects = (projects ?? []).filter((project) => {
    const query = search.trim().toLocaleLowerCase("pt-BR");
    const matchesSearch = !query || [
      project.clientName,
      project.city,
      project.state,
      technicianName.get(project.homologacaoTechnicianId ?? -1),
    ].some((value) => value?.toLocaleLowerCase("pt-BR").includes(query));
    const matchesPayment = paymentFilter === ALL
      || (paymentFilter === PAID && project.homologacaoPago)
      || (paymentFilter === UNPAID && !project.homologacaoPago);
    return matchesSearch && matchesPayment;
  });
  const paid = (projects ?? []).filter((project) => project.homologacaoPago);
  const unpaid = (projects ?? []).filter((project) => !project.homologacaoPago);
  const paidTotal = paid.reduce((total, project) => total + (project.homologacaoValor ?? 0), 0);
  const dueTotal = unpaid.reduce((total, project) => total + (project.homologacaoValor ?? 0), 0);
  const clientReceived = (projects ?? []).reduce(
    (total, project) => total + (project.clientPaymentSummary?.received ?? 0),
    0,
  );
  const clientRemaining = (projects ?? []).reduce(
    (total, project) => total + (project.clientPaymentSummary?.remaining ?? 0),
    0,
  );

  return (
    <InternalLayout>
      <div className="mb-6">
        <h1 className="text-2xl font-display text-foreground flex items-center gap-2">
          <FileCheck2 className="w-5 h-5 text-primary" /> Homologação
        </h1>
        <p className="text-sm text-muted-foreground">
          Projetos técnicos e de homologação, incluindo pendências e histórico dos técnicos atribuídos.
        </p>
      </div>

      <EnelGmailMonitor projects={projects ?? []} />
      <HomologacaoReclassification />

      {!isLoading && !error && <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3 mb-5">
        <button type="button" onClick={() => setPaymentFilter(ALL)} className="text-left bg-card border border-white/5 rounded-2xl p-4 hover:border-primary/30 transition-colors">
          <p className="text-xs text-muted-foreground">Projetos de homologação</p>
          <p className="text-xl font-semibold text-foreground mt-1">{projects?.length ?? 0}</p>
        </button>
        <button type="button" onClick={() => setPaymentFilter(PAID)} className="text-left bg-card border border-white/5 rounded-2xl p-4 hover:border-green-500/30 transition-colors">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5 text-green-400" /> Pagamentos ao técnico</p>
          <p className="text-xl font-semibold text-foreground mt-1">{paid.length}</p>
          <p className="text-xs text-muted-foreground mt-0.5">{formatBRL(paidTotal)} pagos</p>
        </button>
        <button type="button" onClick={() => setPaymentFilter(UNPAID)} className="text-left bg-card border border-white/5 rounded-2xl p-4 hover:border-amber-500/30 transition-colors">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5"><Wallet className="w-3.5 h-3.5 text-amber-300" /> A pagar ao técnico</p>
          <p className="text-xl font-semibold text-foreground mt-1">{unpaid.length}</p>
          <p className="text-xs text-muted-foreground mt-0.5">{formatBRL(dueTotal)}</p>
        </button>
        <div className="bg-card border border-white/5 rounded-2xl p-4">
          <p className="text-xs text-muted-foreground">Recebido dos clientes</p>
          <p className="text-xl font-semibold text-foreground mt-1">{formatBRL(clientReceived)}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Cartão integral · parcelas diretas por recebimento</p>
        </div>
        <div className="bg-card border border-white/5 rounded-2xl p-4">
          <p className="text-xs text-muted-foreground">Saldo dos clientes</p>
          <p className="text-xl font-semibold text-foreground mt-1">{formatBRL(clientRemaining)}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Parcelas diretas ainda não recebidas</p>
        </div>
      </div>}

      {techniciansError && (
        <div role="alert" className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm">
          <p>Não foi possível carregar os nomes dos técnicos. As atribuições dos projetos foram preservadas.</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => refetchTechnicians()}>Recarregar técnicos</Button>
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-2 mb-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar cliente, cidade ou técnico" className="pl-9" aria-label="Buscar projetos de homologação" />
        </div>
        <Select value={paymentFilter} onValueChange={setPaymentFilter}>
          <SelectTrigger aria-label="Filtrar pagamento ao técnico" className="w-full sm:w-52"><SelectValue placeholder="Pagamento" /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Todos os pagamentos</SelectItem>
            <SelectItem value={PAID}>Pagos</SelectItem>
            <SelectItem value={UNPAID}>Não pagos</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {!isLoading && !error && (
        <section className="mb-6" aria-label="Kanban de homologação">
          <h2 className="mb-3 text-sm font-medium text-foreground">Fases da homologação</h2>
          <div className="flex gap-3 overflow-x-auto pb-3 snap-x snap-mandatory">
            {HOMOLOGACAO_KANBAN_STAGES.map((stage) => {
              const cards = visibleProjects.filter((project) => project.homologacaoKanbanStage === stage);
              return (
                <div key={stage} className="w-[min(82vw,19rem)] shrink-0 snap-start sm:w-72">
                  <div className="mb-2 flex items-center justify-between px-1">
                    <p className="text-xs font-semibold uppercase tracking-wide text-foreground/80">
                      {HOMOLOGACAO_KANBAN_LABELS[stage]}
                    </p>
                    <span className="rounded-full bg-white/5 px-2.5 py-1 text-xs font-medium tabular-nums text-muted-foreground">{cards.length}</span>
                  </div>
                  <div className="min-h-24 space-y-2 rounded-2xl bg-white/[0.025] p-2">
                    {cards.map((project) => (
                      <Link
                        key={project.id}
                        href={`/interno/projetos/${project.id}`}
                        className="block rounded-xl border border-white/10 bg-card p-3 transition-colors hover:border-primary/30"
                        data-testid={`homologacao-admin-card-${project.id}`}
                      >
                        <p className="truncate text-sm font-medium text-foreground">{project.clientName}</p>
                        <p className="mt-1 text-[10px] text-muted-foreground">
                          {technicianName.get(project.homologacaoTechnicianId ?? -1) ?? "Técnico não atribuído"}
                        </p>
                        {project.homologacaoKanbanStage && (
                          <ul className="mt-2 space-y-1.5 border-t border-white/5 pt-2">
                            {(project.homologacaoStageChecklist ?? []).map((item) => (
                              <li key={item.id} className={`text-xs leading-snug ${item.done ? "text-emerald-300" : "text-muted-foreground"}`}>
                                <span aria-hidden="true" className="mr-1">{item.done ? "✓" : "○"}</span>{item.label}
                              </li>
                            ))}
                          </ul>
                        )}
                        {project.homologacaoKanbanStage
                          && HOMOLOGACAO_KANBAN_SIDE_STAGES.includes(project.homologacaoKanbanStage as (typeof HOMOLOGACAO_KANBAN_SIDE_STAGES)[number])
                          && project.homologacaoPreviousStage && (
                            <p className="mt-2 text-xs text-muted-foreground">
                              Fase anterior: <span className="font-medium text-foreground/80">{HOMOLOGACAO_KANBAN_LABELS[project.homologacaoPreviousStage]}</span>
                            </p>
                          )}
                        {project.homologacaoDatasPrevistas?.[stage] && (
                          <p className="mt-2 text-xs text-muted-foreground">
                            Previsão desta fase: <span className="font-medium text-foreground/80">{new Date(`${project.homologacaoDatasPrevistas[stage]}T00:00:00`).toLocaleDateString("pt-BR")}</span>
                          </p>
                        )}
                      </Link>
                    ))}
                    {cards.length === 0 && <p className="py-5 text-center text-xs text-muted-foreground">Nenhum projeto nesta fase</p>}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-16 bg-card rounded-2xl border border-white/5 animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <div role="alert" className="border border-dashed border-destructive/30 rounded-3xl p-10 text-center">
          <AlertCircle className="w-7 h-7 text-destructive mx-auto mb-2" />
          <p className="text-sm text-muted-foreground mb-3">Não foi possível carregar os projetos de homologação.</p>
          <Button variant="outline" size="sm" onClick={() => refetch()}>Tentar novamente</Button>
        </div>
      ) : visibleProjects.length === 0 ? (
        <div className="border border-dashed border-white/10 rounded-3xl p-12 text-center">
          <p className="text-muted-foreground">{projects?.length ? "Nenhum projeto corresponde aos filtros." : "Nenhum projeto em homologação."}</p>
          {!!projects?.length && <Button variant="outline" size="sm" className="mt-3" onClick={() => { setSearch(""); setPaymentFilter(ALL); }}>Limpar filtros</Button>}
        </div>
      ) : (
        <div className="bg-card border border-white/5 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-white/5 text-xs text-muted-foreground">
            Exibindo {visibleProjects.length} de {projects?.length ?? 0} projetos
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/5 text-left text-xs text-muted-foreground">
                  <th className="px-4 py-3 font-medium">Projeto / cliente</th>
                  <th className="px-4 py-3 font-medium">Etapa</th>
                  <th className="px-4 py-3 font-medium">Status Enel</th>
                  <th className="px-4 py-3 font-medium">Técnico</th>
                  <th className="px-4 py-3 font-medium">Valor</th>
                  <th className="px-4 py-3 font-medium">Forma de pagamento</th>
                  <th className="px-4 py-3 font-medium">Pagamento ao técnico</th>
                  <th className="px-4 py-3 font-medium">Recebido / saldo do cliente</th>
                  <th className="px-4 py-3 font-medium">Projeto</th>
                </tr>
              </thead>
              <tbody>
                {visibleProjects.map((p) => (
                  <tr key={p.id} className="border-b border-white/5 last:border-0 hover:bg-white/5">
                    <td className="px-4 py-3">
                      <p className="font-medium text-foreground">{p.clientName}</p>
                      <p className="text-xs text-muted-foreground flex items-center gap-2 mt-1">
                        <span>{p.systemPower} kWp</span><span>·</span><span><MapPin className="inline w-3 h-3 mr-1" />{p.city}/{p.state}</span>
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="secondary">
                        {p.homologacaoKanbanStage
                          ? HOMOLOGACAO_KANBAN_LABELS[p.homologacaoKanbanStage as HomologacaoKanbanStage]
                          : subStageLabel(p)}
                      </Badge>
                      <p className="text-[11px] text-muted-foreground mt-1">{STAGE_LABELS[p.stage] ?? p.stage}</p>
                    </td>
                    <td className="px-4 py-3 min-w-48">
                      {p.enelStatus ? (
                        <>
                          <Badge variant="outline" className="border-primary/30 text-primary">{p.enelStatus}</Badge>
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            {p.enelStatusUpdatedAt ? new Date(p.enelStatusUpdatedAt).toLocaleString("pt-BR") : "Data indisponível"}
                          </p>
                        </>
                      ) : <span className="text-muted-foreground">Sem atualização da Enel</span>}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {p.homologacaoTechnicianId == null
                        ? "Não atribuído"
                        : technicianName.get(p.homologacaoTechnicianId)
                          ?? (techniciansLoading ? "Carregando técnico…" : `Técnico #${p.homologacaoTechnicianId} · nome indisponível`)}
                    </td>
                    <td className="px-4 py-3 text-foreground">{formatBRL(p.homologacaoValor)}</td>
                    <td className="px-4 py-3 text-muted-foreground">{p.homologacaoFormaPagamento || "—"}</td>
                    <td className="px-4 py-3"><Badge variant="outline" className={paidClass(p.homologacaoPago)}>{p.homologacaoPago ? "Pago" : "Pendente"}</Badge></td>
                    <td className="px-4 py-3 text-xs min-w-48">
                      {p.clientPaymentSummary ? (
                        <>
                          <p className="text-foreground">{formatBRL(p.clientPaymentSummary.received)} recebido</p>
                          <p className="text-muted-foreground">{formatBRL(p.clientPaymentSummary.remaining)} restante</p>
                          {p.paymentPlanType === "cartao" && <Badge variant="secondary" className="mt-1">Cartão · recebido integralmente</Badge>}
                        </>
                      ) : <span className="text-muted-foreground">Sem plano configurado</span>}
                    </td>
                    <td className="px-4 py-3">
                      <Link href={`/interno/projetos/${p.id}`} className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                        Abrir <ExternalLink className="w-3 h-3" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </InternalLayout>
  );
}
