import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, RotateCw, Trash2 } from "lucide-react";
import { ConcessionariaDocumentBatchUploader, MAX_CONCESSIONARIA_DOCUMENT_SIZE_BYTES, type UploadedConcessionariaDocument } from "@/components/concessionaria-document-batch-uploader";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/internal-api";

export function ConcessionariaAneelDocuments() {
  const queryClient = useQueryClient();
  const { data = [], isLoading, isError } = useQuery<UploadedConcessionariaDocument[]>({
    queryKey: ["internal-aneel-documents"],
    queryFn: () => api.get<UploadedConcessionariaDocument[]>("/internal/concessionarias/aneel/documents"),
    refetchInterval: (query) => query.state.data?.some((document) => ["pending", "indexing"].includes(document.indexStatus)) ? 5000 : false,
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/internal/concessionarias/aneel/documents/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["internal-aneel-documents"] }),
  });
  const reindex = useMutation({
    mutationFn: (id: number) => api.post(`/internal/concessionarias/aneel/documents/${id}/index`, {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["internal-aneel-documents"] }),
  });
  const replace = useMutation({
    mutationFn: async ({ documentId, file }: { documentId: number; file: File }) => {
      if (file.size > MAX_CONCESSIONARIA_DOCUMENT_SIZE_BYTES) {
        throw new Error("O arquivo excede o limite de 50 MB.");
      }
      const uploadRequest = await fetch(`/api/internal/concessionarias/aneel/documents/${documentId}/upload-url`, {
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
      if (!stored.ok) throw new Error("Falha ao enviar o arquivo.");
      const response = await fetch(`/api/internal/concessionarias/aneel/documents/${documentId}`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: file.name, contentType: file.type, objectPath: uploadData.objectPath }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message ?? "Não foi possível substituir o arquivo.");
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["internal-aneel-documents"] }),
  });

  return (
    <section className="mb-6 rounded-2xl border border-primary/20 bg-card p-5 sm:p-6" data-testid="panel-aneel-documents">
      <div className="mb-4">
        <h2 className="text-lg font-medium text-foreground">Normas gerais da ANEEL</h2>
        <p className="mt-1 text-xs text-muted-foreground">Esses documentos ficam separados das referências das concessionárias.</p>
      </div>
      <ConcessionariaDocumentBatchUploader
        endpointBase="/api/internal/concessionarias/aneel/documents"
        onUploaded={() => void queryClient.invalidateQueries({ queryKey: ["internal-aneel-documents"] })}
      />
      <div className="mt-5 space-y-2">
        {isLoading && <p className="text-xs text-muted-foreground">Carregando documentos…</p>}
        {isError && <p className="text-xs text-destructive" role="alert">Não foi possível carregar os documentos da ANEEL.</p>}
        {!isLoading && !isError && data.length === 0 && (
          <p className="text-xs text-muted-foreground">Nenhum documento geral da ANEEL cadastrado.</p>
        )}
        {data.map((document) => (
          <div key={document.id} className="flex items-start justify-between gap-3 rounded-lg bg-background/50 px-3 py-2" data-testid={`row-aneel-document-${document.id}`}>
            <div className="min-w-0">
              <a href={`/api/internal/concessionarias/aneel/documents/${document.id}/download`} className="flex items-center gap-2 truncate text-sm text-primary hover:underline">
                <FileText className="h-4 w-4 shrink-0" />{document.title}
              </a>
              <p className="ml-6 text-[11px] text-muted-foreground">
                {document.name}
                {document.versionLabel ? ` · ${document.versionLabel}` : ""}
                {document.referenceDate ? ` · ${new Date(`${document.referenceDate}T00:00:00`).toLocaleDateString("pt-BR")}` : ""}
                {document.indexStatus === "indexed" ? " · Indexado" : ` · ${document.indexStatus}`}
              </p>
              {document.indexError && <p className="ml-6 text-[11px] text-amber-300">{document.indexError}</p>}
              {document.sourceUrl && <a className="ml-6 text-[11px] text-muted-foreground hover:text-primary" href={document.sourceUrl} target="_blank" rel="noreferrer">Fonte oficial</a>}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <label className="inline-flex min-h-8 cursor-pointer items-center rounded-md border border-white/10 px-3 text-xs hover:bg-white/5">
                Substituir
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  className="sr-only"
                  disabled={replace.isPending}
                  aria-label={`Substituir arquivo de ${document.title}`}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) replace.mutate({ documentId: document.id, file });
                    event.currentTarget.value = "";
                  }}
                />
              </label>
              {document.indexStatus !== "indexed" && (
                <Button variant="outline" size="sm" disabled={reindex.isPending} onClick={() => reindex.mutate(document.id)} aria-label={`Indexar ${document.title}`}>
                  <RotateCw className="h-4 w-4" /> Tentar indexar
                </Button>
              )}
              <Button variant="ghost" size="icon" disabled={remove.isPending} aria-label={`Excluir ${document.title}`} onClick={() => {
                if (window.confirm(`Excluir a referência ${document.title}?`)) remove.mutate(document.id);
              }}>
                <Trash2 />
              </Button>
            </div>
          </div>
        ))}
        {replace.isError && <p className="text-xs text-destructive" role="alert">{replace.error.message}</p>}
      </div>
    </section>
  );
}
