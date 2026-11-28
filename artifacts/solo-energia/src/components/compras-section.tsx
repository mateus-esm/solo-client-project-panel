import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, ShoppingCart, Truck, PackageCheck, MessageCircle, Upload, FileText, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DialogDescription } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { NotificarWhatsApp } from "@/components/notificar-whatsapp";
import {
  api,
  formatBRL,
  SUPPLIER_TIPO_LABELS,
  PURCHASE_STATUS_LABELS,
  type Supplier,
  type Purchase,
} from "@/lib/internal-api";

const fmtDate = (v: string | null) =>
  v ? new Date(`${v}T00:00:00`).toLocaleDateString("pt-BR") : null;

// ─── Nova compra / cotação ────────────────────────────────────────────────────

function NewPurchaseDialog({
  projectId,
  open,
  onOpenChange,
  invalidateKeys,
}: {
  projectId: number;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  invalidateKeys: unknown[][];
}) {
  const { data: suppliers } = useQuery<Supplier[]>({
    queryKey: ["internal-suppliers"],
    queryFn: () => api.get<Supplier[]>("/internal/suppliers"),
  });
  const [form, setForm] = useState({
    supplierId: "",
    descricao: "",
    valorCotacao: "",
    observacoes: "",
  });
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const createMutation = useMutation({
    mutationFn: () =>
      api.post<Purchase>(`/internal/projects/${projectId}/purchases`, {
        supplierId: Number(form.supplierId),
        descricao: form.descricao.trim(),
        valorCotacao: form.valorCotacao ? Number(form.valorCotacao) : null,
        observacoes: form.observacoes.trim() || null,
      }),
    onSuccess: () => {
      invalidateKeys.forEach((key) => queryClient.invalidateQueries({ queryKey: key }));
      toast({ title: "Cotação registrada" });
      setForm({ supplierId: "", descricao: "", valorCotacao: "", observacoes: "" });
      onOpenChange(false);
    },
    onError: (err: Error) =>
      toast({ title: "Erro ao registrar", description: err.message, variant: "destructive" }),
  });

  const selected = (suppliers ?? []).find((s) => String(s.id) === form.supplierId);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="text-base">Nova cotação / compra</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label className="text-xs">Fornecedor *</Label>
            <Select value={form.supplierId} onValueChange={(v) => setForm((f) => ({ ...f, supplierId: v }))}>
              <SelectTrigger className="h-9">
                <SelectValue placeholder="Selecionar fornecedor..." />
              </SelectTrigger>
              <SelectContent>
                {(suppliers ?? []).map((s) => (
                  <SelectItem key={s.id} value={String(s.id)}>
                    {s.name} — {SUPPLIER_TIPO_LABELS[s.tipo]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {(suppliers ?? []).length === 0 && (
              <p className="text-[11px] text-muted-foreground mt-1">
                Nenhum fornecedor cadastrado — cadastre em Fornecedores no menu lateral.
              </p>
            )}
            {selected && (
              <p className="text-[11px] text-primary/90 mt-1">
                {selected.tipo === "equipamentos"
                  ? "Compra de equipamentos: o valor alimenta o capex do projeto."
                  : "Materiais avulsos: o valor alimenta o custo de materiais do projeto."}
              </p>
            )}
          </div>
          <div>
            <Label className="text-xs">Descrição *</Label>
            <Input
              value={form.descricao}
              onChange={(e) => setForm((f) => ({ ...f, descricao: e.target.value }))}
              placeholder="Ex.: Kit 8.5 kWp — painéis + inversor"
              className="h-9"
            />
          </div>
          <div>
            <Label className="text-xs">Valor da cotação (R$)</Label>
            <Input
              type="number"
              value={form.valorCotacao}
              onChange={(e) => setForm((f) => ({ ...f, valorCotacao: e.target.value }))}
              className="h-9"
            />
            <p className="text-[11px] text-muted-foreground mt-1">
              Se ficar vazio, será usado automaticamente o valor sistema_valor do CRM, quando existir.
            </p>
          </div>
          <div>
            <Label className="text-xs">Observações</Label>
            <Input
              value={form.observacoes}
              onChange={(e) => setForm((f) => ({ ...f, observacoes: e.target.value }))}
              className="h-9"
            />
          </div>
          <Button
            className="w-full"
            disabled={!form.supplierId || !form.descricao.trim() || createMutation.isPending}
            onClick={() => createMutation.mutate()}
          >
            {createMutation.isPending ? "Registrando..." : "Registrar cotação"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── Ações por status (comprar / logística / recebimento) ────────────────────

type ActionKind = "comprar" | "logistica" | "receber";

function PurchaseActionDialog({
  purchase,
  action,
  onClose,
  onPurchased,
  invalidateKeys,
}: {
  purchase: Purchase;
  action: ActionKind;
  onClose: () => void;
  onPurchased: (purchase: Purchase) => void;
  invalidateKeys: unknown[][];
}) {
  const [form, setForm] = useState<Record<string, string>>((): Record<string, string> =>
    action === "comprar"
      ? {
          valor: purchase.valor != null ? String(purchase.valor) : purchase.valorCotacao != null ? String(purchase.valorCotacao) : "",
          dataCompra: purchase.dataCompra ?? "",
          numeroNfe: purchase.numeroNfe ?? "",
          formaPagamento: purchase.formaPagamento ?? "",
        }
      : action === "logistica"
        ? {
            transportadora: purchase.transportadora ?? "",
            codigoRastreio: purchase.codigoRastreio ?? "",
            previsaoEntrega: purchase.previsaoEntrega ?? "",
            entregaTipo: purchase.entregaTipo ?? "entrega",
          }
        : {
            dataRecebimento: purchase.dataRecebimento ?? "",
            recebidoPor: purchase.recebidoPor ?? "",
          },
  );
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const titles: Record<ActionKind, string> = {
    comprar: "Registrar compra",
    logistica: "Programar logística",
    receber: "Confirmar recebimento",
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> =
        action === "comprar"
          ? {
              status: "comprada",
              valor: form.valor ? Number(form.valor) : null,
              dataCompra: form.dataCompra || null,
              numeroNfe: form.numeroNfe || null,
              formaPagamento: form.formaPagamento || null,
            }
          : action === "logistica"
            ? {
                status: "logistica_programada",
                entregaTipo: form.entregaTipo === "retirada" ? "retirada" : "entrega",
                transportadora: form.entregaTipo === "retirada" ? form.transportadora || "Retirada na loja" : form.transportadora || null,
                codigoRastreio: form.codigoRastreio || null,
                previsaoEntrega: form.previsaoEntrega || null,
              }
            : {
                status: "recebida",
                dataRecebimento: form.dataRecebimento || null,
                recebidoPor: form.recebidoPor || null,
              };
      return api.patch<Purchase>(`/internal/purchases/${purchase.id}`, body);
    },
    onSuccess: () => {
      invalidateKeys.forEach((key) => queryClient.invalidateQueries({ queryKey: key }));
      toast({ title: titles[action] + " — ok" });
      if (action === "comprar") onPurchased(purchase);
      else onClose();
    },
    onError: (err: Error) =>
      toast({ title: "Erro ao salvar", description: err.message, variant: "destructive" }),
  });

  const fields: { key: string; label: string; type?: string; required?: boolean }[] =
    action === "comprar"
      ? [
          { key: "valor", label: "Valor da compra (R$) *", type: "number", required: true },
          { key: "dataCompra", label: "Data da compra", type: "date" },
          { key: "numeroNfe", label: "Número da NF-e" },
          { key: "formaPagamento", label: "Forma de pagamento" },
        ]
      : action === "logistica"
        ? [
            { key: "transportadora", label: form.entregaTipo === "retirada" ? "Local de retirada" : "Transportadora *", required: form.entregaTipo !== "retirada" },
            { key: "codigoRastreio", label: "Código de rastreio" },
            { key: "previsaoEntrega", label: "Previsão de entrega", type: "date" },
          ]
        : [
            { key: "dataRecebimento", label: "Data de recebimento *", type: "date", required: true },
            { key: "recebidoPor", label: "Recebido por" },
          ];

  const missingRequired = fields.some((f) => f.required && !form[f.key]?.trim());

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-base">{titles[action]}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            {purchase.descricao} · {purchase.supplierName}
          </p>
          {action === "logistica" && (
            <div>
              <Label className="text-xs">Tipo</Label>
              <Select value={form.entregaTipo ?? "entrega"} onValueChange={(v) => setForm((s) => ({ ...s, entregaTipo: v }))}>
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="entrega">Entrega no local</SelectItem>
                  <SelectItem value="retirada">Retirada na loja</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {fields.map((f) => (
            <div key={f.key}>
              <Label className="text-xs">{f.label}</Label>
              <Input
                type={f.type ?? "text"}
                value={form[f.key] ?? ""}
                onChange={(e) => setForm((s) => ({ ...s, [f.key]: e.target.value }))}
                className="h-9"
              />
            </div>
          ))}
          <Button
            className="w-full"
            disabled={missingRequired || saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            {saveMutation.isPending ? "Salvando..." : "Salvar"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function NotifySupplierDialog({
  purchase,
  mode,
  onClose,
  invalidateKeys,
}: {
  purchase: Purchase;
  mode: "quote" | "order";
  onClose: () => void;
  invalidateKeys: unknown[][];
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [messageDraft, setMessageDraft] = useState("");
  const previewKey = ["supplier-order-preview", purchase.id, mode];
  const { data, isLoading, error } = useQuery<{
    supplierName: string;
    supplierPhone: string | null;
    message: string;
    notifiedAt: string | null;
    quoteRequestedAt: string | null;
  }>({
    queryKey: previewKey,
    queryFn: () => api.get<{
      supplierName: string;
      supplierPhone: string | null;
      message: string;
      notifiedAt: string | null;
      quoteRequestedAt: string | null;
    }>(`/internal/purchases/${purchase.id}/supplier-order-preview?mode=${mode}`),
  });
  useEffect(() => {
    if (data?.message) setMessageDraft(data.message);
  }, [data?.message]);

  const sendMutation = useMutation({
    mutationFn: () => api.post<{ sent: boolean; alreadySent: boolean }>(
      `/internal/purchases/${purchase.id}/notify-supplier`,
      { mode, ...(mode === "quote" ? { message: messageDraft.trim() } : {}) },
    ),
    onSuccess: () => {
      invalidateKeys.forEach((key) => queryClient.invalidateQueries({ queryKey: key }));
      toast({ title: mode === "quote" ? "Solicitação de cotação enviada" : "Pedido enviado ao fornecedor" });
      onClose();
    },
    onError: (err: Error) =>
      toast({ title: "Não foi possível enviar", description: err.message, variant: "destructive" }),
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-base">
            {mode === "quote" ? "Solicitar cotação ao fornecedor" : "Confirmar pedido ao fornecedor"}
          </DialogTitle>
          <DialogDescription>
            Confira os dados antes de enviar pelo WhatsApp. A mensagem inclui informações pessoais do cliente.
          </DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Preparando mensagem…</p>
        ) : error ? (
          <p className="text-sm text-destructive">{(error as Error).message}</p>
        ) : (
          <>
            <div className="rounded-lg border border-white/10 bg-background/60 p-3 text-xs">
              <p className="font-medium">{data?.supplierName}</p>
              <p className="text-muted-foreground">{data?.supplierPhone || "Fornecedor sem telefone cadastrado"}</p>
            </div>
            {mode === "quote" ? (
              <div className="space-y-1.5">
                <Label htmlFor="supplier-quote-message" className="text-xs">Mensagem da cotação — edite antes de enviar</Label>
                <Textarea
                  id="supplier-quote-message"
                  value={messageDraft}
                  onChange={(event) => setMessageDraft(event.target.value)}
                  maxLength={8000}
                  className="min-h-64 max-h-96 overflow-y-auto text-xs font-sans"
                />
              </div>
            ) : (
              <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-background p-3 text-xs font-sans">
                {data?.message}
              </pre>
            )}
            {mode === "order" && data?.notifiedAt && (
              <p className="text-xs text-primary">Este fornecedor já foi avisado sobre esta compra.</p>
            )}
            {mode === "quote" && data?.quoteRequestedAt && (
              <p className="text-xs text-primary">Uma solicitação já foi enviada. Você pode enviar novamente se precisar atualizar a cotação.</p>
            )}
            <Button
              className="w-full"
              disabled={!data?.supplierPhone || (mode === "order" && Boolean(data?.notifiedAt)) || (mode === "quote" && !messageDraft.trim()) || sendMutation.isPending}
              onClick={() => sendMutation.mutate()}
            >
              <MessageCircle className="mr-2 h-4 w-4" />
              {sendMutation.isPending
                ? "Enviando…"
                : mode === "quote"
                  ? "Confirmar e pedir cotação pelo WhatsApp"
                  : "Confirmar e enviar WhatsApp"}
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PurchaseInvoiceActions({
  purchase,
  invalidateKeys,
}: {
  purchase: Purchase;
  invalidateKeys: unknown[][];
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  async function uploadInvoice(file: File) {
    setUploading(true);
    try {
      const { uploadURL, objectPath } = await api.post<{ uploadURL: string; objectPath: string }>(
        `/internal/purchases/${purchase.id}/invoice/upload-url`,
        { name: file.name, contentType: file.type, size: file.size },
      );
      const stored = await fetch(uploadURL, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!stored.ok) throw new Error("O arquivo não foi enviado ao armazenamento.");
      await api.post(`/internal/purchases/${purchase.id}/invoice`, {
        objectPath,
        name: file.name,
      });
      invalidateKeys.forEach((key) => queryClient.invalidateQueries({ queryKey: key }));
      toast({ title: "NF vinculada à compra e disponível no Portal do Cliente" });
    } catch (err) {
      toast({
        title: "Não foi possível anexar a NF",
        description: err instanceof Error ? err.message : "Tente novamente.",
        variant: "destructive",
      });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
        className="hidden"
        aria-label={`Selecionar NF para ${purchase.descricao}`}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          if (file.size > 10 * 1024 * 1024) {
            toast({ title: "Arquivo muito grande", description: "O limite é 10 MB.", variant: "destructive" });
            event.target.value = "";
            return;
          }
          if (!["application/pdf", "image/jpeg", "image/png", "image/jpg"].includes(file.type)) {
            toast({ title: "Formato não permitido", description: "Envie um PDF, JPG ou PNG.", variant: "destructive" });
            event.target.value = "";
            return;
          }
          if (purchase.invoiceDocument && !window.confirm("Substituir a NF já vinculada a esta compra?")) {
            event.target.value = "";
            return;
          }
          void uploadInvoice(file);
        }}
      />
      <Button
        size="sm"
        variant={purchase.invoiceDocument ? "outline" : "secondary"}
        className="h-7 text-xs"
        disabled={uploading}
        onClick={() => fileRef.current?.click()}
      >
        <Upload className="w-3 h-3 mr-1" />
        {uploading ? "Enviando NF…" : purchase.invoiceDocument ? "Substituir NF" : "Anexar NF do produto"}
      </Button>
    </>
  );
}

// ─── Seção principal ──────────────────────────────────────────────────────────

export function ComprasSection({
  projectId,
  invalidateKeys,
}: {
  projectId: number;
  invalidateKeys: unknown[][];
}) {
  const purchasesKey = ["internal-purchases", projectId];
  const allKeys = [...invalidateKeys, purchasesKey];
  const { data: purchases } = useQuery<Purchase[]>({
    queryKey: purchasesKey,
    queryFn: () => api.get<Purchase[]>(`/internal/projects/${projectId}/purchases`),
  });
  const [newOpen, setNewOpen] = useState(false);
  const [action, setAction] = useState<{ purchase: Purchase; kind: ActionKind } | null>(null);
  const [notifyPurchase, setNotifyPurchase] = useState<Purchase | null>(null);
  const [quotePurchase, setQuotePurchase] = useState<Purchase | null>(null);
  const [notifyInvoicePurchaseId, setNotifyInvoicePurchaseId] = useState<number | null>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.del(`/internal/purchases/${id}`),
    onSuccess: () => allKeys.forEach((key) => queryClient.invalidateQueries({ queryKey: key })),
    onError: (err: Error) =>
      toast({ title: "Erro ao remover", description: err.message, variant: "destructive" }),
  });

  const list = purchases ?? [];
  const efetivadas = list.filter((p) => p.status !== "cotacao");
  const capexTotal = efetivadas.filter((p) => p.categoria === "equipamentos").reduce((a, p) => a + (p.valor ?? 0), 0);
  const materiaisTotal = efetivadas.filter((p) => p.categoria === "materiais").reduce((a, p) => a + (p.valor ?? 0), 0);
  const pendenteLogistica = efetivadas.filter((p) => p.status === "comprada").length;

  const statusBadge = (p: Purchase) => {
    const cls =
      p.status === "recebida"
        ? "bg-primary/15 text-primary"
        : p.status === "cotacao"
          ? "bg-white/5 text-muted-foreground"
          : "bg-amber-500/15 text-amber-400";
    return <span className={`text-[10px] rounded-full px-2 py-0.5 ${cls}`}>{PURCHASE_STATUS_LABELS[p.status]}</span>;
  };

  return (
    <div className="bg-card border border-white/5 rounded-3xl p-6 mb-6">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-sm font-medium text-foreground flex items-center gap-2">
          <ShoppingCart className="w-4 h-4 text-primary" /> Compras e Logística
        </h2>
        <Button variant="outline" size="sm" onClick={() => setNewOpen(true)}>
          <Plus className="w-3.5 h-3.5 mr-1" /> Nova cotação
        </Button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-4">
        <div className="bg-background/50 rounded-xl px-4 py-3">
          <p className="text-xs text-muted-foreground">Equipamentos (capex)</p>
          <p className="text-sm text-foreground font-medium">{formatBRL(capexTotal || null)}</p>
        </div>
        <div className="bg-background/50 rounded-xl px-4 py-3">
          <p className="text-xs text-muted-foreground">Outros materiais</p>
          <p className="text-sm text-foreground font-medium">{formatBRL(materiaisTotal || null)}</p>
        </div>
        <div className="bg-background/50 rounded-xl px-4 py-3 col-span-2 md:col-span-1">
          <p className="text-xs text-muted-foreground">Logística pendente</p>
          <p className="text-sm text-foreground font-medium">
            {pendenteLogistica === 0 ? "Em dia" : `${pendenteLogistica} compra(s)`}
          </p>
        </div>
      </div>

      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground border border-dashed border-white/10 rounded-2xl p-4 text-center">
          Nenhuma cotação ou compra registrada. A Pré-execução só é liberada com compras e logística registradas.
        </p>
      ) : (
        <div className="space-y-2">
          {list.map((p) => (
            <div key={p.id} className="bg-background/50 rounded-xl px-4 py-3 group">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm text-foreground">{p.descricao}</p>
                    {statusBadge(p)}
                    {p.serviceId != null && (
                      <span className="text-[10px] rounded-full px-2 py-0.5 bg-primary/10 text-primary">
                        Materiais da visita · serviço #{p.serviceId}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {p.supplierName} · {SUPPLIER_TIPO_LABELS[p.categoria]}
                    {p.valor != null
                      ? ` · ${formatBRL(p.valor)}`
                      : p.valorCotacao != null
                        ? ` · cotação ${formatBRL(p.valorCotacao)}`
                        : ""}
                  </p>
                  {(p.transportadora || p.previsaoEntrega) && (
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      <Truck className="w-3 h-3 inline mr-1" />
                      {[p.transportadora, p.codigoRastreio, fmtDate(p.previsaoEntrega) && `entrega ${fmtDate(p.previsaoEntrega)}`]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  )}
                  {p.dataRecebimento && (
                    <p className="text-[11px] text-primary/90 mt-0.5">
                      <PackageCheck className="w-3 h-3 inline mr-1" />
                      Recebida em {fmtDate(p.dataRecebimento)}
                      {p.recebidoPor ? ` por ${p.recebidoPor}` : ""}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2 max-w-[60%] shrink-0">
                  {p.status === "cotacao" && (
                    <>
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setQuotePurchase(p)}>
                        <MessageCircle className="w-3 h-3 mr-1" /> Pedir cotação
                      </Button>
                      <Button size="sm" variant="secondary" className="h-7 text-xs" onClick={() => setAction({ purchase: p, kind: "comprar" })}>
                        Registrar compra
                      </Button>
                    </>
                  )}
                  {p.status === "comprada" && (
                    <>
                      {!p.supplierNotifiedAt && (
                        <Button size="sm" variant="secondary" className="h-7 text-xs" onClick={() => setNotifyPurchase(p)}>
                          <MessageCircle className="w-3 h-3 mr-1" /> Avisar fornecedor
                        </Button>
                      )}
                      <Button size="sm" variant="secondary" className="h-7 text-xs" onClick={() => setAction({ purchase: p, kind: "logistica" })}>
                        Programar logística
                      </Button>
                    </>
                  )}
                  {p.supplierNotifiedAt && <span className="text-[10px] text-primary">Fornecedor avisado</span>}
                  {p.status === "logistica_programada" && (
                    <Button size="sm" variant="secondary" className="h-7 text-xs" onClick={() => setAction({ purchase: p, kind: "receber" })}>
                      Confirmar recebimento
                    </Button>
                  )}
                  <PurchaseInvoiceActions purchase={p} invalidateKeys={allKeys} />
                  {p.invoiceDocument?.fileUrl && (
                    <a
                      href={p.invoiceDocument.fileUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center rounded-md border border-white/10 px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
                    >
                      <FileText className="w-3 h-3 mr-1" /> Ver NF <ExternalLink className="w-3 h-3 ml-1" />
                    </a>
                  )}
                  <button
                    className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive transition-opacity"
                    onClick={() => deleteMutation.mutate(p.id)}
                    title="Remover"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              {p.invoiceDocument && (
                <div className="mt-3 border-t border-white/5 pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-primary">NF vinculada · visível em Documentos → Notas Fiscais no portal</span>
                    {notifyInvoicePurchaseId === p.id ? (
                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setNotifyInvoicePurchaseId(null)}>
                        Fechar
                      </Button>
                    ) : (
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setNotifyInvoicePurchaseId(p.id)}>
                        <MessageCircle className="w-3 h-3 mr-1" /> Avisar cliente no grupo do projeto
                      </Button>
                    )}
                  </div>
                  {notifyInvoicePurchaseId === p.id && (
                    <div className="mt-3">
                      <p className="text-xs text-muted-foreground mb-2">
                        Revise a mensagem e confirme o envio. Ela inclui o link do portal e o caminho para baixar a NF.
                      </p>
                      <NotificarWhatsApp
                        projectId={projectId}
                        initialTemplateCode="LOG-07"
                        initialDestinationId="grupo:cliente"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <NewPurchaseDialog projectId={projectId} open={newOpen} onOpenChange={setNewOpen} invalidateKeys={allKeys} />
      {action && (
        <PurchaseActionDialog
          purchase={action.purchase}
          action={action.kind}
          onClose={() => setAction(null)}
          onPurchased={(purchase) => { setAction(null); setNotifyPurchase(purchase); }}
          invalidateKeys={allKeys}
        />
      )}
      {notifyPurchase && (
        <NotifySupplierDialog
          purchase={notifyPurchase}
          mode="order"
          onClose={() => setNotifyPurchase(null)}
          invalidateKeys={allKeys}
        />
      )}
      {quotePurchase && (
        <NotifySupplierDialog
          purchase={quotePurchase}
          mode="quote"
          onClose={() => setQuotePurchase(null)}
          invalidateKeys={allKeys}
        />
      )}
    </div>
  );
}
