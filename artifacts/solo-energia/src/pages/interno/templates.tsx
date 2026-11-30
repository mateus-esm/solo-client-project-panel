/**
 * Biblioteca de templates de notificação — criar, editar e arquivar sem deploy.
 *
 * As variáveis não são cadastradas à mão: saem do próprio corpo. Escreveu
 * {{valor}} no texto, virou campo. Assim é impossível o formulário de envio
 * pedir algo que a mensagem não usa, ou a mensagem sair com um buraco que não
 * tinha onde preencher.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  MessageSquareText,
  Plus,
  Search,
  Trash2,
  Archive,
  ArchiveRestore,
  RotateCcw,
  Save,
  X,
  ExternalLink,
  KanbanSquare,
  Wrench,
  UserRound,
  FileCheck2,
  Upload,
  ScrollText,
  Eye,
  Loader2,
} from "lucide-react";
import { InternalLayout } from "@/components/internal-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  api,
  extrairChavesDoCorpo,
  renderTemplate,
  type AutoFillOption,
  type TemplateAction,
  type TemplateAdminPayload,
  type TemplateRow,
  type TemplateVar,
} from "@/lib/internal-api";

const SEM_AUTO = "__nenhum__";

const ACCESS_LINKS = [
  {
    title: "Pipeline admin",
    description: "Acompanhar e movimentar todos os projetos",
    href: "/interno/pipeline",
    icon: KanbanSquare,
  },
  {
    title: "App da instalação",
    description: "Área da equipe de execução",
    href: "/installer/",
    icon: Wrench,
  },
  {
    title: "Portal do cliente",
    description: "Login por código enviado por e-mail",
    href: "/login",
    icon: UserRound,
  },
  {
    title: "App de homologação",
    description: "Área dos técnicos de homologação",
    href: "/homologacao/login",
    icon: FileCheck2,
  },
] as const;

/** Só para o preview: valores de exemplo no lugar das variáveis. */
const EXEMPLO: Record<string, string> = {
  primeiroNome: "Mateus",
  nomeCliente: "Mateus Maia",
  potencia: "8,4 kWp",
  cidadeUf: "Fortaleza/CE",
  valorProjeto: "R$ 32.500,00",
  equipe: "Equipe SL01",
  concessionaria: "Enel",
  transportadora: "Braspress",
  codigoRastreio: "BR123456789",
  linkPortal: "https://portal.soloenergia.com.br",
  linkMonitoramento: "https://monitoramento.exemplo.com",
};

export default function TemplatesPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const queryKey = ["whatsapp-templates-admin"];

  const { data, isLoading } = useQuery<TemplateAdminPayload>({
    queryKey,
    queryFn: () => api.get<TemplateAdminPayload>("/internal/whatsapp/templates/admin"),
  });

  const [busca, setBusca] = useState("");
  const [editando, setEditando] = useState<TemplateRow | "novo" | null>(null);
  const [activeSection, setActiveSection] = useState<"notifications" | "contracts">("notifications");

  function invalidar() {
    queryClient.invalidateQueries({ queryKey });
    // O bloco de envio nos projetos consome a mesma biblioteca.
    queryClient.invalidateQueries({ queryKey: ["whatsapp-templates"] });
  }

  const arquivar = useMutation({
    mutationFn: (t: TemplateRow) =>
      api.patch(`/internal/whatsapp/templates/${t.id}`, { ativo: !t.ativo }),
    onSuccess: () => {
      invalidar();
      toast({ title: "Template atualizado" });
    },
    onError: (e: Error) => toast({ title: "Erro", description: e.message, variant: "destructive" }),
  });

  const excluir = useMutation({
    mutationFn: (id: number) => api.del(`/internal/whatsapp/templates/${id}`),
    onSuccess: () => {
      invalidar();
      toast({ title: "Template excluído" });
    },
    onError: (e: Error) => toast({ title: "Erro", description: e.message, variant: "destructive" }),
  });

  const restaurar = useMutation({
    mutationFn: () => api.post<{ restaurados: number }>("/internal/whatsapp/templates/restaurar-padrao", {}),
    onSuccess: (r) => {
      invalidar();
      toast({
        title: r.restaurados > 0 ? `${r.restaurados} template(s) restaurado(s)` : "Nada a restaurar",
        description:
          r.restaurados > 0
            ? "Os templates de fábrica que faltavam voltaram."
            : "Todos os templates de fábrica já estão na biblioteca.",
      });
    },
    onError: (e: Error) => toast({ title: "Erro", description: e.message, variant: "destructive" }),
  });

  const porCategoria = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    const filtrados = (data?.templates ?? []).filter(
      (t) =>
        !termo ||
        t.nome.toLowerCase().includes(termo) ||
        t.code.toLowerCase().includes(termo) ||
        t.categoria.toLowerCase().includes(termo) ||
        t.body.toLowerCase().includes(termo),
    );
    const mapa = new Map<string, TemplateRow[]>();
    for (const t of filtrados) {
      const lista = mapa.get(t.categoria) ?? [];
      lista.push(t);
      mapa.set(t.categoria, lista);
    }
    return [...mapa.entries()];
  }, [data, busca]);

  const total = data?.templates.length ?? 0;
  const ativos = (data?.templates ?? []).filter((t) => t.ativo).length;

  return (
    <InternalLayout>
      <div className="mb-6 flex flex-wrap gap-2 border-b border-white/10 pb-3" role="tablist" aria-label="Seções da Biblioteca">
        <Button
          type="button"
          role="tab"
          aria-selected={activeSection === "notifications"}
          aria-controls="notification-templates-panel"
          data-testid="tab-notification-templates"
          variant={activeSection === "notifications" ? "default" : "outline"}
          onClick={() => setActiveSection("notifications")}
        >
          <MessageSquareText className="mr-2 h-4 w-4" /> Notificações
        </Button>
        <Button
          type="button"
          role="tab"
          aria-selected={activeSection === "contracts"}
          aria-controls="contract-templates-panel"
          data-testid="tab-contract-templates"
          variant={activeSection === "contracts" ? "default" : "outline"}
          onClick={() => setActiveSection("contracts")}
        >
          <ScrollText className="mr-2 h-4 w-4" /> Contratos
        </Button>
      </div>
      {activeSection === "notifications" && <div role="tabpanel" id="notification-templates-panel" aria-labelledby="tab-notification-templates">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-display text-foreground flex items-center gap-2">
            <MessageSquareText className="w-5 h-5 text-primary" /> Templates de notificação
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {ativos} ativos de {total}. Editar aqui vale na hora, em todos os projetos.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => restaurar.mutate()} disabled={restaurar.isPending}>
            <RotateCcw className="w-4 h-4 mr-1.5" /> Restaurar padrão
          </Button>
          <Button onClick={() => setEditando("novo")}>
            <Plus className="w-4 h-4 mr-1.5" /> Novo template
          </Button>
        </div>
      </div>

      <section className="mb-7">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Acessos rápidos</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Atalhos para abrir cada área do Solo Energia
            </p>
          </div>
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground border border-white/10 rounded-full px-2.5 py-1">
            Biblioteca
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {ACCESS_LINKS.map(({ title, description, href, icon: Icon }) => (
            <a
              key={href}
              href={href}
              className="group bg-card border border-white/5 rounded-2xl p-4 hover:border-primary/30 hover:bg-primary/[0.04] transition-colors"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
                  <Icon className="w-4 h-4" />
                </div>
                <ExternalLink className="w-3.5 h-3.5 text-muted-foreground/50 group-hover:text-primary transition-colors" />
              </div>
              <p className="text-sm text-foreground mt-3">{title}</p>
              <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">{description}</p>
            </a>
          ))}
        </div>
      </section>

      <div className="relative mb-6">
        <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
        <Input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por nome, código, categoria ou texto…"
          className="h-11 pl-9"
        />
      </div>

      {isLoading && <div className="h-64 bg-card rounded-3xl border border-white/5 animate-pulse" />}

      <div className="space-y-6">
        {porCategoria.map(([categoria, lista]) => (
          <div key={categoria}>
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-2">
              {categoria}
            </p>
            <div className="space-y-2">
              {lista.map((t) => (
                <div
                  key={t.id}
                  className={
                    "bg-card border border-white/5 rounded-2xl px-4 py-3 flex items-start gap-3 " +
                    (t.ativo ? "" : "opacity-50")
                  }
                >
                  <div
                    className="min-w-0 flex-1 cursor-pointer"
                    onClick={() => setEditando(t)}
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[11px] text-primary">{t.code}</span>
                      <span className="text-sm text-foreground">{t.nome}</span>
                      {t.publico === "equipe" && (
                        <span className="text-[10px] rounded-full bg-white/5 text-muted-foreground px-2 py-0.5">
                          equipe
                        </span>
                      )}
                      {!t.ativo && (
                        <span className="text-[10px] rounded-full bg-amber-500/15 text-amber-400 px-2 py-0.5">
                          arquivado
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-0.5">{t.quandoUsar}</p>
                    <p className="text-[11px] text-muted-foreground/70 mt-1 line-clamp-2 whitespace-pre-wrap">
                      {t.body}
                    </p>
                    {t.vars.length > 0 && (
                      <p className="text-[10px] text-muted-foreground/60 mt-1">
                        Variáveis: {t.vars.map((v) => `{{${v.key}}}`).join(" ")}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      variant="ghost"
                      size="sm"
                      title={t.ativo ? "Arquivar" : "Reativar"}
                      onClick={() => arquivar.mutate(t)}
                    >
                      {t.ativo ? (
                        <Archive className="w-3.5 h-3.5" />
                      ) : (
                        <ArchiveRestore className="w-3.5 h-3.5" />
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      title="Excluir"
                      onClick={() => {
                        // Sem confirm(): diálogo do navegador trava a aba e o
                        // "Restaurar padrão" já cobre exclusão por engano.
                        excluir.mutate(t.id);
                      }}
                    >
                      <Trash2 className="w-3.5 h-3.5 text-red-400/70" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
        {!isLoading && porCategoria.length === 0 && (
          <p className="text-sm text-muted-foreground text-center py-12">
            Nenhum template encontrado.
          </p>
        )}
      </div>

      <EditorTemplate
        alvo={editando}
        categorias={data?.categorias ?? []}
        autoFills={data?.autoFills ?? []}
        onFechar={() => setEditando(null)}
        onSalvo={() => {
          invalidar();
          setEditando(null);
        }}
      />
      </div>}
      {activeSection === "contracts" && <div role="tabpanel" id="contract-templates-panel" aria-labelledby="tab-contract-templates"><ContractTemplatesPanel /></div>}
    </InternalLayout>
  );
}

interface ContractTemplateRecord {
  id: number;
  code: string;
  name: string;
  description: string;
  body: string;
  version: number;
  variables: string[];
  requiredTerms: string[];
  updatedAt: string;
}

function ContractTemplatesPanel() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const queryKey = ["contract-templates-admin"];
  const { data, isLoading, isError } = useQuery<{ templates: ContractTemplateRecord[] }>({
    queryKey,
    queryFn: () => api.get("/internal/contracts/templates"),
  });
  const [selectedCode, setSelectedCode] = useState("");
  const [body, setBody] = useState("");
  const [previewText, setPreviewText] = useState("");
  const selected = data?.templates.find((item) => item.code === selectedCode) ?? data?.templates[0];

  useEffect(() => {
    if (!selected) return;
    setSelectedCode(selected.code);
    setBody(selected.body);
    setPreviewText("");
  }, [selected?.code, selected?.body, selected?.version]);

  const save = useMutation({
    mutationFn: () => api.put<ContractTemplateRecord>(`/internal/contracts/templates/${selectedCode}`, { body }),
    onSuccess: (saved) => {
      queryClient.setQueryData<{ templates: ContractTemplateRecord[] }>(queryKey, (current) => current
        ? { templates: current.templates.map((template) => template.code === saved.code ? { ...template, ...saved } : template) }
        : current);
      queryClient.invalidateQueries({ queryKey });
      toast({ title: "Modelo de contrato salvo", description: `Nova versão: ${saved.version}.` });
    },
    onError: (error: Error) => toast({ title: "Não foi possível salvar", description: error.message, variant: "destructive" }),
  });
  const preview = useMutation({
    mutationFn: () => api.post<{ preview: string }>(`/internal/contracts/templates/${selectedCode}/preview`, { body }),
    onSuccess: (result) => setPreviewText(result.preview),
    onError: (error: Error) => {
      setPreviewText("");
      toast({ title: "Revise o modelo", description: error.message, variant: "destructive" });
    },
  });

  return (
    <section aria-labelledby="contract-library-title">
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 id="contract-library-title" className="flex items-center gap-2 text-2xl font-display text-foreground">
            <ScrollText className="h-5 w-5 text-primary" /> Modelos de contratos
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Edite os textos usados em novos contratos. Cada contrato preparado guarda uma cópia imutável do texto e da versão do modelo.
          </p>
        </div>
        {selected && (
          <span className="rounded-full border border-white/10 px-3 py-1 text-xs text-muted-foreground">
            Modelo versão {selected.version}
          </span>
        )}
      </div>
      <div className="mb-5 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] p-3 text-sm leading-relaxed text-amber-200">
        Os modelos são textos operacionais iniciais e precisam de revisão jurídica. Não há garantia de validade legal.
      </div>

      {isLoading ? (
        <div className="flex min-h-48 items-center justify-center rounded-2xl border border-white/5 bg-card" role="status">
          <Loader2 className="h-5 w-5 animate-spin text-primary" /> <span className="ml-2 text-sm text-muted-foreground">Carregando modelos…</span>
        </div>
      ) : isError ? (
        <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">Não foi possível carregar os modelos. Atualize a página para tentar novamente.</p>
      ) : selected ? (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(360px,0.85fr)]">
          <div className="space-y-4 rounded-2xl border border-white/5 bg-card p-4 sm:p-6">
            <div>
              <Label htmlFor="contract-template-select" className="text-xs text-muted-foreground">Tipo de contrato</Label>
              <Select value={selected.code} onValueChange={(code) => setSelectedCode(code)}>
                <SelectTrigger id="contract-template-select" className="mt-1 h-10" data-testid="select-contract-template">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {data?.templates.map((template) => (
                    <SelectItem key={template.code} value={template.code}>{template.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="mt-1.5 text-xs text-muted-foreground">{selected.description}</p>
            </div>
            <div>
              <Label htmlFor="contract-template-body">Texto do contrato</Label>
              <Textarea
                id="contract-template-body"
                data-testid="textarea-contract-template"
                value={body}
                onChange={(event) => { setBody(event.target.value); setPreviewText(""); }}
                rows={24}
                className="mt-1 min-h-[420px] font-mono text-xs leading-relaxed"
              />
              <p className="mt-1 text-xs text-muted-foreground">As linhas de seção e variáveis obrigatórias precisam permanecer no modelo.</p>
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" data-testid="button-preview-contract-template" disabled={preview.isPending} onClick={() => preview.mutate()}>
                {preview.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Eye className="mr-2 h-4 w-4" />} Pré-visualizar com exemplos
              </Button>
              <Button type="button" data-testid="button-save-contract-template" disabled={save.isPending || body === selected.body} onClick={() => save.mutate()}>
                {save.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />} Salvar modelo
              </Button>
            </div>
          </div>
          <aside className="space-y-4">
            <div className="rounded-2xl border border-white/5 bg-card p-4 sm:p-5">
              <h2 className="text-sm font-semibold text-foreground">Variáveis disponíveis</h2>
              <p className="mt-1 text-xs text-muted-foreground">Use os nomes entre chaves duplas no texto.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {selected.variables.map((key) => (
                  <code key={key} className="rounded-md bg-background px-2 py-1 text-[11px] text-primary">{`{{${key}}}`}</code>
                ))}
              </div>
            </div>
            <div className="rounded-2xl border border-white/5 bg-card p-4 sm:p-5">
              <h2 className="text-sm font-semibold text-foreground">Termos obrigatórios</h2>
              <p className="mt-1 text-xs text-muted-foreground">O servidor impede salvar ou gerar contratos se estas seções forem removidas.</p>
              <ul className="mt-3 space-y-1.5 text-xs text-muted-foreground">
                {selected.requiredTerms.map((term) => <li key={term}>• {term}</li>)}
              </ul>
            </div>
            <div className="rounded-2xl border border-primary/15 bg-card p-4 sm:p-5">
              <h2 className="text-sm font-semibold text-foreground">Prévia preenchida</h2>
              {previewText ? (
                <pre data-testid="contract-template-preview" className="mt-3 max-h-[34rem] overflow-auto whitespace-pre-wrap break-words rounded-xl bg-[#fffdf8] p-4 font-sans text-xs leading-6 text-slate-800">{previewText}</pre>
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">Selecione “Pré-visualizar com exemplos” para revisar a aparência do documento preenchido.</p>
              )}
            </div>
          </aside>
        </div>
      ) : null}
    </section>
  );
}

// ─── Editor ───────────────────────────────────────────────────────────────────

function EditorTemplate({
  alvo,
  categorias,
  autoFills,
  onFechar,
  onSalvo,
}: {
  alvo: TemplateRow | "novo" | null;
  categorias: string[];
  autoFills: AutoFillOption[];
  onFechar: () => void;
  onSalvo: () => void;
}) {
  const { toast } = useToast();
  const novo = alvo === "novo";
  const atual = alvo && alvo !== "novo" ? alvo : null;

  const [code, setCode] = useState("");
  const [nome, setNome] = useState("");
  const [categoria, setCategoria] = useState("");
  const [quandoUsar, setQuandoUsar] = useState("");
  const [publico, setPublico] = useState<"cliente" | "equipe">("cliente");
  const [body, setBody] = useState("");
  const [vars, setVars] = useState<TemplateVar[]>([]);
  const [attachmentUrl, setAttachmentUrl] = useState("");
  const [attachmentName, setAttachmentName] = useState("");
  const [attachmentMimeType, setAttachmentMimeType] = useState("application/pdf");
  const [actions, setActions] = useState<TemplateAction[]>([]);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const attachmentInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!alvo) return;
    setCode(atual?.code ?? "");
    setNome(atual?.nome ?? "");
    setCategoria(atual?.categoria ?? categorias[0] ?? "");
    setQuandoUsar(atual?.quandoUsar ?? "");
    setPublico((atual?.publico as "cliente" | "equipe") ?? "cliente");
    setBody(atual?.body ?? "");
    setVars(atual?.vars ?? []);
    setAttachmentUrl(atual?.attachmentUrl ?? "");
    setAttachmentName(atual?.attachmentName ?? "");
    setAttachmentMimeType(atual?.attachmentMimeType ?? "application/pdf");
    setActions(atual?.actions ?? []);
  }, [alvo, atual, categorias]);

  // As chaves vêm do corpo; rótulo e auto-preenchimento sobrevivem à edição.
  const chaves = useMemo(() => extrairChavesDoCorpo(body), [body]);
  const varsEfetivas: TemplateVar[] = useMemo(() => {
    const porChave = new Map(vars.map((v) => [v.key, v]));
    return chaves.map((k) => porChave.get(k) ?? { key: k, label: rotuloPadrao(k) });
  }, [chaves, vars]);

  function ajustarVar(key: string, patch: Partial<TemplateVar>) {
    setVars(varsEfetivas.map((v) => (v.key === key ? { ...v, ...patch } : v)));
  }

  const preview = useMemo(() => {
    const valores: Record<string, string> = { ...EXEMPLO };
    for (const v of varsEfetivas) {
      valores[v.key] = v.auto ? (EXEMPLO[v.auto] ?? `[${v.key}]`) : `«${v.label}»`;
    }
    return renderTemplate(body, valores);
  }, [body, varsEfetivas]);

  const salvar = useMutation({
    mutationFn: () => {
      const payload = {
        code,
        nome,
        categoria,
        quandoUsar,
        publico,
        body,
        vars: varsEfetivas,
        attachmentUrl: attachmentUrl.trim() || null,
        attachmentName: attachmentName.trim() || null,
        attachmentMimeType: attachmentUrl.trim() ? attachmentMimeType.trim() || null : null,
        actions,
      };
      return atual
        ? api.patch(`/internal/whatsapp/templates/${atual.id}`, payload)
        : api.post("/internal/whatsapp/templates", payload);
    },
    onSuccess: () => {
      toast({ title: atual ? "Template salvo" : "Template criado" });
      onSalvo();
    },
    onError: (e: Error) =>
      toast({ title: "Não deu para salvar", description: e.message, variant: "destructive" }),
  });

  async function escolherAnexo(file: File) {
    setUploadingAttachment(true);
    try {
      const data = new FormData();
      data.append("file", file);
      const response = await fetch("/api/internal/whatsapp/templates/attachment", {
        method: "POST",
        credentials: "include",
        body: data,
      });
      const result = (await response.json()) as {
        url?: string;
        name?: string;
        mimeType?: string;
        message?: string;
      };
      if (!response.ok || !result.url) throw new Error(result.message ?? "Não foi possível subir o arquivo");
      setAttachmentUrl(result.url);
      setAttachmentName(result.name ?? file.name);
      setAttachmentMimeType(result.mimeType ?? file.type ?? "application/octet-stream");
      toast({ title: "Arquivo anexado ao template" });
    } catch (err) {
      toast({
        title: "Falha ao anexar arquivo",
        description: err instanceof Error ? err.message : "Tente novamente",
        variant: "destructive",
      });
    } finally {
      setUploadingAttachment(false);
      if (attachmentInputRef.current) attachmentInputRef.current.value = "";
    }
  }

  const podeSalvar = code.trim() && nome.trim() && categoria && body.trim();

  return (
    <Dialog open={alvo !== null} onOpenChange={(v) => !v && onFechar()}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>{novo ? "Novo template" : `Editar ${atual?.code}`}</DialogTitle>
          <DialogDescription>
            Escreva <code>{"{{chave}}"}</code> no texto para criar um campo. O que estiver entre
            chaves vira variável sozinho.
          </DialogDescription>
        </DialogHeader>

        <div className="grid lg:grid-cols-2 gap-5 max-h-[65vh] overflow-y-auto -mx-1 px-1">
          {/* Coluna esquerda: identificação + corpo */}
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <div>
                <Label className="text-xs text-muted-foreground">Código</Label>
                <Input
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="HML-05"
                  className="h-9 mt-1"
                />
              </div>
              <div className="col-span-2">
                <Label className="text-xs text-muted-foreground">Nome</Label>
                <Input
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                  placeholder="Homologação aprovada"
                  className="h-9 mt-1"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs text-muted-foreground">Categoria</Label>
                <Select value={categoria} onValueChange={setCategoria}>
                  <SelectTrigger className="h-9 mt-1">
                    <SelectValue placeholder="Escolher…" />
                  </SelectTrigger>
                  <SelectContent>
                    {categorias.map((c) => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">Público</Label>
                <Select value={publico} onValueChange={(v) => setPublico(v as "cliente" | "equipe")}>
                  <SelectTrigger className="h-9 mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cliente">Cliente</SelectItem>
                    <SelectItem value="equipe">Equipe</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <Label className="text-xs text-muted-foreground">Quando usar</Label>
              <Input
                value={quandoUsar}
                onChange={(e) => setQuandoUsar(e.target.value)}
                placeholder="Homologação aprovada pela concessionária"
                className="h-9 mt-1"
              />
            </div>

            <div>
              <Label className="text-xs text-muted-foreground">
                Mensagem — *negrito*, _itálico_, {"{{chave}}"} vira campo
              </Label>
              <Textarea
                rows={14}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder={"💬 *Título da mensagem*\n\nOlá, {{nome}}! ☀️\n\n…"}
                className="mt-1 text-sm font-mono leading-relaxed"
              />
            </div>

            <div className="border border-white/10 rounded-xl p-3 space-y-2">
              <Label className="text-xs text-muted-foreground">Arquivo opcional</Label>
              <input
                ref={attachmentInputRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void escolherAnexo(file);
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={uploadingAttachment}
                onClick={() => attachmentInputRef.current?.click()}
              >
                <Upload className="w-3.5 h-3.5 mr-1.5" />
                {uploadingAttachment ? "Enviando..." : "Escolher arquivo"}
              </Button>
              <Input
                value={attachmentUrl}
                onChange={(e) => setAttachmentUrl(e.target.value)}
                placeholder="URL pública do PDF/documento"
                className="h-9 text-sm"
              />
              <div className="grid grid-cols-2 gap-2">
                <Input
                  value={attachmentName}
                  onChange={(e) => setAttachmentName(e.target.value)}
                  placeholder="Nome do arquivo"
                  className="h-9 text-sm"
                />
                <Input
                  value={attachmentMimeType}
                  onChange={(e) => setAttachmentMimeType(e.target.value)}
                  placeholder="application/pdf"
                  className="h-9 text-sm"
                />
              </div>
              <p className="text-[10px] text-muted-foreground">
                O WhatsMiau precisa conseguir acessar essa URL publicamente.
              </p>
            </div>

            <div className="border border-white/10 rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs text-muted-foreground">Botões / ações (até 3)</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={actions.length >= 3}
                  onClick={() => setActions((current) => [...current, { kind: "reply", label: "", value: "" }])}
                >
                  <Plus className="w-3.5 h-3.5 mr-1" /> Adicionar
                </Button>
              </div>
              {actions.map((action, index) => (
                <div key={`${index}-${action.kind}`} className="grid grid-cols-[110px_1fr_1fr_auto] gap-2">
                  <Select
                    value={action.kind}
                    onValueChange={(kind: "reply" | "link") =>
                      setActions((current) =>
                        current.map((item, i) => (i === index ? { ...item, kind } : item)),
                      )
                    }
                  >
                    <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="reply">Resposta</SelectItem>
                      <SelectItem value="link">Link no texto</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    value={action.label}
                    onChange={(e) =>
                      setActions((current) =>
                        current.map((item, i) => (i === index ? { ...item, label: e.target.value } : item)),
                      )
                    }
                    placeholder="Texto"
                    className="h-9 text-xs"
                  />
                  <Input
                    value={action.value}
                    onChange={(e) =>
                      setActions((current) =>
                        current.map((item, i) => (i === index ? { ...item, value: e.target.value } : item)),
                      )
                    }
                    placeholder={action.kind === "link" ? "https://..." : "id_da_acao"}
                    className="h-9 text-xs"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    title="Remover ação"
                    onClick={() => setActions((current) => current.filter((_item, i) => i !== index))}
                  >
                    <Trash2 className="w-3.5 h-3.5 text-red-400/70" />
                  </Button>
                </div>
              ))}
              <p className="text-[10px] text-muted-foreground">
                Resposta usa botão interativo do WhatsApp. Link é enviado como link clicável no texto,
                porque o endpoint atual do WhatsMiau não oferece botão URL.
              </p>
            </div>
          </div>

          {/* Coluna direita: variáveis detectadas + prévia */}
          <div className="space-y-4">
            <div>
              <Label className="text-xs text-muted-foreground">
                Variáveis detectadas ({varsEfetivas.length})
              </Label>
              {varsEfetivas.length === 0 ? (
                <p className="text-[11px] text-muted-foreground mt-2">
                  Nenhuma ainda. Escreva {"{{nome}}"} no texto para criar a primeira.
                </p>
              ) : (
                <div className="space-y-2 mt-2">
                  {varsEfetivas.map((v) => (
                    <div key={v.key} className="bg-background/50 rounded-xl p-3">
                      <p className="text-[11px] text-primary font-mono mb-1.5">{`{{${v.key}}}`}</p>
                      <Input
                        value={v.label}
                        onChange={(e) => ajustarVar(v.key, { label: e.target.value })}
                        placeholder="Rótulo do campo"
                        className="h-8 text-xs"
                      />
                      <div className="flex items-center gap-2 mt-1.5">
                        <Select
                          value={v.auto ?? SEM_AUTO}
                          onValueChange={(val) =>
                            ajustarVar(v.key, { auto: val === SEM_AUTO ? undefined : val })
                          }
                        >
                          <SelectTrigger className="h-8 text-xs">
                            <SelectValue placeholder="Preencher com…" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={SEM_AUTO}>Digitar na hora</SelectItem>
                            {autoFills.map((a) => (
                              <SelectItem key={a.value} value={a.value}>
                                {a.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground whitespace-nowrap cursor-pointer">
                          <input
                            type="checkbox"
                            checked={v.multiline ?? false}
                            onChange={(e) => ajustarVar(v.key, { multiline: e.target.checked })}
                            className="accent-primary"
                          />
                          Texto longo
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <Label className="text-xs text-muted-foreground">Prévia</Label>
              <div className="mt-1 bg-[#0b141a] rounded-xl p-3">
                <div className="bg-[#005c4b] rounded-lg rounded-tr-none px-3 py-2 ml-6">
                  <p className="text-[13px] text-white/95 whitespace-pre-wrap leading-relaxed">
                    {preview || "…"}
                  </p>
                </div>
              </div>
              <p className="text-[10px] text-muted-foreground mt-1">
                «assim» é o que o operador digita na hora; o resto o ERP preenche.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/5">
          <Button variant="ghost" onClick={onFechar}>
            <X className="w-4 h-4 mr-1.5" /> Cancelar
          </Button>
          <Button onClick={() => salvar.mutate()} disabled={!podeSalvar || salvar.isPending}>
            <Save className="w-4 h-4 mr-1.5" /> Salvar
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function rotuloPadrao(key: string): string {
  const comEspaco = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ");
  return comEspaco.charAt(0).toUpperCase() + comEspaco.slice(1).toLowerCase();
}
