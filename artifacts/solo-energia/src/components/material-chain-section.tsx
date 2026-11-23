import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Circle, PackageSearch, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import {
  api,
  formatBRL,
  PURCHASE_STATUS_LABELS,
  type MaterialChain,
  type ServiceItem,
  type Supplier,
} from "@/lib/internal-api";

/**
 * Cadeia Visita Técnica → lista → cotação → compra → entrega/retirada →
 * liberação. Aparece na visita e no serviço de execução ligado a ela.
 */
export function MaterialChainSection({ service }: { service: ServiceItem }) {
  const key = ["internal-material-chain", service.id];
  const { data: chain } = useQuery<MaterialChain | null>({
    queryKey: key,
    queryFn: () => api.get<MaterialChain | null>(`/internal/services/${service.id}/materials-chain`),
  });
  const { data: suppliers } = useQuery<Supplier[]>({
    queryKey: ["internal-suppliers"],
    queryFn: () => api.get<Supplier[]>("/internal/suppliers"),
  });
  const [supplierId, setSupplierId] = useState("");
  const [entregaTipo, setEntregaTipo] = useState("entrega");
  const [valor, setValor] = useState("");
  const [draft, setDraft] = useState({ descricao: "", quantidade: "1", unidade: "un" });
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: key });
    queryClient.invalidateQueries({ queryKey: ["internal-purchases"] });
    queryClient.invalidateQueries({ queryKey: ["internal-services"] });
  };

  const isVisit = service.execucaoServicoId != null;
  const quote = useMutation({
    mutationFn: () =>
      api.post(`/internal/services/${service.id}/materials/quotation`, {
        supplierId: Number(supplierId),
        entregaTipo,
        valorCotacao: valor ? Number(valor) : null,
      }),
    onSuccess: () => {
      refresh();
      toast({ title: "Cotação criada a partir da lista" });
    },
    onError: (err: Error) => toast({ title: "Erro ao cotar", description: err.message, variant: "destructive" }),
  });
  const saveItems = useMutation({
    mutationFn: (items: { descricao: string; quantidade: number; unidade: string }[]) =>
      api.put(`/internal/services/${service.id}/materials`, { items }),
    onSuccess: () => {
      setDraft({ descricao: "", quantidade: "1", unidade: "un" });
      refresh();
    },
    onError: (err: Error) => toast({ title: "Erro ao salvar lista", description: err.message, variant: "destructive" }),
  });

  if (!chain && !isVisit) return null;
  const items = chain?.items ?? [];
  // Visita edita só a própria lista; o serviço de execução mostra o agregado.
  const shownItems = isVisit ? chain?.ownItems ?? [] : items;
  const editable = isVisit && !chain?.listaTravada;
  const toPayload = (list: typeof items) =>
    list.map((i) => ({ descricao: i.descricao, quantidade: i.quantidade, unidade: i.unidade }));
  const canQuote = chain && chain.steps[0].done && items.length > 0 && chain.purchases.length === 0;

  return (
    <div className="bg-background/50 rounded-xl p-4 space-y-3" data-testid="section-material-chain">
      <Label className="text-xs flex items-center gap-1.5">
        <PackageSearch className="w-3.5 h-3.5" /> Visita técnica → materiais → liberação
      </Label>
      {chain && (
        <ol className="space-y-1">
          {chain.steps.map((s) => (
            <li key={s.key} className={`flex items-center gap-2 text-xs ${s.done ? "text-primary" : "text-muted-foreground"}`}>
              {s.done ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Circle className="w-3.5 h-3.5" />} {s.label}
            </li>
          ))}
        </ol>
      )}
      {chain && (
        <p className={`text-xs ${chain.liberado ? "text-primary" : "text-amber-500"}`}>
          {chain.liberado ? "Serviço liberado para execução." : `Execução bloqueada: ${chain.motivo}`}
        </p>
      )}

      <div className="space-y-1">
        {shownItems.map((i) => (
          <div key={i.id} className="flex items-center gap-2 text-sm">
            <span className="flex-1">{i.quantidade} {i.unidade} — {i.descricao}</span>
            {editable && (
              <button
                className="text-muted-foreground hover:text-destructive"
                onClick={() => saveItems.mutate(toPayload(shownItems.filter((x) => x.id !== i.id)))}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ))}
        {shownItems.length === 0 && <p className="text-xs text-muted-foreground">Nenhum material levantado.</p>}
      </div>
      {isVisit && chain?.listaTravada && (
        <p className="text-[11px] text-muted-foreground">Lista congelada: já virou cotação/compra. Remova a cotação para revisar.</p>
      )}
      {editable && (
        <div className="flex gap-2">
          <Input className="h-8 text-sm flex-1" placeholder="Material" value={draft.descricao}
            onChange={(e) => setDraft((d) => ({ ...d, descricao: e.target.value }))} />
          <Input className="h-8 text-sm w-20" type="number" value={draft.quantidade}
            onChange={(e) => setDraft((d) => ({ ...d, quantidade: e.target.value }))} />
          <Input className="h-8 text-sm w-16" value={draft.unidade}
            onChange={(e) => setDraft((d) => ({ ...d, unidade: e.target.value }))} />
          <Button size="sm" variant="secondary" className="h-8"
            disabled={!draft.descricao.trim() || !(Number(draft.quantidade) > 0) || saveItems.isPending}
            onClick={() => saveItems.mutate([
              ...toPayload(shownItems),
              { descricao: draft.descricao.trim(), quantidade: Number(draft.quantidade), unidade: draft.unidade.trim() || "un" },
            ])}>
            <Plus className="w-3.5 h-3.5" />
          </Button>
        </div>
      )}

      {chain && chain.purchases.length > 0 && (
        <div className="space-y-1 border-t border-white/5 pt-2">
          {chain.purchases.map((p) => (
            <p key={p.id} className="text-xs text-muted-foreground">
              {p.supplierName} · {PURCHASE_STATUS_LABELS[p.status]} · {p.entregaTipo === "retirada" ? "retirada na loja" : "entrega"}
              {p.valor != null ? ` · ${formatBRL(p.valor)}` : p.valorCotacao != null ? ` · cotação ${formatBRL(p.valorCotacao)}` : ""}
            </p>
          ))}
          <p className="text-[11px] text-muted-foreground">Registre compra, logística e recebimento no bloco Compras e Logística do projeto.</p>
        </div>
      )}

      {canQuote && (
        <div className="flex flex-wrap gap-2 border-t border-white/5 pt-2" data-testid="form-quote-from-visit">
          <Select value={supplierId} onValueChange={setSupplierId}>
            <SelectTrigger className="h-8 w-52"><SelectValue placeholder="Fornecedor..." /></SelectTrigger>
            <SelectContent>
              {(suppliers ?? []).map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={entregaTipo} onValueChange={setEntregaTipo}>
            <SelectTrigger className="h-8 w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="entrega">Entrega no local</SelectItem>
              <SelectItem value="retirada">Retirada na loja</SelectItem>
            </SelectContent>
          </Select>
          <Input className="h-8 w-28" type="number" placeholder="Cotação R$" value={valor} onChange={(e) => setValor(e.target.value)} />
          <Button size="sm" className="h-8" disabled={!supplierId || quote.isPending} onClick={() => quote.mutate()}>
            Gerar cotação da lista
          </Button>
        </div>
      )}
    </div>
  );
}
