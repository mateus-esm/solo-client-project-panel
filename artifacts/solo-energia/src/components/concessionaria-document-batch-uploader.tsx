import { useMemo, useState } from "react";
import { Loader2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { uploadBatchIndependently } from "@/lib/concessionaria-document-batch";

export type UploadedConcessionariaDocument = {
  id: number;
  concessionariaId: number | null;
  name: string;
  title: string;
  contentType: string;
  sourceUrl: string | null;
  versionLabel: string | null;
  referenceDate: string | null;
  indexStatus: string;
  indexError: string | null;
  createdAt: string;
};

type BatchItem = {
  key: string;
  uploadKey: string;
  file: File;
  title: string;
  status: "queued" | "uploading" | "completed" | "failed" | "invalid";
  error?: string;
};

const ACCEPTED_TYPES = new Set(["application/pdf", "image/jpeg", "image/png"]);
export const MAX_CONCESSIONARIA_DOCUMENT_SIZE_BYTES = 50 * 1024 * 1024;

export function ConcessionariaDocumentBatchUploader({
  endpointBase,
  disabled = false,
  onUploaded,
}: {
  endpointBase: string;
  disabled?: boolean;
  onUploaded: (document: UploadedConcessionariaDocument) => void;
}) {
  const [items, setItems] = useState<BatchItem[]>([]);
  const [sourceUrl, setSourceUrl] = useState("");
  const [versionLabel, setVersionLabel] = useState("");
  const [referenceDate, setReferenceDate] = useState("");
  const [uploading, setUploading] = useState(false);
  const [metadataError, setMetadataError] = useState("");

  const pendingCount = useMemo(() => items.filter((item) => item.status === "queued" || item.status === "failed").length, [items]);
  const completedCount = items.filter((item) => item.status === "completed").length;
  const progressCount = items.filter((item) => item.status === "completed" || item.status === "uploading").length;

  function addFiles(files: FileList | null) {
    if (!files) return;
    const newItems: BatchItem[] = Array.from(files).map((file) => ({
      key: crypto.randomUUID(),
      uploadKey: crypto.randomUUID(),
      file,
      title: file.name.replace(/\.[^.]+$/, "").slice(0, 180),
      status: ACCEPTED_TYPES.has(file.type) && file.size <= MAX_CONCESSIONARIA_DOCUMENT_SIZE_BYTES ? "queued" : "invalid",
      error: !ACCEPTED_TYPES.has(file.type)
        ? "Formato não permitido. Use PDF, JPG ou PNG."
        : file.size > MAX_CONCESSIONARIA_DOCUMENT_SIZE_BYTES
          ? "O arquivo excede o limite de 50 MB."
          : undefined,
    }));
    setItems((current) => [...current, ...newItems]);
  }

  function updateItem(key: string, patch: Partial<Pick<BatchItem, "title" | "status" | "error">>) {
    setItems((current) => current.map((item) => item.key === key ? { ...item, ...patch } : item));
  }

  async function uploadItem(item: BatchItem) {
    if (!item.title.trim()) throw new Error("Informe o título deste arquivo.");
    const requestUpload = await fetch(`${endpointBase}/upload-url`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: item.file.name,
        contentType: item.file.type,
        size: item.file.size,
        uploadKey: item.uploadKey,
      }),
    });
    const uploadData = await requestUpload.json().catch(() => ({}));
    if (!requestUpload.ok) throw new Error(uploadData.message ?? "Não foi possível preparar o envio.");
    if (uploadData.alreadyUploaded && uploadData.existingDocument) {
      return uploadData.existingDocument as UploadedConcessionariaDocument;
    }

    const stored = await fetch(uploadData.uploadURL, {
      method: "PUT",
      body: item.file,
      headers: { "Content-Type": item.file.type },
    });
    if (!stored.ok) throw new Error("Falha ao enviar o arquivo para o armazenamento.");

    const register = await fetch(`${endpointBase}/register`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        objectPath: uploadData.objectPath,
        name: item.file.name,
        contentType: item.file.type,
        title: item.title.trim(),
        sourceUrl: sourceUrl.trim(),
        versionLabel: versionLabel.trim(),
        referenceDate,
        uploadKey: item.uploadKey,
      }),
    });
    const document = await register.json().catch(() => ({}));
    if (!register.ok) throw new Error(document.message ?? "Não foi possível salvar os dados do documento.");
    return document as UploadedConcessionariaDocument;
  }

  async function uploadPending() {
    const queue = items.filter((item) => item.status === "queued" || item.status === "failed");
    if (queue.some((item) => !item.title.trim())) {
      setMetadataError("Preencha o título de cada arquivo antes de enviar.");
      return;
    }
    setMetadataError("");
    setUploading(true);
    await uploadBatchIndependently(
      queue,
      async (item) => {
        updateItem(item.key, { status: "uploading", error: undefined });
        return uploadItem(item);
      },
      (outcome) => {
        if (outcome.status === "completed") {
          updateItem(outcome.item.key, { status: "completed", error: undefined });
          onUploaded(outcome.value);
        } else {
          updateItem(outcome.item.key, { status: "failed", error: outcome.error });
        }
      },
    );
    setUploading(false);
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1.5 sm:col-span-2">
          <Label>Origem oficial comum (opcional)</Label>
          <Input type="url" value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} placeholder="https://..." />
        </label>
        <label className="space-y-1.5">
          <Label>Versão comum (opcional)</Label>
          <Input value={versionLabel} onChange={(event) => setVersionLabel(event.target.value)} maxLength={100} placeholder="Ex.: Revisão 3" />
        </label>
        <label className="space-y-1.5">
          <Label>Data comum (opcional)</Label>
          <Input type="date" value={referenceDate} onChange={(event) => setReferenceDate(event.target.value)} />
        </label>
      </div>

      <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-white/10 px-3 py-2 text-xs hover:bg-white/5">
        <Upload className="h-4 w-4" />
        Selecionar vários PDFs ou imagens
        <input
          type="file"
          multiple
          accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
          className="sr-only"
          disabled={disabled || uploading}
          onChange={(event) => {
            addFiles(event.target.files);
            event.currentTarget.value = "";
          }}
          data-testid="input-upload-concessionaria-document-batch"
        />
      </label>

      {items.length > 0 && (
        <div className="space-y-2">
          {items.map((item) => (
            <div key={item.key} className="rounded-lg border border-white/10 p-3" data-testid={`batch-file-${item.key}`}>
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="truncate text-xs text-muted-foreground">{item.file.name}</p>
                  <Label htmlFor={`concessionaria-document-title-${item.key}`}>Título do arquivo *</Label>
                  <Input
                    id={`concessionaria-document-title-${item.key}`}
                    value={item.title}
                    onChange={(event) => updateItem(item.key, { title: event.target.value })}
                    maxLength={180}
                    placeholder="Ex.: Norma técnica de conexão"
                    aria-label={`Título de ${item.file.name}`}
                    disabled={item.status === "completed" || uploading}
                  />
                  <p className={`text-xs ${item.status === "failed" || item.status === "invalid" ? "text-destructive" : item.status === "completed" ? "text-emerald-400" : "text-muted-foreground"}`}>
                    {item.status === "queued" && "Aguardando envio"}
                    {item.status === "uploading" && "Enviando e indexando…"}
                    {item.status === "completed" && "Enviado e salvo"}
                    {item.status === "failed" && (item.error ?? "Falha no envio")}
                    {item.status === "invalid" && item.error}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remover ${item.file.name}`}
                  disabled={uploading || item.status === "uploading"}
                  onClick={() => setItems((current) => current.filter((candidate) => candidate.key !== item.key))}
                >
                  <X />
                </Button>
              </div>
            </div>
          ))}
          {(uploading || completedCount > 0) && (
            <div className="space-y-1" role="status" aria-live="polite">
              <div className="h-2 overflow-hidden rounded-full bg-white/10">
                <div className="h-full bg-primary transition-all" style={{ width: `${Math.round((progressCount / items.length) * 100)}%` }} />
              </div>
              <p className="text-xs text-muted-foreground">
                {uploading ? `Processando ${progressCount} de ${items.length} arquivos…` : `${completedCount} de ${items.length} arquivos concluídos`}
              </p>
            </div>
          )}
          {metadataError && <p className="text-xs text-destructive" role="alert">{metadataError}</p>}
          <Button type="button" variant="outline" size="sm" disabled={disabled || uploading || pendingCount === 0} onClick={uploadPending} data-testid="button-upload-concessionaria-document-batch">
            {uploading ? <Loader2 className="animate-spin" /> : <Upload />}
            {uploading ? "Enviando lote…" : items.some((item) => item.status === "failed") ? "Reenviar pendentes" : "Enviar arquivos"}
          </Button>
        </div>
      )}
    </div>
  );
}
