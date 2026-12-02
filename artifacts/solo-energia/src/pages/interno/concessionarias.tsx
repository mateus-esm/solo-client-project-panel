import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, ExternalLink, FileText, Pencil, Plus, Save, Trash2, Upload, X } from "lucide-react";
import { InternalLayout } from "@/components/internal-layout";
import { ConcessionariaNormSearch } from "@/components/concessionaria-norm-search";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/internal-api";

type LinkItem = { label: string; url: string };
type Contact = { name: string; role?: string | null; phone?: string | null; email?: string | null; notes?: string | null };
type ConcessionariaDocument = {
  id: number;
  name: string;
  title: string;
  contentType: string;
  sourceUrl: string | null;
  versionLabel: string | null;
  referenceDate: string | null;
  indexStatus?: string;
  indexError?: string | null;
  createdAt: string;
};
type Concessionaria = {
  id: number;
  name: string;
  state: string;
  trackingUrl: string | null;
  portalUrl: string | null;
  links: LinkItem[];
  contacts: Contact[];
  documents: ConcessionariaDocument[];
};
type Draft = Omit<Concessionaria, "id" | "documents">;

const EMPTY_DRAFT: Draft = {
  name: "",
  state: "",
  trackingUrl: "",
  portalUrl: "",
  links: [],
  contacts: [],
};

function ConcessionariaEditor({
  value,
  savedId,
  initialDocuments,
  onSaved,
  onCancel,
}: {
  value: Draft;
  savedId: number | null;
  initialDocuments: ConcessionariaDocument[];
  onSaved: (row: Concessionaria) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(value);
  const [documents, setDocuments] = useState<ConcessionariaDocument[]>(initialDocuments);
  const [referenceFile, setReferenceFile] = useState<File | null>(null);
  const [referenceTitle, setReferenceTitle] = useState("");
  const [referenceSourceUrl, setReferenceSourceUrl] = useState("");
  const [referenceVersion, setReferenceVersion] = useState("");
  const [referenceDate, setReferenceDate] = useState("");
  const [savingError, setSavingError] = useState("");
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        ...draft,
        name: draft.name.trim(),
        state: draft.state.trim().toUpperCase(),
        trackingUrl: draft.trackingUrl?.trim() || null,
        portalUrl: draft.portalUrl?.trim() || null,
      };
      return savedId
        ? api.patch<Concessionaria>(`/internal/concessionarias/${savedId}`, payload)
        : api.post<Concessionaria>("/internal/concessionarias", payload);
    },
    onSuccess: async (row) => {
      setSavingError("");
      await queryClient.invalidateQueries({ queryKey: ["internal-concessionarias"] });
      toast({ title: savedId ? "Concessionária atualizada" : "Concessionária cadastrada" });
      onSaved(row);
    },
    onError: (error: Error) => setSavingError(error.message),
  });
  const uploadDocument = useMutation({
    mutationFn: async () => {
      if (!savedId) throw new Error("Salve a concessionária antes de anexar documentos.");
      if (!referenceFile || !referenceTitle.trim()) throw new Error("Informe um título e selecione um arquivo.");
      const body = new FormData();
      body.append("file", referenceFile);
      body.append("title", referenceTitle.trim());
      body.append("sourceUrl", referenceSourceUrl.trim());
      body.append("versionLabel", referenceVersion.trim());
      body.append("referenceDate", referenceDate);
      const response = await fetch(`/api/internal/concessionarias/${savedId}/documents`, {
        method: "POST",
        credentials: "include",
        body,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message ?? "Não foi possível enviar o documento");
      return result as ConcessionariaDocument;
    },
    onSuccess: (document) => {
      setDocuments((items) => [...items, document]);
      setReferenceFile(null);
      setReferenceTitle("");
      setReferenceSourceUrl("");
      setReferenceVersion("");
      setReferenceDate("");
      void queryClient.invalidateQueries({ queryKey: ["internal-concessionarias"] });
      toast({ title: "Documento anexado" });
    },
    onError: (error: Error) => toast({ title: "Falha no envio", description: error.message, variant: "destructive" }),
  });
  const deleteDocument = useMutation({
    mutationFn: (documentId: number) => api.del(`/internal/concessionarias/${savedId}/documents/${documentId}`),
    onSuccess: (_, documentId) => {
      setDocuments((items) => items.filter((item) => item.id !== documentId));
      void queryClient.invalidateQueries({ queryKey: ["internal-concessionarias"] });
      toast({ title: "Documento removido" });
    },
    onError: (error: Error) => toast({ title: "Falha ao remover documento", description: error.message, variant: "destructive" }),
  });
  const reindexDocument = useMutation({
    mutationFn: async (documentId: number) => {
      const result = await api.post<{ indexStatus: string; indexError: string | null }>(
        `/internal/concessionarias/${savedId}/documents/${documentId}/index`,
        {},
      );
      return { documentId, ...result };
    },
    onSuccess: ({ documentId, indexStatus, indexError }) => {
      setDocuments((items) => items.map((item) =>
        item.id === documentId ? { ...item, indexStatus, indexError } : item,
      ));
      void queryClient.invalidateQueries({ queryKey: ["internal-concessionarias"] });
      toast({
        title: indexStatus === "indexed" ? "Documento indexado" : "Documento processado",
        description: indexError ?? undefined,
      });
    },
    onError: (error: Error) => toast({ title: "Falha na indexação", description: error.message, variant: "destructive" }),
  });
  const replaceDocument = useMutation({
    mutationFn: async ({ documentId, file }: { documentId: number; file: File }) => {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch(`/api/internal/concessionarias/${savedId}/documents/${documentId}`, {
        method: "PUT",
        credentials: "include",
        body,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message ?? "Não foi possível substituir o arquivo.");
      return { documentId, ...result } as {
        documentId: number;
        name: string;
        contentType: string;
        indexStatus: string;
        indexError: string | null;
      };
    },
    onSuccess: ({ documentId, name, contentType, indexStatus, indexError }) => {
      setDocuments((items) => items.map((item) =>
        item.id === documentId ? { ...item, name, contentType, indexStatus, indexError } : item,
      ));
      void queryClient.invalidateQueries({ queryKey: ["internal-concessionarias"] });
      toast({ title: "Documento substituído", description: indexError ?? undefined });
    },
    onError: (error: Error) => toast({ title: "Falha na substituição", description: error.message, variant: "destructive" }),
  });

  return (
    <section className="rounded-2xl border border-white/10 bg-card p-5 space-y-5" data-testid="panel-concessionaria-editor">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-medium text-foreground">{savedId ? "Editar concessionária" : "Nova concessionária"}</h2>
        <Button variant="ghost" size="icon" onClick={onCancel} aria-label="Fechar editor" data-testid="button-close-concessionaria">
          <X />
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1.5">
          <Label>Nome *</Label>
          <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Ex.: Enel" data-testid="input-concessionaria-name" />
        </label>
        <label className="space-y-1.5">
          <Label>Estado (UF) *</Label>
          <Input value={draft.state} onChange={(e) => setDraft({ ...draft, state: e.target.value.toUpperCase().slice(0, 2) })} placeholder="CE" maxLength={2} data-testid="input-concessionaria-state" />
        </label>
        <label className="space-y-1.5 sm:col-span-2">
          <Label>Link padrão de acompanhamento</Label>
          <Input type="url" value={draft.trackingUrl ?? ""} onChange={(e) => setDraft({ ...draft, trackingUrl: e.target.value })} placeholder="https://..." data-testid="input-concessionaria-tracking" />
        </label>
        <label className="space-y-1.5 sm:col-span-2">
          <Label>Portal de acesso</Label>
          <Input type="url" value={draft.portalUrl ?? ""} onChange={(e) => setDraft({ ...draft, portalUrl: e.target.value })} placeholder="https://..." data-testid="input-concessionaria-portal" />
        </label>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium">Outros links</h3>
          <Button variant="outline" size="sm" onClick={() => setDraft({ ...draft, links: [...draft.links, { label: "", url: "" }] })} data-testid="button-add-concessionaria-link">
            <Plus /> Adicionar link
          </Button>
        </div>
        {draft.links.map((link, index) => (
          <div key={index} className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
            <Input value={link.label} placeholder="Nome do link" aria-label={`Nome do link ${index + 1}`} onChange={(e) => setDraft({ ...draft, links: draft.links.map((item, i) => i === index ? { ...item, label: e.target.value } : item) })} data-testid={`input-concessionaria-link-label-${index}`} />
            <Input type="url" value={link.url} placeholder="https://..." aria-label={`Endereço do link ${index + 1}`} onChange={(e) => setDraft({ ...draft, links: draft.links.map((item, i) => i === index ? { ...item, url: e.target.value } : item) })} data-testid={`input-concessionaria-link-url-${index}`} />
            <Button variant="ghost" size="icon" aria-label="Remover link" onClick={() => setDraft({ ...draft, links: draft.links.filter((_, i) => i !== index) })} data-testid={`button-remove-concessionaria-link-${index}`}><Trash2 /></Button>
          </div>
        ))}
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium">Contatos importantes</h3>
          <Button variant="outline" size="sm" onClick={() => setDraft({ ...draft, contacts: [...draft.contacts, { name: "" }] })} data-testid="button-add-concessionaria-contact">
            <Plus /> Adicionar contato
          </Button>
        </div>
        {draft.contacts.map((contact, index) => (
          <div key={index} className="rounded-xl border border-white/10 p-3 space-y-2">
            <div className="grid gap-2 sm:grid-cols-2">
              <Input value={contact.name} placeholder="Nome" aria-label={`Nome do contato ${index + 1}`} onChange={(e) => setDraft({ ...draft, contacts: draft.contacts.map((item, i) => i === index ? { ...item, name: e.target.value } : item) })} data-testid={`input-concessionaria-contact-name-${index}`} />
              <Input value={contact.role ?? ""} placeholder="Área / função" aria-label={`Função do contato ${index + 1}`} onChange={(e) => setDraft({ ...draft, contacts: draft.contacts.map((item, i) => i === index ? { ...item, role: e.target.value } : item) })} data-testid={`input-concessionaria-contact-role-${index}`} />
              <Input value={contact.phone ?? ""} placeholder="Telefone" aria-label={`Telefone do contato ${index + 1}`} onChange={(e) => setDraft({ ...draft, contacts: draft.contacts.map((item, i) => i === index ? { ...item, phone: e.target.value } : item) })} data-testid={`input-concessionaria-contact-phone-${index}`} />
              <Input type="email" value={contact.email ?? ""} placeholder="E-mail" aria-label={`E-mail do contato ${index + 1}`} onChange={(e) => setDraft({ ...draft, contacts: draft.contacts.map((item, i) => i === index ? { ...item, email: e.target.value } : item) })} data-testid={`input-concessionaria-contact-email-${index}`} />
            </div>
            <div className="flex justify-end">
              <Button variant="ghost" size="sm" onClick={() => setDraft({ ...draft, contacts: draft.contacts.filter((_, i) => i !== index) })} data-testid={`button-remove-concessionaria-contact-${index}`}><Trash2 /> Remover contato</Button>
            </div>
          </div>
        ))}
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-medium">Normas e manuais</h3>
            <p className="text-xs text-muted-foreground">PDF, JPG ou PNG · até 10 MB por arquivo</p>
          </div>
        </div>
        {!savedId && <p className="text-xs text-muted-foreground">Salve o cadastro antes de anexar documentos.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1.5 sm:col-span-2">
            <Label>Título da referência *</Label>
            <Input value={referenceTitle} onChange={(e) => setReferenceTitle(e.target.value)} placeholder="Ex.: Norma de acesso à geração distribuída" maxLength={180} data-testid="input-concessionaria-document-title" />
          </label>
          <label className="space-y-1.5 sm:col-span-2">
            <Label>Link oficial de origem</Label>
            <Input type="url" value={referenceSourceUrl} onChange={(e) => setReferenceSourceUrl(e.target.value)} placeholder="https://..." data-testid="input-concessionaria-document-source" />
          </label>
          <label className="space-y-1.5">
            <Label>Versão</Label>
            <Input value={referenceVersion} onChange={(e) => setReferenceVersion(e.target.value)} placeholder="Ex.: Revisão 3" maxLength={100} data-testid="input-concessionaria-document-version" />
          </label>
          <label className="space-y-1.5">
            <Label>Data da referência</Label>
            <Input type="date" value={referenceDate} onChange={(e) => setReferenceDate(e.target.value)} data-testid="input-concessionaria-document-date" />
          </label>
          <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-white/10 px-3 py-2 text-xs hover:bg-white/5 sm:col-span-2">
            <Upload className="h-4 w-4" />
            {referenceFile?.name ?? "Escolher PDF ou imagem"}
            <input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" className="sr-only" disabled={!savedId || uploadDocument.isPending} onChange={(e) => {
              setReferenceFile(e.target.files?.[0] ?? null);
              e.currentTarget.value = "";
            }} data-testid="input-upload-concessionaria-document" />
          </label>
          <div className="sm:col-span-2">
            <Button
              variant="outline"
              size="sm"
              disabled={!savedId || !referenceFile || !referenceTitle.trim() || uploadDocument.isPending}
              onClick={() => uploadDocument.mutate()}
              data-testid="button-save-concessionaria-document"
            >
              <Upload className="h-4 w-4" />
              {uploadDocument.isPending ? "Enviando…" : "Anexar referência"}
            </Button>
          </div>
        </div>
        {[...documents].map((document) => (
          <div key={document.id} className="flex items-center justify-between gap-2 rounded-lg bg-background/50 px-3 py-2" data-testid={`row-concessionaria-document-${document.id}`}>
            <div className="min-w-0">
              <a href={`/api/internal/concessionarias/${savedId}/documents/${document.id}/download`} className="flex items-center gap-2 truncate text-sm text-primary hover:underline" target="_blank" rel="noreferrer"><FileText className="h-4 w-4 shrink-0" />{document.title}</a>
              <p className="ml-6 truncate text-[11px] text-muted-foreground">
                {document.name}
                {document.versionLabel ? ` · ${document.versionLabel}` : ""}
                {document.referenceDate ? ` · ${new Date(`${document.referenceDate}T00:00:00`).toLocaleDateString("pt-BR")}` : ""}
                {document.indexStatus === "indexed" ? " · Indexado" : ""}
                {document.indexStatus === "pending" ? " · Aguardando indexação" : ""}
                {document.indexStatus === "indexing" ? " · Processando" : ""}
                {document.indexStatus === "no_text" ? " · PDF sem texto selecionável" : ""}
                {document.indexStatus === "not_supported" ? " · Imagem não pesquisável" : ""}
                {document.indexStatus === "failed" ? " · Falha na indexação" : ""}
              </p>
              {document.indexError && <p className="ml-6 text-[11px] text-amber-300">{document.indexError}</p>}
              {document.sourceUrl && <a href={document.sourceUrl} target="_blank" rel="noreferrer" className="ml-6 inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-primary"><ExternalLink className="h-3 w-3" />Origem oficial</a>}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <label className="inline-flex min-h-8 cursor-pointer items-center rounded-md border border-white/10 px-3 text-xs hover:bg-white/5">
                Substituir
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  className="sr-only"
                  disabled={replaceDocument.isPending}
                  aria-label={`Substituir arquivo de ${document.title}`}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) replaceDocument.mutate({ documentId: document.id, file });
                    event.currentTarget.value = "";
                  }}
                  data-testid={`input-replace-concessionaria-document-${document.id}`}
                />
              </label>
              {(document.indexStatus === "pending" || document.indexStatus === "failed" || document.indexStatus === "indexing") && (
                <Button variant="outline" size="sm" disabled={reindexDocument.isPending} onClick={() => reindexDocument.mutate(document.id)} data-testid={`button-index-concessionaria-document-${document.id}`}>
                  {document.indexStatus === "pending" ? "Indexar" : "Tentar novamente"}
                </Button>
              )}
              <Button variant="ghost" size="icon" aria-label={`Excluir ${document.title}`} disabled={deleteDocument.isPending} onClick={() => deleteDocument.mutate(document.id)} data-testid={`button-delete-concessionaria-document-${document.id}`}><Trash2 /></Button>
            </div>
          </div>
        ))}
      </div>

      {savingError && <p role="alert" className="text-sm text-destructive" data-testid="status-concessionaria-error">{savingError}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onCancel} data-testid="button-cancel-concessionaria">Cancelar</Button>
        <Button disabled={save.isPending || !draft.name.trim() || draft.state.trim().length !== 2} onClick={() => save.mutate()} data-testid="button-save-concessionaria">
          <Save /> {save.isPending ? "Salvando…" : "Salvar"}
        </Button>
      </div>
    </section>
  );
}

export default function ConcessionariasPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [editing, setEditing] = useState<Concessionaria | null>(null);
  const [creating, setCreating] = useState(false);
  const { data = [], isLoading, isError, refetch } = useQuery<Concessionaria[]>({
    queryKey: ["internal-concessionarias"],
    queryFn: () => api.get<Concessionaria[]>("/internal/concessionarias"),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/internal/concessionarias/${id}`),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["internal-concessionarias"] });
      setEditing(null);
      toast({ title: "Concessionária removida" });
    },
    onError: (error: Error) => toast({ title: "Não foi possível remover", description: error.message, variant: "destructive" }),
  });

  return (
    <InternalLayout>
      <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-display text-foreground"><Building2 className="h-5 w-5 text-primary" /> Concessionárias</h1>
          <p className="mt-1 text-sm text-muted-foreground">Links, contatos e documentos de referência para cada estado.</p>
        </div>
        <Button onClick={() => { setEditing(null); setCreating(true); }} data-testid="button-new-concessionaria"><Plus /> Nova concessionária</Button>
      </div>

      <ConcessionariaNormSearch
        searchEndpoint="/api/internal/concessionarias/normas/search"
        answerEndpoint="/api/internal/concessionarias/normas/answer"
      />

      {(creating || editing) && (
        <div className="mb-6">
          <ConcessionariaEditor
            key={editing?.id ?? "new"}
            value={editing ? {
              name: editing.name,
              state: editing.state,
              trackingUrl: editing.trackingUrl,
              portalUrl: editing.portalUrl,
              links: editing.links ?? [],
              contacts: editing.contacts ?? [],
            } : EMPTY_DRAFT}
            savedId={editing?.id ?? null}
            initialDocuments={editing?.documents ?? []}
            onSaved={(row) => {
              setCreating(false);
              setEditing(row);
            }}
            onCancel={() => { setCreating(false); setEditing(null); }}
          />
        </div>
      )}

      {isLoading ? (
        <div className="h-56 animate-pulse rounded-2xl border border-white/5 bg-card" />
      ) : isError ? (
        <div className="rounded-2xl border border-destructive/30 p-6 text-center">
          <p className="mb-3 text-sm text-muted-foreground">Não foi possível carregar os cadastros.</p>
          <Button variant="outline" onClick={() => refetch()} data-testid="button-retry-concessionarias">Tentar novamente</Button>
        </div>
      ) : data.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/10 p-12 text-center text-sm text-muted-foreground" data-testid="empty-concessionarias">Nenhuma concessionária cadastrada.</div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {data.map((row) => (
            <article key={row.id} className="rounded-2xl border border-white/5 bg-card p-5" data-testid={`card-concessionaria-${row.id}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-medium text-foreground">{row.name}</h2>
                  <span className="mt-1 inline-block rounded-full bg-primary/10 px-2.5 py-1 text-xs text-primary">{row.state}</span>
                </div>
                <div className="flex gap-1">
                  <Button variant="ghost" size="icon" aria-label={`Editar ${row.name}`} onClick={() => { setCreating(false); setEditing(row); }} data-testid={`button-edit-concessionaria-${row.id}`}><Pencil /></Button>
                  <Button variant="ghost" size="icon" aria-label={`Excluir ${row.name}`} disabled={remove.isPending} onClick={() => {
                    if (window.confirm(`Excluir ${row.name} e seus documentos?`)) remove.mutate(row.id);
                  }} data-testid={`button-delete-concessionaria-${row.id}`}><Trash2 /></Button>
                </div>
              </div>
              <div className="mt-4 space-y-2 text-sm">
                {row.trackingUrl && <a className="flex items-center gap-2 text-primary hover:underline" href={row.trackingUrl} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" /> Acompanhamento</a>}
                {row.portalUrl && <a className="flex items-center gap-2 text-primary hover:underline" href={row.portalUrl} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" /> Portal de acesso</a>}
                {row.links?.map((link, index) => <a key={index} className="flex items-center gap-2 text-primary hover:underline" href={link.url} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" /> {link.label}</a>)}
                <p className="text-xs text-muted-foreground">{row.contacts?.length ?? 0} contatos · {row.documents?.length ?? 0} documentos</p>
              </div>
            </article>
          ))}
        </div>
      )}
    </InternalLayout>
  );
}
