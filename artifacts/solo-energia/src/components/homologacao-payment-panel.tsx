import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Clock, ExternalLink, Loader2, Plus, Upload, Wallet } from "lucide-react";
import { api, formatBRL } from "@/lib/internal-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";

const EXTRA_TYPES = [
  "Vistoria técnica prévia",
  "Acompanhamento de obra",
  "Vistoria pós-montagem",
  "Outro",
] as const;

type AdminPaymentData = {
  clientName: string;
  valorBase: number | null;
  extras: Array<{ id: number; tipo: string; data: string; valor: number; status: string }>;
  extraTotal: number;
  total: number;
  pago: boolean;
  pagamentoStatus: string;
  pagamentoEfetivadoAt: string | null;
  pagamentoConfirmadoAt: string | null;
  pagamentoContestacao: string | null;
  comprovanteUrl: string | null;
  comprovanteFilename: string | null;
  previsaoPagamento: string | null;
  etapa: string;
};

const dateLabel = (value: string | null) =>
  value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("pt-BR") : "A definir";

export function HomologacaoPaymentPanel({
  projectId,
  invalidateKey,
}: {
  projectId: number;
  invalidateKey: unknown[];
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [type, setType] = useState<(typeof EXTRA_TYPES)[number]>(EXTRA_TYPES[0]);
  const [serviceDate, setServiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [amount, setAmount] = useState("");
  const [receipt, setReceipt] = useState<File | null>(null);

  const queryKey = ["internal-homologacao-payment", projectId];
  const { data, isLoading, isError } = useQuery<AdminPaymentData>({
    queryKey,
    queryFn: () => api.get<AdminPaymentData>(`/internal/projects/${projectId}/homologacao-payment`),
  });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey }),
      queryClient.invalidateQueries({ queryKey: invalidateKey }),
      queryClient.invalidateQueries({ queryKey: ["internal-projects"] }),
    ]);
  };

  const addExtra = useMutation({
    mutationFn: () => api.post(`/internal/projects/${projectId}/homologacao-extra-services`, {
      tipo: type,
      data: serviceDate,
      valor: Number(amount),
    }),
    onSuccess: async () => {
      setAmount("");
      toast({ title: "Serviço extra adicionado" });
      await refresh();
    },
    onError: (error: Error) => toast({ title: "Não foi possível adicionar", description: error.message, variant: "destructive" }),
  });

  const registerPayment = useMutation({
    mutationFn: async () => {
      if (!receipt) throw new Error("Anexe o comprovante do pagamento.");
      const form = new FormData();
      form.append("file", receipt);
      const response = await fetch(`/api/internal/projects/${projectId}/homologacao-payment`, {
        method: "POST",
        credentials: "include",
        body: form,
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.message ?? "Não foi possível registrar o pagamento");
      }
      return response.json();
    },
    onSuccess: async () => {
      setReceipt(null);
      toast({ title: "Pagamento registrado", description: "O grupo do técnico foi avisado para revisar e confirmar." });
      await refresh();
    },
    onError: (error: Error) => toast({ title: "Não foi possível registrar o pagamento", description: error.message, variant: "destructive" }),
  });

  return (
    <div className="mt-5 border-t border-white/5 pt-4">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-medium text-foreground">
        <Wallet className="h-4 w-4 text-primary" /> Pagamento do técnico
      </h3>
      {isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
      ) : isError || !data ? (
        <p role="alert" className="text-xs text-destructive">Não foi possível carregar os serviços extras e o pagamento.</p>
      ) : (
        <>
          <div className="grid gap-3 rounded-xl bg-background/50 p-4 sm:grid-cols-3">
            <div>
              <p className="text-[11px] text-muted-foreground">Previsão de pagamento</p>
              <p className="mt-1 text-sm text-foreground">{dateLabel(data.previsaoPagamento)}</p>
            </div>
            <div>
              <p className="text-[11px] text-muted-foreground">Serviços extras</p>
              <p className="mt-1 text-sm text-foreground">{formatBRL(data.extraTotal)}</p>
            </div>
            <div>
              <p className="text-[11px] text-muted-foreground">Total a pagar</p>
              <p className="mt-1 text-sm font-semibold text-foreground">{formatBRL(data.total)}</p>
            </div>
          </div>

          {data.extras.length > 0 && (
            <div className="mt-3 space-y-2">
              {data.extras.map((extra) => (
                <div key={extra.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/5 px-3 py-2 text-xs">
                  <span className="text-foreground">{extra.tipo} · {dateLabel(extra.data)}</span>
                  <span className="text-muted-foreground">{formatBRL(extra.valor)} · {extra.status}</span>
                </div>
              ))}
            </div>
          )}

          {data.pagamentoContestacao && (
            <div className="mt-3 rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-200">
              Contestação do técnico: {data.pagamentoContestacao}
            </div>
          )}

          {data.comprovanteUrl && (
            <a
              href={data.comprovanteUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-flex items-center gap-1 text-xs text-primary hover:underline"
            >
              <ExternalLink className="h-3 w-3" /> {data.comprovanteFilename ?? "Abrir comprovante"}
            </a>
          )}

          <div className="mt-4 rounded-xl border border-white/5 p-4">
            <p className="mb-3 text-xs font-medium text-foreground">Adicionar serviço extra</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                Tipo
                <select
                  value={type}
                  onChange={(event) => setType(event.target.value as (typeof EXTRA_TYPES)[number])}
                  className="h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                >
                  {EXTRA_TYPES.map((extraType) => <option key={extraType}>{extraType}</option>)}
                </select>
              </label>
              <div>
                <Label className="text-[11px] text-muted-foreground">Data</Label>
                <Input type="date" value={serviceDate} onChange={(event) => setServiceDate(event.target.value)} className="mt-1" />
              </div>
              <div>
                <Label className="text-[11px] text-muted-foreground">Valor (R$)</Label>
                <Input type="number" min="0.01" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} className="mt-1" />
              </div>
            </div>
            <Button
              className="mt-3"
              size="sm"
              disabled={addExtra.isPending || data.pagamentoStatus !== "pendente" || !serviceDate || Number(amount) <= 0}
              onClick={() => addExtra.mutate()}
            >
              {addExtra.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Incluir no total
            </Button>
          </div>

          <div className="mt-4 flex flex-col gap-3 rounded-xl border border-white/5 p-4 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1">
              <Label className="text-xs text-muted-foreground">Comprovante de pagamento · PDF, JPG ou PNG, até 10 MB</Label>
              <Input
                type="file"
                accept="application/pdf,image/jpeg,image/png"
                onChange={(event) => setReceipt(event.target.files?.[0] ?? null)}
                className="mt-1"
              />
            </div>
            <Button
              size="sm"
              disabled={!receipt || registerPayment.isPending || data.etapa !== "pagamento" || data.pagamentoStatus === "aguardando_confirmacao" || data.pagamentoStatus === "confirmado"}
              onClick={() => registerPayment.mutate()}
            >
              {registerPayment.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              Registrar pagamento
            </Button>
          </div>

          <p className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground">
            {data.pagamentoStatus === "confirmado" ? (
              <><CheckCircle2 className="h-3 w-3 text-green-400" /> Técnico confirmou o pagamento.</>
            ) : data.pagamentoStatus === "aguardando_confirmacao" ? (
              <><Clock className="h-3 w-3 text-amber-300" /> Comprovante enviado; aguardando revisão do técnico.</>
            ) : data.pagamentoStatus === "contestado" ? (
              <><Clock className="h-3 w-3 text-amber-300" /> O pagamento foi contestado e o projeto está em Pendências.</>
            ) : data.etapa !== "pagamento" ? (
              <>O registro será liberado quando o projeto chegar à etapa Pagamento.</>
            ) : (
              <>O grupo do técnico será avisado após o envio do comprovante.</>
            )}
          </p>
        </>
      )}
    </div>
  );
}
