import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { Wallet, Loader2, CheckCircle2, Clock, ExternalLink, AlertCircle } from "lucide-react";
import { HomologacaoLayout } from "@/components/homologacao-layout";
import { homologacaoGet, homologacaoPostJson, type FinanceiroData } from "@/lib/homologacao-api";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

const formatBRL = (value: number | null | undefined) =>
  value == null
    ? "—"
    : value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const formatDate = (value: string | null | undefined) =>
  value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("pt-BR") : "A definir";

const STAGE_LABELS: Record<string, string> = {
  onboarding: "Onboarding",
  projeto_homologacao: "Projeto Técnico e Homologação",
  planejamento_execucao: "Pré-execução",
  execucao: "Execução",
  ativacao: "Ativação",
  comissionamento_treinamento: "Comissionamento",
  concluido: "Concluído",
  pendencias: "Pendências",
  pausado: "Pausado",
};

export default function HomologacaoFinanceiroPage() {
  const [period, setPeriod] = useState<"all" | "week" | "month" | "custom">("month");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [contestReasons, setContestReasons] = useState<Record<number, string>>({});
  const [actionError, setActionError] = useState("");
  const queryClient = useQueryClient();

  const queryParams = new URLSearchParams({ period });
  if (period === "custom") {
    if (startDate) queryParams.set("startDate", startDate);
    if (endDate) queryParams.set("endDate", endDate);
  }
  const { data, isLoading, isError, refetch } = useQuery<FinanceiroData>({
    queryKey: ["homologacao-financeiro", period, startDate, endDate],
    queryFn: () => homologacaoGet<FinanceiroData>(`/homologacao/financeiro?${queryParams}`),
    enabled: period !== "custom" || Boolean(startDate && endDate),
  });

  const review = useMutation({
    mutationFn: (input: { id: number; decision: "confirmar" | "contestar"; reason?: string }) =>
      homologacaoPostJson(`/homologacao/projects/${input.id}/payment-review`, {
        decision: input.decision,
        ...(input.reason ? { reason: input.reason } : {}),
      }),
    onSuccess: async () => {
      setActionError("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["homologacao-financeiro"] }),
        queryClient.invalidateQueries({ queryKey: ["homologacao-dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["homologacao-projetos"] }),
      ]);
    },
    onError: (error: Error) => setActionError(error.message),
  });

  return (
    <HomologacaoLayout>
      <div className="mb-6">
        <h1 className="text-2xl font-display text-foreground flex items-center gap-2">
          <Wallet className="w-5 h-5 text-primary" /> Financeiro
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Seus honorários, serviços extras e pagamentos para revisar
        </p>
      </div>

      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Período
          <select
            value={period}
            onChange={(event) => setPeriod(event.target.value as typeof period)}
            className="h-10 min-w-48 rounded-lg border border-white/10 bg-card px-3 text-sm text-foreground"
            aria-label="Filtrar período financeiro"
          >
            <option value="week">Esta semana</option>
            <option value="month">Este mês</option>
            <option value="custom">Período personalizado</option>
            <option value="all">Todo o período</option>
          </select>
        </label>
        {period === "custom" && (
          <>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              De
              <input
                type="date"
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
                className="h-10 rounded-lg border border-white/10 bg-card px-3 text-sm text-foreground"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Até
              <input
                type="date"
                value={endDate}
                onChange={(event) => setEndDate(event.target.value)}
                className="h-10 rounded-lg border border-white/10 bg-card px-3 text-sm text-foreground"
              />
            </label>
          </>
        )}
      </div>

      {period === "custom" && !(startDate && endDate) ? (
        <p className="mb-5 text-sm text-muted-foreground">Escolha as datas inicial e final para ver o período.</p>
      ) : null}

      {isLoading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-6 h-6 text-primary animate-spin" />
        </div>
      ) : isError ? (
        <div role="alert" className="rounded-2xl border border-destructive/30 p-6 text-center">
          <p className="mb-3 text-sm text-muted-foreground">Não foi possível carregar seu financeiro.</p>
          <Button variant="outline" size="sm" onClick={() => refetch()}>Tentar novamente</Button>
        </div>
      ) : data ? (
        <>
          <section className="mb-6 rounded-2xl border border-white/5 bg-card p-5">
            <h2 className="mb-2 font-medium">Meus dados de pagamento</h2>
            <p className="mb-3 text-xs text-muted-foreground">Somente leitura. Se houver algum erro, solicite a correção à administração.</p>
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-muted-foreground">Forma de pagamento</dt><dd className="whitespace-pre-wrap break-words">{data.paymentDetails?.formaPagamento || "Não informado"}</dd></div>
              <div><dt className="text-muted-foreground">Chave PIX</dt><dd className="whitespace-pre-wrap break-all">{data.paymentDetails?.pixKey || "Não informado"}</dd></div>
              <div><dt className="text-muted-foreground">Dados bancários</dt><dd className="whitespace-pre-wrap break-words">{data.paymentDetails?.bankDetails || "Não informado"}</dd></div>
            </dl>
          </section>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-6">
            <div className="bg-card border border-white/5 rounded-2xl p-5">
              <p className="text-xs text-muted-foreground mb-1">Recebido</p>
              <p className="text-2xl font-display text-green-400">{formatBRL(data.totals.recebido)}</p>
            </div>
            <div className="bg-card border border-white/5 rounded-2xl p-5">
              <p className="text-xs text-muted-foreground mb-1">A receber</p>
              <p className="text-2xl font-display text-yellow-400">{formatBRL(data.totals.aReceber)}</p>
            </div>
            <div className="bg-card border border-white/5 rounded-2xl p-5">
              <p className="text-xs text-muted-foreground mb-1">Total</p>
              <p className="text-2xl font-display text-foreground">{formatBRL(data.totals.total)}</p>
            </div>
          </div>

          {actionError && (
            <p role="alert" className="mb-4 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              {actionError}
            </p>
          )}

          <div className="bg-card border border-white/5 rounded-3xl p-6">
            <h2 className="text-sm font-medium text-foreground mb-4">Por projeto</h2>
            {data.projects.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhum projeto neste período.</p>
            ) : (
              <div className="space-y-3">
                {data.projects.map((project) => (
                  <article key={project.id} className="rounded-2xl bg-background/50 p-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <Link href={`/homologacao/projetos/${project.id}`} className="text-sm font-medium text-foreground hover:text-primary">
                          {project.clientName}
                        </Link>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {STAGE_LABELS[project.stage] ?? project.stage}
                          {project.formaPagamento ? ` · ${project.formaPagamento}` : ""}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Previsão de pagamento: <span className="text-foreground">{formatDate(project.previsaoPagamento)}</span>
                        </p>
                      </div>
                      <div className="shrink-0 text-left sm:text-right">
                        <p className="text-base font-semibold text-foreground">{formatBRL(project.valor)}</p>
                        <p className={`mt-1 flex items-center gap-1 text-xs sm:justify-end ${project.pago ? "text-green-400" : "text-yellow-400"}`}>
                          {project.pago ? <CheckCircle2 className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
                          {project.pago ? "Pagamento realizado" : "A receber"}
                        </p>
                      </div>
                    </div>

                    {project.extras.length > 0 && (
                      <div className="mt-3 border-t border-white/5 pt-3">
                        <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Serviços extras incluídos</p>
                        {project.extras.map((extra) => (
                          <p key={extra.id} className="flex justify-between gap-3 text-xs text-muted-foreground">
                            <span>{extra.tipo} · {formatDate(extra.data)}</span>
                            <span className="text-foreground">{formatBRL(extra.valor)}</span>
                          </p>
                        ))}
                      </div>
                    )}

                    {project.comprovanteUrl && (
                      <a
                        href={project.comprovanteUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-3 inline-flex items-center gap-1 text-xs text-primary hover:underline"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Revisar comprovante{project.comprovanteFilename ? ` · ${project.comprovanteFilename}` : ""}
                      </a>
                    )}

                    {project.pagamentoStatus === "aguardando_confirmacao" && (
                      <div className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-3">
                        <p className="mb-3 text-sm font-medium text-foreground">Revise o comprovante e confirme o recebimento.</p>
                        <Button
                          size="sm"
                          disabled={review.isPending}
                          onClick={() => review.mutate({ id: project.id, decision: "confirmar" })}
                        >
                          <CheckCircle2 className="mr-2 h-4 w-4" /> Confirmar pagamento
                        </Button>
                        <div className="mt-3 space-y-2">
                          <Textarea
                            value={contestReasons[project.id] ?? ""}
                            onChange={(event) => setContestReasons((current) => ({ ...current, [project.id]: event.target.value }))}
                            placeholder="Explique o motivo se o valor ou comprovante estiver incorreto"
                            rows={2}
                          />
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={review.isPending || (contestReasons[project.id] ?? "").trim().length < 5}
                            onClick={() => review.mutate({
                              id: project.id,
                              decision: "contestar",
                              reason: contestReasons[project.id].trim(),
                            })}
                          >
                            <AlertCircle className="mr-2 h-4 w-4" /> Contestar pagamento
                          </Button>
                        </div>
                      </div>
                    )}
                    {project.pagamentoStatus === "contestado" && project.pagamentoContestacao && (
                      <p className="mt-3 rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-200">
                        Contestação registrada: {project.pagamentoContestacao}
                      </p>
                    )}
                  </article>
                ))}
              </div>
            )}
          </div>
        </>
      ) : null}
    </HomologacaoLayout>
  );
}
