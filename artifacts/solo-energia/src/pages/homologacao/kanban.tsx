import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { Columns3, Loader2, ChevronLeft, ChevronRight, Zap, PauseCircle, AlertCircle } from "lucide-react";
import { HomologacaoLayout } from "@/components/homologacao-layout";
import { useToast } from "@/hooks/use-toast";
import { trackHomologacaoStageChanged } from "@/lib/analytics";
import {
  KANBAN_STAGES,
  KANBAN_MAIN_STAGES,
  KANBAN_SIDE_STAGES,
  KANBAN_LABELS,
  homologacaoGet,
  homologacaoPatch,
  PIPELINE_STAGE_LABELS,
  type KanbanProject,
} from "@/lib/homologacao-api";

export default function HomologacaoKanbanPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: projects, isLoading } = useQuery<KanbanProject[]>({
    queryKey: ["homologacao-kanban"],
    queryFn: () => homologacaoGet<KanbanProject[]>("/homologacao/kanban"),
  });

  const moveMutation = useMutation({
    mutationFn: ({ id, kanbanStage }: { id: number; kanbanStage: (typeof KANBAN_STAGES)[number] }) =>
      homologacaoPatch(`/homologacao/projects/${id}/processo`, { kanbanStage }),
    onSuccess: async (_data, variables) => {
      const previous = projects?.find((project) => project.id === variables.id)?.kanbanStage;
      trackHomologacaoStageChanged(previous, variables.kanbanStage);
      await queryClient.invalidateQueries({ queryKey: ["homologacao-project", variables.id] });
      toast({ title: "Fase atualizada" });
    },
    onError: (err: Error) => {
      toast({ title: "Erro", description: err.message, variant: "destructive" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["homologacao-kanban"] }),
  });

  function move(p: KanbanProject, kanbanStage: (typeof KANBAN_STAGES)[number]) {
    moveMutation.mutate({ id: p.id, kanbanStage });
  }

  return (
    <HomologacaoLayout>
      <div className="mb-6">
        <h1 className="text-2xl font-display text-foreground flex items-center gap-2">
          <Columns3 className="w-5 h-5 text-primary" /> Kanban
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Acompanhe cada projeto e avance pelas etapas da homologação.
        </p>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-6 h-6 text-primary animate-spin" />
        </div>
      ) : (
        <div className="flex gap-4 overflow-x-auto pb-4 -mx-4 px-4 md:mx-0 md:px-0 snap-x snap-mandatory">
          {KANBAN_STAGES.map((stage) => {
            const cards = (projects ?? []).filter((p) => p.kanbanStage === stage);
            return (
              <div key={stage} className="w-[min(82vw,19rem)] shrink-0 snap-start sm:w-72">
                <div className="flex items-center justify-between mb-2 px-1">
                  <p className="text-xs font-semibold uppercase tracking-wide text-foreground/80">
                    {KANBAN_LABELS[stage]}
                  </p>
                  <span className="text-xs font-medium text-muted-foreground bg-white/5 rounded-full px-2.5 py-1 tabular-nums">
                    {cards.length}
                  </span>
                </div>
                <div className="space-y-2 min-h-24 bg-white/[0.025] rounded-2xl p-2">
                  {cards.map((p) => (
                    <div
                      key={p.id}
                      className="bg-card border border-white/10 rounded-xl p-3 group transition-colors hover:border-primary/25"
                    >
                      <Link href={`/homologacao/projetos/${p.id}`} className="block">
                          <p className="text-sm text-foreground font-medium truncate hover:text-primary transition-colors">
                            {p.clientName}
                          </p>
                          <p className="text-xs text-muted-foreground mt-0.5 flex items-center gap-2">
                            <span className="flex items-center gap-1">
                              <Zap className="w-3 h-3 text-primary" /> {p.systemPower} kWp
                            </span>
                            <span>
                              {p.city}/{p.state}
                            </span>
                          </p>
                            <span className="inline-flex max-w-full truncate text-[11px] bg-primary/10 text-primary px-2 py-1 rounded-full mt-2">
                              Macroetapa: {PIPELINE_STAGE_LABELS[p.stage] ?? p.stage}
                           </span>
                           <p className="mt-2 line-clamp-2 text-[11px] leading-snug text-muted-foreground" data-testid={`text-plant-summary-${p.id}`}>
                             {p.plant
                               ? [
                                   p.plant.moduloQuantidade
                                     ? `${p.plant.moduloQuantidade} módulos ${p.plant.moduloFabricante ?? ""}`.trim()
                                     : null,
                                   p.plant.inversorQuantidade
                                     ? `${p.plant.inversorQuantidade} inversores ${p.plant.inversorFabricante ?? ""}`.trim()
                                     : null,
                                   p.plant.isExpansao ? "Expansão" : null,
                                   p.plant.disjuntor ? `Disjuntor: ${p.plant.disjuntor}` : null,
                                 ].filter(Boolean).join(" · ") || "Ficha da usina cadastrada"
                               : "Ficha da usina pendente"}
                           </p>
                       </Link>
                      <div className="mt-3 border-t border-white/5 pt-2">
                        {p.stageChecklist?.length > 0 ? (
                          <ul className="space-y-1.5">
                            {p.stageChecklist.map((item) => (
                              <li key={item.id} className={`text-xs leading-snug ${item.done ? "text-emerald-300" : "text-muted-foreground"}`}>
                                <span aria-hidden="true" className="mr-1">{item.done ? "✓" : "○"}</span>{item.label}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-xs text-muted-foreground">Retome a fase anterior para continuar.</p>
                        )}
                        {KANBAN_SIDE_STAGES.includes(p.kanbanStage as (typeof KANBAN_SIDE_STAGES)[number]) && p.previousKanbanStage && (
                          <p className="text-xs text-muted-foreground mt-2">
                            Fase anterior: <span className="font-medium text-foreground/80">{KANBAN_LABELS[p.previousKanbanStage]}</span>
                          </p>
                        )}
                        {p.datasPrevistas?.[p.kanbanStage] && (
                          <p className="text-xs text-muted-foreground mt-2">
                            Previsão desta fase: <span className="font-medium text-foreground/80">{new Date(`${p.datasPrevistas[p.kanbanStage]}T00:00:00`).toLocaleDateString("pt-BR")}</span>
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 mt-2">
                        <span
                          className={`text-[11px] px-2 py-1 rounded-full ${
                            p.artPaga
                              ? "bg-green-500/10 text-green-400"
                              : "bg-yellow-500/10 text-yellow-400"
                          }`}
                        >
                          ART {p.artPaga ? "paga" : "pendente"}
                        </span>
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          {KANBAN_MAIN_STAGES.includes(p.kanbanStage as (typeof KANBAN_MAIN_STAGES)[number]) ? (
                            <>
                              <button
                                onClick={() => {
                                  const idx = KANBAN_MAIN_STAGES.indexOf(p.kanbanStage as (typeof KANBAN_MAIN_STAGES)[number]);
                                  if (idx > 0) move(p, KANBAN_MAIN_STAGES[idx - 1]);
                                }}
                                disabled={KANBAN_MAIN_STAGES.indexOf(p.kanbanStage as (typeof KANBAN_MAIN_STAGES)[number]) === 0 || moveMutation.isPending}
                                className="inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:text-foreground hover:bg-white/5 disabled:opacity-30"
                                title="Fase anterior"
                                aria-label={`Fase anterior: ${p.clientName}`}
                                data-testid={`button-homologacao-previous-${p.id}`}
                              >
                                <ChevronLeft className="w-4 h-4" /><span>Anterior</span>
                              </button>
                              <button
                                onClick={() => {
                                  const idx = KANBAN_MAIN_STAGES.indexOf(p.kanbanStage as (typeof KANBAN_MAIN_STAGES)[number]);
                                  const next = KANBAN_MAIN_STAGES[idx + 1];
                                  if (next) move(p, next);
                                }}
                                disabled={KANBAN_MAIN_STAGES.indexOf(p.kanbanStage as (typeof KANBAN_MAIN_STAGES)[number]) === KANBAN_MAIN_STAGES.length - 1 || moveMutation.isPending}
                                className="inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:text-foreground hover:bg-white/5 disabled:opacity-30"
                                title="Próxima fase"
                                aria-label={`Próxima fase: ${p.clientName}`}
                                data-testid={`button-homologacao-next-${p.id}`}
                              >
                                <span>Avançar</span><ChevronRight className="w-4 h-4" />
                              </button>
                              {KANBAN_SIDE_STAGES.map((side) => (
                                <button
                                  key={side}
                                  onClick={() => move(p, side)}
                                  disabled={moveMutation.isPending}
                                  className="inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:text-amber-300 hover:bg-white/5 disabled:opacity-30"
                                  title={KANBAN_LABELS[side]}
                                  aria-label={`${KANBAN_LABELS[side]}: ${p.clientName}`}
                                  data-testid={`button-homologacao-${side}-${p.id}`}
                                >
                                  {side === "pendencias" ? <AlertCircle className="w-3.5 h-3.5" /> : <PauseCircle className="w-3.5 h-3.5" />}
                                  <span>{KANBAN_LABELS[side]}</span>
                                </button>
                              ))}
                            </>
                          ) : p.previousKanbanStage ? (
                            <button
                              onClick={() => move(p, p.previousKanbanStage!)}
                              disabled={moveMutation.isPending}
                              className="min-h-8 rounded-lg bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/20 disabled:opacity-50"
                              data-testid={`button-homologacao-resume-${p.id}`}
                            >
                              Retomar {KANBAN_LABELS[p.previousKanbanStage]}
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  ))}
                  {cards.length === 0 && (
                    <p className="text-xs text-muted-foreground text-center py-5">Nenhum projeto nesta fase</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </HomologacaoLayout>
  );
}
