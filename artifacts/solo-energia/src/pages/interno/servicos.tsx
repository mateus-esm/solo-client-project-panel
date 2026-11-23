import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleDollarSign, Plus, Search, Trash2 } from "lucide-react";
import { InternalLayout } from "@/components/internal-layout";
import { ServicoFormDialog } from "@/components/servico-form";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  api,
  SERVICE_STATUS,
  SERVICE_STATUS_PAGAMENTO,
  formatBRL,
  type InternalProject,
  type ServiceItem,
} from "@/lib/internal-api";
import { Input } from "@/components/ui/input";

const ALL = "__all__";
const PAID = "__paid__";
const UNPAID = "__unpaid__";

function statusVariant(status: string) {
  if (status === "Concluído") return "default" as const;
  if (status === "Cancelado") return "destructive" as const;
  return "secondary" as const;
}

function pagamentoClass(status: string) {
  if (status === "Pago") return "bg-green-500/15 text-green-400 border-green-500/30";
  if (status === "Aprovado") return "bg-primary/15 text-primary border-primary/30";
  if (status === "Aguardando Aprovação") return "bg-yellow-500/15 text-yellow-400 border-yellow-500/30";
  return "bg-white/5 text-muted-foreground border-white/10";
}

export default function ServicosPage() {
  const [statusFilter, setStatusFilter] = useState<string>(ALL);
  const [pagamentoFilter, setPagamentoFilter] = useState<string>(ALL);
  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ServiceItem | null>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: services, isLoading } = useQuery<ServiceItem[]>({
    queryKey: ["internal-services"],
    queryFn: () => api.get<ServiceItem[]>("/internal/services"),
  });

  const { data: projects } = useQuery<InternalProject[]>({
    queryKey: ["internal-projects"],
    queryFn: () => api.get<InternalProject[]>("/internal/projects"),
  });

  const projectName = (id: number | null) =>
    id == null ? "—" : (projects ?? []).find((p) => p.id === id)?.clientName ?? `#${id}`;
  const projectById = new Map((projects ?? []).map((project) => [project.id, project]));

  const matchedServices = (services ?? []).filter((s) => {
    const query = search.trim().toLocaleLowerCase("pt-BR");
    if (!query) return true;
    return [s.name, s.tipoServico, projectName(s.projectId), s.equipeExecucao, s.responsavelEmail]
      .some((value) => value?.toLocaleLowerCase("pt-BR").includes(query));
  });

  const filtered = matchedServices.filter(
    (s) =>
      (statusFilter === ALL || s.status === statusFilter) &&
      (pagamentoFilter === ALL ||
        (pagamentoFilter === PAID && (s.pagamentoRealizado || s.statusPagamento === "Pago")) ||
        (pagamentoFilter === UNPAID && !s.pagamentoRealizado && s.statusPagamento !== "Pago") ||
        (pagamentoFilter !== PAID && pagamentoFilter !== UNPAID && s.statusPagamento === pagamentoFilter)),
  );

  const openNew = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const openEdit = (service: ServiceItem) => {
    setEditing(service);
    setDialogOpen(true);
  };

  const paidServices = (services ?? []).filter((s) => s.pagamentoRealizado || s.statusPagamento === "Pago");
  const pendingServices = (services ?? []).filter((s) => !s.pagamentoRealizado && s.statusPagamento !== "Pago");
  const paidAmount = paidServices.reduce((sum, s) => sum + (s.valorFechado ?? s.valorServico ?? 0), 0);
  const projectIdsWithServices = new Set((services ?? []).map((service) => service.projectId).filter((id): id is number => id != null));
  const clientPaymentSummaries = [...projectIdsWithServices]
    .map((id) => projectById.get(id)?.clientPaymentSummary)
    .filter((summary): summary is NonNullable<typeof summary> => summary != null);
  const clientReceived = clientPaymentSummaries.reduce((sum, summary) => sum + summary.received, 0);
  const clientRemaining = clientPaymentSummaries.reduce((sum, summary) => sum + summary.remaining, 0);

  const deleteService = useMutation({
    mutationFn: (id: number) => api.del(`/internal/services/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["internal-services"] });
      setDialogOpen(false);
      setEditing(null);
      toast({ title: "Serviço excluído" });
    },
    onError: (err: Error) =>
      toast({ title: "Não foi possível excluir", description: err.message, variant: "destructive" }),
  });

  return (
    <InternalLayout>
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-display text-foreground">Serviços</h1>
          <p className="text-sm text-muted-foreground">
            {filtered.length} de {services?.length ?? 0} serviços
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <div className="relative min-w-56 flex-1 md:flex-none">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar serviço, projeto ou equipe"
              className="h-9 pl-9 w-full md:w-64"
              aria-label="Buscar serviços"
            />
          </div>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-40 h-9">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todos os status</SelectItem>
              {SERVICE_STATUS.map((s) => (
                <SelectItem key={s} value={s}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={pagamentoFilter} onValueChange={setPagamentoFilter}>
            <SelectTrigger className="w-48 h-9">
              <SelectValue placeholder="Pagamento" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todos os pagamentos</SelectItem>
              <SelectItem value={PAID}>Pagos</SelectItem>
              <SelectItem value={UNPAID}>Não pagos</SelectItem>
              {SERVICE_STATUS_PAGAMENTO.filter((s) => s !== "Pago").map((s) => (
                <SelectItem key={s} value={s}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button onClick={openNew}>
            <Plus className="w-4 h-4 mr-2" /> Novo Serviço
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3 mb-5">
        <button
          type="button"
          onClick={() => { setStatusFilter(ALL); setPagamentoFilter(ALL); }}
          className="text-left bg-card border border-white/5 rounded-2xl p-4 hover:border-primary/30 transition-colors"
        >
          <p className="text-xs text-muted-foreground">Serviços cadastrados</p>
          <p className="text-xl font-semibold text-foreground mt-1">{services?.length ?? 0}</p>
        </button>
        <button
          type="button"
          onClick={() => { setStatusFilter(ALL); setPagamentoFilter(PAID); }}
          className="text-left bg-card border border-white/5 rounded-2xl p-4 hover:border-green-500/30 transition-colors"
        >
          <p className="text-xs text-muted-foreground flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5 text-green-400" /> Pagos</p>
          <p className="text-xl font-semibold text-foreground mt-1">{paidServices.length}</p>
          <p className="text-xs text-muted-foreground mt-0.5">{formatBRL(paidAmount)} registrados</p>
        </button>
        <button
          type="button"
          onClick={() => { setStatusFilter(ALL); setPagamentoFilter(UNPAID); }}
          className="text-left bg-card border border-white/5 rounded-2xl p-4 hover:border-yellow-500/30 transition-colors"
        >
          <p className="text-xs text-muted-foreground flex items-center gap-1.5"><CircleDollarSign className="w-3.5 h-3.5 text-yellow-400" /> Não pagos</p>
          <p className="text-xl font-semibold text-foreground mt-1">{pendingServices.length}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Aguardando pagamento</p>
        </button>
        <div className="bg-card border border-white/5 rounded-2xl p-4">
          <p className="text-xs text-muted-foreground">Recebido dos clientes</p>
          <p className="text-xl font-semibold text-foreground mt-1">{formatBRL(clientReceived)}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Em planos de projetos com serviços</p>
        </div>
        <div className="bg-card border border-white/5 rounded-2xl p-4">
          <p className="text-xs text-muted-foreground">Saldo dos clientes</p>
          <p className="text-xl font-semibold text-foreground mt-1">{formatBRL(clientRemaining)}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Parcelas ainda não recebidas</p>
        </div>
      </div>

      {isLoading ? (
        <div className="h-64 bg-card rounded-2xl border border-white/5 animate-pulse" />
      ) : filtered.length === 0 ? (
        <div className="border border-dashed border-white/10 rounded-3xl p-12 text-center">
          <p className="text-muted-foreground">Nenhum serviço encontrado.</p>
        </div>
      ) : (
        <div className="bg-card border border-white/5 rounded-3xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/5 text-left text-xs text-muted-foreground">
                  <th className="px-4 py-3 font-medium">Serviço</th>
                  <th className="px-4 py-3 font-medium">Tipo</th>
                  <th className="px-4 py-3 font-medium">Projeto</th>
                  <th className="px-4 py-3 font-medium">Valor</th>
                  <th className="px-4 py-3 font-medium">Execução</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Pagamento</th>
                  <th className="px-4 py-3 font-medium">Responsável</th>
                  <th className="px-4 py-3 font-medium" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((s) => (
                  <tr
                    key={s.id}
                    className="border-b border-white/5 last:border-0 hover:bg-white/5 cursor-pointer"
                    onClick={() => openEdit(s)}
                  >
                    <td className="px-4 py-3 text-foreground">{s.name}</td>
                    <td className="px-4 py-3 text-muted-foreground">{s.tipoServico ?? "—"}</td>
                    <td className="px-4 py-3 text-muted-foreground">
                      <p>{projectName(s.projectId)}</p>
                      {s.projectId != null && projectById.get(s.projectId)?.clientPaymentSummary && (
                        <p className="text-[11px] mt-1">
                          Cliente: {formatBRL(projectById.get(s.projectId)!.clientPaymentSummary!.received)} recebido
                          {" · "}
                          {formatBRL(projectById.get(s.projectId)!.clientPaymentSummary!.remaining)} restante
                          {projectById.get(s.projectId)?.paymentPlanType === "cartao" ? " · cartão liquidado" : ""}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-foreground">{formatBRL(s.valorServico)}</td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {s.dataExecucao ? new Date(s.dataExecucao).toLocaleDateString("pt-BR") : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={statusVariant(s.status)}>{s.status}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs ${pagamentoClass(s.statusPagamento)}`}
                      >
                        {s.statusPagamento}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{s.responsavelEmail ?? "—"}</td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Excluir serviço"
                        onClick={(event) => {
                          event.stopPropagation();
                          if (
                            window.confirm(
                              `Excluir o serviço "${s.name}"? Essa ação remove também os arquivos e responsáveis vinculados.`,
                            )
                          ) {
                            deleteService.mutate(s.id);
                          }
                        }}
                      >
                        <Trash2 className="w-4 h-4 text-red-400/70" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ServicoFormDialog open={dialogOpen} onOpenChange={setDialogOpen} service={editing} />
    </InternalLayout>
  );
}
