import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, ExternalLink, FileText, Pencil, Plus, Save, Search, Trash2, X } from "lucide-react";
import { InternalLayout } from "@/components/internal-layout";
import { ConcessionariaNormSearch } from "@/components/concessionaria-norm-search";
import { ConcessionariaDocumentBatchUploader, MAX_CONCESSIONARIA_DOCUMENT_SIZE_BYTES } from "@/components/concessionaria-document-batch-uploader";
import { ConcessionariaAneelDocuments } from "@/components/concessionaria-aneel-documents";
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
  const [pastedLinksText, setPastedLinksText] = useState("");
  const [savingError, setSavingError] = useState("");
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: documentStatuses } = useQuery<Concessionaria[]>({
    queryKey: ["concessionaria-editor-status", savedId],
    queryFn: () => api.get<Concessionaria[]>("/internal/concessionarias"),
    enabled: !!savedId && documents.some((document) => ["pending", "indexing"].includes(document.indexStatus ?? "")),
    refetchInterval: 5000,
  });
  useEffect(() => {
    const current = documentStatuses?.find((row) => row.id === savedId);
    if (!current) return;
    setDocuments((documents) => documents.map((document) => {
      const status = current.documents.find((item) => item.id === document.id);
      return status ? { ...document, indexStatus: status.indexStatus, indexError: status.indexError } : document;
    }));
  }, [documentStatuses, savedId]);
  const pastedLines = pastedLinksText.split(/\r?\n/).map((line, index) => ({ line: line.trim(), index }))
    .filter(({ line }) => line.length > 0);
  const parsedPastedLinks = pastedLines.flatMap(({ line }) => {
    const separator = line.indexOf("|");
    if (separator < 0) return [];
    const label = line.slice(0, separator).trim();
    const url = line.slice(separator + 1).trim();
    return label && url ? [{ label, url }] : [];
  });
  const invalidPastedLinks = pastedLines.filter(({ line }) => {
    const separator = line.indexOf("|");
    if (separator < 0) return true;
    const label = line.slice(0, separator).trim();
    const url = line.slice(separator + 1).trim();
    if (!label || !url) return true;
    try {
      return !["http:", "https:"].includes(new URL(url).protocol);
    } catch {
      return true;
    }
  });
  const save = useMutation({
    mutationFn: async (extraLinks: LinkItem[]) => {
      const links = [...draft.links, ...extraLinks]
        .filter((link) => link.label.trim() || link.url.trim());
      const contacts = draft.contacts.filter((contact) =>
        [contact.name, contact.role, contact.phone, contact.email, contact.notes].some((field) => field?.trim()),
      );
      const payload = {
        ...draft,
        name: draft.name.trim(),
        state: draft.state.trim().toUpperCase(),
        trackingUrl: draft.trackingUrl?.trim() || null,
        portalUrl: draft.portalUrl?.trim() || null,
        links,
        contacts,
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
      if (file.size > MAX_CONCESSIONARIA_DOCUMENT_SIZE_BYTES) {
        throw new Error("O arquivo excede o limite de 50 MB.");
      }
      const uploadRequest = await fetch(`/api/internal/concessionarias/${savedId}/documents/upload-url`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: file.name,
          contentType: file.type,
          size: file.size,
          uploadKey: crypto.randomUUID(),
        }),
      });
      const uploadData = await uploadRequest.json().catch(() => ({}));
      if (!uploadRequest.ok) throw new Error(uploadData.message ?? "Não foi possível iniciar a substituição.");
      const stored = await fetch(uploadData.uploadURL, {
        method: "PUT",
        body: file,
        headers: { "Content-Type": file.type },
      });
      if (!stored.ok) throw new Error("Falha ao enviar o arquivo para o armazenamento.");
      const response = await fetch(`/api/internal/concessionarias/${savedId}/documents/${documentId}`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: file.name,
          contentType: file.type,
          objectPath: uploadData.objectPath,
        }),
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

  function validateAndSave() {
    if (invalidPastedLinks.length > 0) {
      setSavingError(`Corrija os links colados nas linhas ${invalidPastedLinks.map((item) => item.index + 1).join(", ")}. Use Nome | URL.`);
      return;
    }
    const incompleteLink = draft.links.findIndex((link) => {
      if (!link.label.trim() && !link.url.trim()) return false;
      if (!link.label.trim() || !link.url.trim()) return true;
      try {
        return !["http:", "https:"].includes(new URL(link.url.trim()).protocol);
      } catch {
        return true;
      }
    });
    if (incompleteLink >= 0) {
      setSavingError(`Corrija o link ${incompleteLink + 1}: informe nome e URL começando com http:// ou https://.`);
      return;
    }
    const incompleteContact = draft.contacts.findIndex((contact) => {
      const hasValues = [contact.name, contact.role, contact.phone, contact.email, contact.notes].some((field) => field?.trim());
      return hasValues && (
        !contact.name.trim() ||
        (!!contact.email?.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email.trim())) ||
        (!!contact.phone?.trim() && contact.phone.replace(/\D/g, "").length < 8)
      );
    });
    if (incompleteContact >= 0) {
      setSavingError(`Corrija o contato ${incompleteContact + 1}: informe o nome e um e-mail válido quando preenchido.`);
      return;
    }
    for (const [label, value] of [["Link de acompanhamento", draft.trackingUrl], ["Portal de acesso", draft.portalUrl]] as const) {
      if (value?.trim()) {
        try {
          if (!["http:", "https:"].includes(new URL(value.trim()).protocol)) throw new Error();
        } catch {
          setSavingError(`${label}: informe uma URL válida começando com http:// ou https://.`);
          return;
        }
      }
    }
    setSavingError("");
    save.mutate(parsedPastedLinks);
  }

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
            <Input value={link.label} placeholder="Título do link *" aria-label={`Título do link ${index + 1}`} onChange={(e) => setDraft({ ...draft, links: draft.links.map((item, i) => i === index ? { ...item, label: e.target.value } : item) })} data-testid={`input-concessionaria-link-label-${index}`} />
            <Input type="url" value={link.url} placeholder="https://..." aria-label={`Endereço do link ${index + 1}`} onChange={(e) => setDraft({ ...draft, links: draft.links.map((item, i) => i === index ? { ...item, url: e.target.value } : item) })} data-testid={`input-concessionaria-link-url-${index}`} />
            <Button variant="ghost" size="icon" aria-label="Remover link" onClick={() => setDraft({ ...draft, links: draft.links.filter((_, i) => i !== index) })} data-testid={`button-remove-concessionaria-link-${index}`}><Trash2 /></Button>
          </div>
        ))}
        <label className="block space-y-1.5">
          <Label>Colar vários links</Label>
          <textarea
            value={pastedLinksText}
            onChange={(event) => setPastedLinksText(event.target.value)}
            placeholder={"Título do link | https://exemplo.com/norma.pdf\nPortal de solicitação | https://exemplo.com/portal"}
            rows={3}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
            aria-label="Links em linhas Título do link | URL"
            data-testid="textarea-concessionaria-links-batch"
          />
          <p className="text-xs text-muted-foreground">Revise as linhas abaixo. As linhas vazias serão ignoradas.</p>
          {pastedLines.length > 0 && (
            <ul className="space-y-1 text-xs">
              {pastedLines.map(({ line, index }) => {
                const issue = invalidPastedLinks.some((item) => item.index === index);
                return <li key={index} className={issue ? "text-destructive" : "text-muted-foreground"}>
                  Linha {index + 1}: {line} {issue ? "— corrija para Nome | URL válida" : "— pronta para salvar"}
                </li>;
              })}
            </ul>
          )}
        </label>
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
            <p className="text-xs text-muted-foreground">PDF, JPG ou PNG · até 50 MB por arquivo</p>
          </div>
        </div>
        {!savedId && <p className="text-xs text-muted-foreground">Salve o cadastro antes de anexar documentos.</p>}
        <ConcessionariaDocumentBatchUploader
          endpointBase={`/api/internal/concessionarias/${savedId ?? 0}/documents`}
          disabled={!savedId}
          onUploaded={(document) => {
            setDocuments((items) => items.some((item) => item.id === document.id) ? items : [...items, document]);
            void queryClient.invalidateQueries({ queryKey: ["internal-concessionarias"] });
            toast({ title: "Documento anexado", description: document.title });
          }}
        />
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
                {document.indexStatus === "no_text" ? " · Texto não reconhecido" : ""}
                {document.indexStatus === "not_supported" ? " · Reprocessar com OCR" : ""}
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
              {document.indexStatus !== "indexed" && (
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
        <Button disabled={save.isPending || !draft.name.trim() || draft.state.trim().length !== 2} onClick={validateAndSave} data-testid="button-save-concessionaria">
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
  const [searchingConcessionariaId, setSearchingConcessionariaId] = useState<number | null>(null);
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
        concessionarias={data}
      />
      <ConcessionariaAneelDocuments />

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
                {(row.contacts?.length ?? 0) > 0 && (
                  <div className="space-y-1 border-t border-white/5 pt-2">
                    {row.contacts.map((contact, index) => (
                      <p key={index} className="text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">{contact.name}</span>
                        {contact.role ? ` · ${contact.role}` : ""}
                        {contact.phone ? ` · ${contact.phone}` : ""}
                        {contact.email ? ` · ${contact.email}` : ""}
                      </p>
                    ))}
                  </div>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  onClick={() => setSearchingConcessionariaId((id) => id === row.id ? null : row.id)}
                  data-testid={`button-search-norms-concessionaria-${row.id}`}
                >
                  <Search className="h-4 w-4" />
                  {searchingConcessionariaId === row.id ? "Fechar busca" : "Pesquisar normas desta concessionária"}
                </Button>
                {searchingConcessionariaId === row.id && (
                  <div className="mt-3">
                    <ConcessionariaNormSearch
                      searchEndpoint="/api/internal/concessionarias/normas/search"
                      answerEndpoint="/api/internal/concessionarias/normas/answer"
                      fixedScope={{ type: "concessionaria", id: row.id }}
                    />
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </InternalLayout>
  );
}
