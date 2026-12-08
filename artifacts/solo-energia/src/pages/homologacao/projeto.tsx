import { useState } from "react";
import { Link, useRoute } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Zap,
  MapPin,
  Calendar,
  FileText,
  Wallet,
  Loader2,
  NotebookPen,
  Download,
  CheckSquare,
  ExternalLink,
  Building2,
} from "lucide-react";
import { HomologacaoLayout } from "@/components/homologacao-layout";
import { ProcessoFicha } from "@/components/processo-ficha";
import { HomologacaoPlantSheet } from "@/components/homologacao-plant-sheet";
import { useToast } from "@/hooks/use-toast";
import { trackEvent } from "@/lib/analytics";
import { formatBRL, type InternalProject } from "@/lib/internal-api";
import { isHomologacaoWorkflowDocumentName } from "@workspace/db/homologacao-workflow";
import type { HomologacaoPlant } from "@/lib/homologacao-api";
import { parseRateioUnits } from "@/lib/client-intake-rateio";

// ─── Types ────────────────────────────────────────────────────────────────────

interface Document {
  id: number;
  name: string;
  type: string;
  category: string;
  displayCategory: string | null;
  required: boolean;
  description: string | null;
  fileUrl: string | null;
  uploadedAt: string | null;
  signatureStatus?: string | null;
  signatureApplicable?: boolean | null;
}

interface Service {
  id: number;
  name: string;
  tipoServico: string | null;
  status: string;
  statusPagamento: string;
  pagamentoRealizado: boolean;
}

interface ProjectDetail {
  project: InternalProject;
  plant: HomologacaoPlant | null;
  concessionaria: {
    id: number;
    name: string;
    state: string;
    trackingUrl: string | null;
    portalUrl: string | null;
    links: Array<{ label: string; url: string }> | null;
    contacts: Array<{ name: string; role?: string | null; phone?: string | null; email?: string | null; notes?: string | null }> | null;
    documents: Array<{
      id: number;
      name: string;
      title: string;
      contentType: string;
      sourceUrl: string | null;
      versionLabel: string | null;
      referenceDate: string | null;
      downloadUrl: string;
    }>;
  } | null;
  checklist: Array<{ id: number }>;
  documents: Document[];
  services: Service[];
  clientIntake: { status: string; data: Record<string, unknown> } | null;
  contract: {
    id: number;
    status: string;
    content: string;
    contractVersion: number;
    templateCode: string | null;
    templateVersion: number | null;
    signerName: string | null;
    signerCpf: string | null;
    signedAt: string | null;
  } | null;
  contractAccepted: boolean;
}

// ─── Fetch helpers ─────────────────────────────────────────────────────────────

async function fetchProjectDetail(id: number): Promise<ProjectDetail> {
  const res = await fetch(`/api/homologacao/projects/${id}`, { credentials: "include" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message ?? "Erro ao carregar projeto");
  }
  return res.json();
}

async function patchProject(id: number, body: Record<string, unknown>) {
  const res = await fetch(`/api/homologacao/projects/${id}`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message ?? "Erro ao atualizar projeto");
  }
  return res.json();
}

async function signProjectContract(projectId: number, body: { fullName: string; cpf: string; confirm: true; contractId: number }) {
  const res = await fetch(`/api/homologacao/projects/${projectId}/contract/sign`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message ?? "Não foi possível assinar o contrato");
  return data;
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function NotesEditor({
  projectId,
  initialNotes,
  onUpdated,
}: {
  projectId: number;
  initialNotes: string | null;
  onUpdated: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [notes, setNotes] = useState(initialNotes ?? "");
  const { toast } = useToast();

  const mutation = useMutation({
    mutationFn: () => patchProject(projectId, { notes }),
    onSuccess: () => {
      setEditing(false);
      onUpdated();
      toast({ title: "Observações salvas" });
    },
    onError: (err: Error) =>
      toast({ title: "Erro", description: err.message, variant: "destructive" }),
  });

  if (!editing) {
    return (
      <div className="bg-background/50 rounded-2xl p-4">
        <div className="flex items-center justify-between mb-2">
          <p className="text-xs text-muted-foreground flex items-center gap-1">
            <NotebookPen className="w-3 h-3" /> Observações
          </p>
          <button
            onClick={() => setEditing(true)}
            className="text-xs text-primary hover:underline"
          >
            {notes ? "Editar" : "Adicionar"}
          </button>
        </div>
        <p className="text-sm text-foreground whitespace-pre-wrap">
          {notes || <span className="text-muted-foreground italic">Nenhuma observação</span>}
        </p>
      </div>
    );
  }

  return (
    <div className="bg-background/50 rounded-2xl p-4">
      <p className="text-xs text-muted-foreground mb-2 flex items-center gap-1">
        <NotebookPen className="w-3 h-3" /> Observações
      </p>
      <textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        rows={4}
        className="w-full bg-background border border-white/10 rounded-xl px-3 py-2 text-sm text-foreground focus:outline-none focus:border-primary/50 resize-none"
        placeholder="Adicione observações sobre este projeto…"
      />
      <div className="flex gap-2 mt-2 justify-end">
        <button
          onClick={() => {
            setNotes(initialNotes ?? "");
            setEditing(false);
          }}
          className="text-xs text-muted-foreground hover:text-foreground px-3 py-1.5"
        >
          Cancelar
        </button>
        <button
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending}
          className="text-xs bg-primary text-primary-foreground rounded-lg px-3 py-1.5 disabled:opacity-50 flex items-center gap-1"
        >
          {mutation.isPending && <Loader2 className="w-3 h-3 animate-spin" />}
          Salvar
        </button>
      </div>
    </div>
  );
}

function ClientIntakePanel({ intake }: { intake: ProjectDetail["clientIntake"] }) {
  const d = intake?.data ?? {};
  const rateioUnits = parseRateioUnits(d);
  const displayValue = (value: unknown) =>
    typeof value === "string" || typeof value === "number" ? String(value) : "";
  const rows = [
    ["Titular", displayValue(d.nomeCompleto)],
    ["CPF/CNPJ", displayValue(d.cpf)],
    ["RG/CNH", displayValue(d.rgCnh)],
    ["Titularidade", displayValue(d.titularidadeUnidadeConsumidora)],
    ["Endereço da instalação", displayValue(d.enderecoInstalacao)],
    ["Telefone", displayValue(d.telefone)],
    ["E-mail", displayValue(d.email)],
    ["UC titular", displayValue(d.numeroUnidadeConsumidora)],
  ].filter(([, v]) => Boolean(v));
  return (
    <div className="bg-card border border-white/5 rounded-3xl p-6">
      <h2 className="text-sm font-medium text-foreground mb-1">Dados preenchidos pelo cliente</h2>
      <p className="text-xs text-muted-foreground mb-4">
        {!intake
          ? "O cliente ainda não iniciou o formulário."
          : intake.status === "submitted"
            ? "Formulário enviado pelo cliente."
            : "Rascunho — o cliente ainda não enviou o formulário."}
      </p>
      {rows.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3">
          {rows.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <p className="text-[11px] text-muted-foreground">{label}</p>
              <p className="text-sm text-foreground mt-0.5 break-words">{value}</p>
            </div>
          ))}
        </div>
      )}
      {rateioUnits.length > 0 && (
        <div className="mt-5 border-t border-white/5 pt-5">
          <p className="mb-3 text-xs uppercase tracking-wider text-muted-foreground">Unidades para rateio</p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {rateioUnits.map((unit, index) => (
              <div key={unit.id} className="rounded-xl bg-background/50 px-3 py-3" data-testid={`technician-rateio-unit-${index + 1}`}>
                <p className="text-xs font-semibold text-foreground">Unidade {index + 1} · {unit.numero || "Número não informado"}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Troca de titularidade: {unit.trocaTitularidade === "sim" ? "Sim" : unit.trocaTitularidade === "nao" ? "Não" : "Não informado"}
                  {unit.dataTrocaTitularidade
                    ? ` · ${unit.trocaTitularidade === "sim" ? "Concluída em" : "Previsão"} ${new Date(`${unit.dataTrocaTitularidade}T00:00:00`).toLocaleDateString("pt-BR")}`
                    : ""}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function DocumentsPanel({
  projectId,
  documents,
  locked,
  onUploaded,
}: {
  projectId: number;
  documents: Document[];
  locked: boolean;
  onUploaded: () => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [uploadingId, setUploadingId] = useState<number | null>(null);
  const required = documents.filter((d) => d.required);
  const optional = documents.filter((d) => !d.required);

  async function uploadDocument(document: Document, file: File) {
    setUploadingId(document.id);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch(
        `/api/homologacao/projects/${projectId}/documents/${document.id}/upload`,
        { method: "POST", credentials: "include", body: form },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.message ?? "Não foi possível enviar o documento.");
      }
      onUploaded();
      queryClient.invalidateQueries({ queryKey: ["homologacao-kanban"] });
      toast({ title: "Documento enviado", description: "O checklist da fase será atualizado automaticamente." });
    } catch (error) {
      toast({
        title: "Falha no envio",
        description: error instanceof Error ? error.message : "Não foi possível enviar o documento.",
        variant: "destructive",
      });
    } finally {
      setUploadingId(null);
    }
  }

  async function setRateioApplicability(document: Document, applicable: boolean) {
    try {
      const response = await fetch(
        `/api/homologacao/projects/${projectId}/documents/${document.id}/applicability`,
        {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ applicable }),
        },
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.message ?? "Não foi possível atualizar o Rateio.");
      }
      onUploaded();
      queryClient.invalidateQueries({ queryKey: ["homologacao-kanban"] });
      toast({ title: applicable ? "Rateio marcado como aplicável" : "Rateio marcado como não aplicável" });
    } catch (error) {
      toast({
        title: "Falha ao atualizar o Rateio",
        description: error instanceof Error ? error.message : "Tente novamente.",
        variant: "destructive",
      });
    }
  }

  function signatureStatusLabel(doc: Document): string {
    const status = doc.signatureStatus ?? (doc.fileUrl ? "awaiting_release" : "pending");
    const labels: Record<string, string> = {
      pending: "Aguardando anexo",
      awaiting_release: "Aguardando liberação",
      preparing: "Preparando assinatura",
      sent: "Enviado para assinatura",
      signed: "Assinado",
      refused: "Recusado",
      expired: "Expirado",
      not_applicable: "Não se aplica",
      client_signed_pending_review: "Reenvio do cliente aguardando conferência",
    };
    return labels[status] ?? "Aguardando liberação";
  }

  function DocRow({ doc }: { doc: Document }) {
    const isRateio = /rateio/i.test(doc.name);
    const canUpload = !locked
      && doc.category !== "entrada"
      && isHomologacaoWorkflowDocumentName(doc.name)
      && (!isRateio || doc.signatureApplicable === true);
    const isSignatureDoc = /fsa|art|rateio/i.test(doc.name);
    return (
      <div className="flex items-center justify-between gap-3 bg-background/50 rounded-xl px-4 py-3">
        <div className="min-w-0">
          <p className="text-sm text-foreground truncate">{doc.name}</p>
          <p className="text-xs text-muted-foreground">
            {isSignatureDoc ? signatureStatusLabel(doc) : doc.type}
          </p>
          {isRateio && !locked && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-muted-foreground">Este projeto usa Rateio?</span>
              <button
                type="button"
                onClick={() => void setRateioApplicability(doc, true)}
                className={`rounded-md px-2 py-1 text-[11px] ${doc.signatureApplicable === true ? "bg-primary/15 text-primary" : "bg-white/5 text-muted-foreground hover:text-foreground"}`}
              >
                Sim
              </button>
              <button
                type="button"
                onClick={() => void setRateioApplicability(doc, false)}
                className={`rounded-md px-2 py-1 text-[11px] ${doc.signatureApplicable === false ? "bg-primary/15 text-primary" : "bg-white/5 text-muted-foreground hover:text-foreground"}`}
              >
                Não
              </button>
            </div>
          )}
        </div>
        <div className="shrink-0 flex items-center gap-2">
          {doc.fileUrl ? (
            <a
              href={doc.fileUrl}
              download={doc.name}
              className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
            >
              <Download className="w-3.5 h-3.5" /> Baixar
            </a>
          ) : (
            <span className="text-xs text-muted-foreground">Pendente</span>
          )}
          {canUpload && (
            <label className="inline-flex min-h-9 cursor-pointer items-center rounded-lg border border-primary/25 px-2.5 text-xs font-medium text-primary hover:bg-primary/10">
              {uploadingId === doc.id ? "Enviando…" : doc.fileUrl ? "Substituir" : "Enviar arquivo"}
              <input
                type="file"
                accept=".pdf,.jpg,.jpeg,.png"
                className="sr-only"
                disabled={uploadingId === doc.id}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void uploadDocument(doc, file);
                  event.target.value = "";
                }}
                aria-label={`${doc.fileUrl ? "Substituir" : "Enviar"} ${doc.name}`}
              />
            </label>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-card border border-white/5 rounded-3xl p-6">
      <h2 className="text-sm font-medium text-foreground flex items-center gap-2 mb-4">
        <FileText className="w-4 h-4 text-primary" /> Documentos
      </h2>
      {locked ? (
        <p className="text-sm text-muted-foreground">Assine o contrato do serviço para liberar os arquivos do projeto.</p>
      ) : documents.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum documento cadastrado.</p>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            Anexe o projeto elétrico e as versões assinadas de FSA, ART e Rateio. O checklist é atualizado automaticamente.
          </p>
          {required.length > 0 && (
            <>
              <p className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                Obrigatórios
              </p>
              {required.map((d) => (
                <DocRow key={d.id} doc={d} />
              ))}
            </>
          )}
          {optional.length > 0 && (
            <>
              <p className="text-xs text-muted-foreground uppercase tracking-wide mb-1 mt-3">
                Opcionais
              </p>
              {optional.map((d) => (
                <DocRow key={d.id} doc={d} />
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function HomologacaoContractPanel({
  project,
  contract,
  accepted,
  onSigned,
}: {
  project: InternalProject;
  contract: ProjectDetail["contract"];
  accepted: boolean;
  onSigned: () => void;
}) {
  const { toast } = useToast();
  const [fullName, setFullName] = useState("");
  const [cpf, setCpf] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [signError, setSignError] = useState("");
  const sign = useMutation({
    mutationFn: () => signProjectContract(project.id, { fullName, cpf, confirm: true, contractId: contract!.id }),
    onSuccess: () => {
      setSignError("");
      trackEvent("homologacao_contract_signed");
      onSigned();
      toast({ title: "Contrato assinado", description: "Os arquivos do projeto foram liberados." });
    },
    onError: (err: Error) => {
      setSignError(err.message);
      toast({ title: "Erro ao assinar", description: err.message, variant: "destructive" });
    },
  });
  const cpfAudit = contract?.signerCpf
    ? `***.***.***-${contract.signerCpf.replace(/\D/g, "").slice(-2)}`
    : null;

  return (
    <section className="overflow-hidden bg-card border border-primary/20 rounded-3xl mb-5" aria-labelledby="homologation-contract-title">
      <div className="border-b border-white/5 bg-primary/[0.04] px-5 py-5 sm:px-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Solo Energia · Documento para revisão</p>
            <h2 id="homologation-contract-title" className="mt-2 text-lg font-display font-semibold text-foreground">Contrato do serviço de homologação</h2>
            <p className="mt-1 text-sm text-muted-foreground">Confira os dados do projeto e leia o texto completo antes de assinar.</p>
          </div>
          <span aria-live="polite" className={`rounded-full border px-3 py-1 text-xs ${accepted ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400" : contract ? "border-amber-500/30 bg-amber-500/10 text-amber-300" : "border-white/10 bg-background/50 text-muted-foreground"}`}>
            {accepted ? "Assinado" : contract ? "Aguardando assinatura" : "Aguardando preparação"}
          </span>
        </div>
      </div>
      <div className="space-y-5 p-5 sm:p-7">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="homologation-contract-summary">
          <div className="rounded-xl bg-background/60 p-3">
            <p className="text-[11px] text-muted-foreground">Cliente / projeto</p>
            <p className="mt-1 break-words text-sm font-medium text-foreground">{project.clientName} · #{project.id}</p>
          </div>
          <div className="rounded-xl bg-background/60 p-3">
            <p className="text-[11px] text-muted-foreground">Local</p>
            <p className="mt-1 break-words text-sm font-medium text-foreground">{[project.city, project.state].filter(Boolean).join("/") || "—"}</p>
          </div>
          <div className="rounded-xl bg-background/60 p-3">
            <p className="text-[11px] text-muted-foreground">Valor acordado</p>
            <p className="mt-1 text-sm font-semibold text-foreground">{formatBRL(project.homologacaoValor)}</p>
          </div>
          <div className="rounded-xl bg-background/60 p-3">
            <p className="text-[11px] text-muted-foreground">Forma de pagamento</p>
            <p className="mt-1 break-words text-sm font-medium text-foreground">{project.homologacaoFormaPagamento || "—"}</p>
          </div>
        </div>
      {accepted ? (
        <div>
          <p className="text-sm font-medium text-emerald-400" data-testid="homologation-contract-signed">Contrato assinado por {contract?.signerName ?? "você"}. Os arquivos do projeto estão liberados.</p>
          <details className="mt-4 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.04] p-4">
            <summary className="cursor-pointer text-sm font-medium text-foreground">Consultar o texto exato assinado</summary>
            <article data-testid="homologation-signed-contract-content" aria-label="Texto exato do contrato assinado" className="mt-4 max-h-[32rem] overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-background px-4 py-4 text-sm leading-7 text-foreground">
              {contract?.content}
            </article>
            <p className="mt-3 text-xs text-muted-foreground">
              CPF {cpfAudit ?? "não informado"} · Assinado em {contract?.signedAt ? new Date(contract.signedAt).toLocaleString("pt-BR") : "data não informada"} · Versão {contract?.contractVersion ?? "—"} · Modelo {contract?.templateVersion ?? "—"}
            </p>
          </details>
        </div>
      ) : !contract ? (
        <p className="rounded-xl border border-white/10 bg-background/50 p-4 text-sm text-muted-foreground">O contrato ficará disponível aqui depois que a equipe administrativa preparar o aceite.</p>
      ) : (
        <>
          <article data-testid="homologation-pending-contract-content" aria-label="Texto do contrato para revisão" className="max-h-[32rem] overflow-y-auto whitespace-pre-wrap break-words rounded-2xl border border-white/10 bg-[#fffdf8] p-5 text-sm leading-7 text-slate-800 shadow-inner sm:p-7">
            {contract.content}
          </article>
          <p className="text-xs text-muted-foreground">
            Versão do contrato {contract.contractVersion} · Modelo {contract.templateVersion ?? "anterior"}
          </p>
          <p className="rounded-lg border border-amber-500/25 bg-amber-500/[0.06] p-3 text-xs leading-relaxed text-amber-200">
            Este texto-base é uma minuta operacional e requer revisão jurídica. A assinatura registra seu aceite, mas não representa garantia de validade legal.
          </p>
          <form className="rounded-2xl border border-white/10 bg-background/40 p-4 sm:p-5" onSubmit={(event) => { event.preventDefault(); sign.mutate(); }} data-testid="homologation-contract-sign-form">
            <h3 className="text-sm font-semibold text-foreground">Assinatura do responsável</h3>
            <p className="mt-1 text-xs text-muted-foreground">Informe seu nome completo e CPF para registrar o aceite deste projeto.</p>
            <div className="grid gap-3 mt-4 md:grid-cols-2">
              <div>
                <label htmlFor="homologation-contract-name" className="text-xs font-medium text-foreground">Nome completo</label>
                <input id="homologation-contract-name" data-testid="input-homologation-signer-name" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Nome e sobrenome" autoComplete="name" required maxLength={160} className="mt-1 w-full bg-background border border-white/10 rounded-xl px-3 py-2.5 text-sm text-foreground" />
              </div>
              <div>
                <label htmlFor="homologation-contract-cpf" className="text-xs font-medium text-foreground">CPF</label>
                <input id="homologation-contract-cpf" data-testid="input-homologation-signer-cpf" value={cpf} onChange={(e) => setCpf(e.target.value)} placeholder="000.000.000-00" inputMode="numeric" autoComplete="off" required aria-describedby="homologation-cpf-help" className="mt-1 w-full bg-background border border-white/10 rounded-xl px-3 py-2.5 text-sm text-foreground" />
                <p id="homologation-cpf-help" className="mt-1 text-[11px] text-muted-foreground">Digite os 11 números do CPF.</p>
              </div>
            </div>
          <label className="flex items-start gap-3 mt-4 rounded-xl border border-white/10 p-3 text-sm leading-relaxed text-foreground">
            <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-primary" />
            <span>Li o texto acima, aceito as condições deste contrato e autorizo o registro da minha assinatura eletrônica.</span>
          </label>
          {signError && <p role="alert" data-testid="homologation-sign-error" className="mt-3 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{signError}</p>}
          <button
            type="submit"
            disabled={!confirm || !fullName.trim() || !cpf.trim() || sign.isPending}
            className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            {sign.isPending ? <><Loader2 className="h-4 w-4 animate-spin" /> Registrando assinatura…</> : "Assinar e liberar arquivos"}
          </button>
          </form>
        </>
      )}
      </div>
    </section>
  );
}

function PaymentPanel({ services }: { services: Service[] }) {
  const relevant = services.filter(
    (s) => !s.tipoServico || s.tipoServico === "Homologação" || s.tipoServico === "Projeto"
  );
  const total = relevant.length;
  const paid = relevant.filter((s) => s.pagamentoRealizado).length;
  const pending = total - paid;

  return (
    <div className="bg-card border border-white/5 rounded-3xl p-6">
      <h2 className="text-sm font-medium text-foreground flex items-center gap-2 mb-4">
        <Wallet className="w-4 h-4 text-primary" /> Honorários / Pagamentos
      </h2>

      {relevant.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum serviço vinculado.</p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3 mb-4">
            <div className="bg-background/50 rounded-2xl p-3 text-center">
              <p className="text-xs text-muted-foreground mb-1">Serviços</p>
              <p className="text-sm font-medium text-foreground">{total}</p>
            </div>
            <div className="bg-background/50 rounded-2xl p-3 text-center">
              <p className="text-xs text-muted-foreground mb-1">Pagos</p>
              <p className="text-sm font-medium text-green-400">{paid}</p>
            </div>
            <div className="bg-background/50 rounded-2xl p-3 text-center">
              <p className="text-xs text-muted-foreground mb-1">Pendentes</p>
              <p className={`text-sm font-medium ${pending > 0 ? "text-yellow-400" : "text-foreground"}`}>
                {pending}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            {relevant.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-3 bg-background/50 rounded-xl px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="text-sm text-foreground truncate">{s.name}</p>
                  <p className="text-xs text-muted-foreground">{s.tipoServico ?? "—"}</p>
                </div>
                <div className="text-right shrink-0">
                  <p
                    className={`text-xs ${
                      s.pagamentoRealizado ? "text-green-400" : "text-yellow-400"
                    }`}
                  >
                    {s.pagamentoRealizado ? "Pago" : s.statusPagamento}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function HomologacaoProjetoPage() {
  const [, params] = useRoute("/homologacao/projetos/:id");
  const projectId = Number(params?.id);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const queryKey = ["homologacao-project", projectId];

  const { data, isLoading } = useQuery<ProjectDetail>({
    queryKey,
    queryFn: () => fetchProjectDetail(projectId),
    enabled: Number.isFinite(projectId),
  });

  function invalidate() {
    queryClient.invalidateQueries({ queryKey });
    queryClient.invalidateQueries({ queryKey: ["homologacao-projects"] });
  }

  if (isLoading || !data) {
    return (
      <HomologacaoLayout>
        <div className="space-y-4">
          <div className="h-32 bg-card rounded-2xl border border-white/5 animate-pulse" />
          <div className="h-64 bg-card rounded-2xl border border-white/5 animate-pulse" />
        </div>
      </HomologacaoLayout>
    );
  }

  const { project, plant, concessionaria, documents, services, clientIntake, contract, contractAccepted } = data;
  const deadline =
    project.estimatedActivation ??
    (project as any).dataConclusaoPrevista ??
    (project as any).estimatedDate;

  return (
    <HomologacaoLayout>
      <Link href="/homologacao/projetos" className="inline-flex min-h-10 items-center gap-2 text-sm text-muted-foreground hover:text-foreground mb-4">
        <ArrowLeft className="w-4 h-4" /> Voltar à lista
      </Link>

      {/* Header card */}
      <div className="bg-card border border-white/10 rounded-3xl p-5 sm:p-6 md:p-8 mb-5">
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4 mb-6">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground mb-1">Projeto de homologação · #{project.id}</p>
            <h1 className="text-2xl sm:text-3xl font-display text-foreground mb-1 break-words">
              {project.clientName}
            </h1>
            <p className="text-sm text-muted-foreground break-all">{project.clientEmail}</p>
          </div>
        </div>

        {/* Stats row */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-3">
          <div className="min-w-0 bg-background/50 rounded-2xl p-3.5 sm:p-4">
            <Zap className="w-4 h-4 text-primary mb-2" />
            <p className="text-xs text-muted-foreground">Potência</p>
            <p className="text-foreground font-semibold tabular-nums">{project.systemPower} kWp</p>
          </div>
          <div className="min-w-0 bg-background/50 rounded-2xl p-3.5 sm:p-4">
            <MapPin className="w-4 h-4 text-primary mb-2" />
            <p className="text-xs text-muted-foreground">Local</p>
            <p className="text-foreground font-semibold break-words">
              {project.city}/{project.state}
            </p>
          </div>
          <div className="min-w-0 bg-background/50 rounded-2xl p-3.5 sm:p-4">
            <Calendar className="w-4 h-4 text-primary mb-2" />
            <p className="text-xs text-muted-foreground">Prazo</p>
            <p className="text-foreground font-semibold">{deadline ? new Date(`${deadline.slice(0, 10)}T00:00:00`).toLocaleDateString("pt-BR") : "—"}</p>
          </div>
          <div className="min-w-0 bg-background/50 rounded-2xl p-3.5 sm:p-4">
            <CheckSquare className="w-4 h-4 text-primary mb-2" />
            <p className="text-xs text-muted-foreground">Progresso</p>
            <p className="text-foreground font-semibold tabular-nums">{project.completionPercent}%</p>
          </div>
        </div>
      </div>

      {/* Pagamento do serviço de homologação */}
      {(project.homologacaoValor != null || project.homologacaoFormaPagamento) && (
        <div className="bg-card border border-white/5 rounded-3xl p-6 mb-5">
          <h2 className="text-sm font-medium text-foreground mb-3">Pagamento do serviço</h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="bg-background/50 rounded-2xl p-4">
              <p className="text-xs text-muted-foreground">Valor</p>
              <p className="text-foreground font-medium">{formatBRL(project.homologacaoValor)}</p>
            </div>
            <div className="bg-background/50 rounded-2xl p-4">
              <p className="text-xs text-muted-foreground">Status</p>
              <p className={project.homologacaoPago ? "text-energy-green font-medium" : "text-chart-3 font-medium"}>
                {project.homologacaoPago ? "Pago" : "Pendente"}
              </p>
            </div>
            <div className="bg-background/50 rounded-2xl p-4">
              <p className="text-xs text-muted-foreground">Forma</p>
              <p className="text-foreground font-medium">{project.homologacaoFormaPagamento ?? "—"}</p>
            </div>
            <div className="bg-background/50 rounded-2xl p-4">
              <p className="text-xs text-muted-foreground">Meus dados de pagamento</p>
              <Link href="/homologacao/financeiro" className="text-primary text-sm">Consultar no Financeiro</Link>
            </div>
          </div>
        </div>
      )}

      <HomologacaoContractPanel
        project={project}
        contract={contract}
        accepted={contractAccepted}
        onSigned={invalidate}
      />

      {/* Ficha do processo Enel */}
      <div className="mb-5">
        <ProcessoFicha
          projectId={project.id}
          basePath={`/homologacao/projects/${project.id}/processo`}
          uploadPath={`/homologacao/projects/${project.id}/processo/art-nf`}
        />
      </div>

      {/* Notes */}
      <div className="mb-5">
        <NotesEditor
          projectId={project.id}
          initialNotes={project.notes}
          onUpdated={invalidate}
        />
      </div>

      <div className="mb-5">
        <ClientIntakePanel intake={clientIntake} />
      </div>

      <HomologacaoPlantSheet
        projectId={project.id}
        plant={plant}
        onUpdated={invalidate}
      />

      {concessionaria && (
        <section className="mb-5 rounded-3xl border border-white/5 bg-card p-5 sm:p-6" data-testid="panel-project-concessionaria">
          <div className="mb-4 flex items-start gap-3">
            <Building2 className="mt-0.5 h-5 w-5 text-primary" />
            <div>
              <h2 className="text-base font-medium text-foreground">{concessionaria.name}</h2>
              <p className="text-xs text-muted-foreground">Concessionária · {concessionaria.state}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {concessionaria.trackingUrl && <a href={concessionaria.trackingUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-primary hover:underline"><ExternalLink className="h-4 w-4" /> Acompanhamento de solicitações</a>}
            {concessionaria.portalUrl && <a href={concessionaria.portalUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-primary hover:underline"><ExternalLink className="h-4 w-4" /> Portal de acesso</a>}
            {concessionaria.links?.map((link, index) => {
              const isNewAccessForm = /novo formulário de acesso/i.test(link.label);
              return (
                <a
                  key={index}
                  href={link.url}
                  target="_blank"
                  rel="noreferrer"
                  className={isNewAccessForm
                    ? "inline-flex min-h-10 items-center gap-2 rounded-xl border border-primary/30 bg-primary/10 px-3 text-sm font-medium text-primary hover:bg-primary/20"
                    : "inline-flex items-center gap-1.5 text-primary hover:underline"}
                  data-testid={isNewAccessForm ? `button-project-new-access-form-${project.id}` : undefined}
                >
                  <ExternalLink className="h-4 w-4" />
                  {link.label}
                </a>
              );
            })}
          </div>
          {(concessionaria.contacts?.length ?? 0) > 0 && (
            <div className="mt-5 border-t border-white/5 pt-4">
              <h3 className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">Contatos importantes</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {concessionaria.contacts?.map((contact, index) => (
                  <div key={index} className="rounded-xl bg-background/50 p-3" data-testid={`project-concessionaria-contact-${index}`}>
                    <p className="text-sm font-medium text-foreground">{contact.name}</p>
                    {contact.role && <p className="text-xs text-muted-foreground">{contact.role}</p>}
                    {contact.phone && <a href={`tel:${contact.phone}`} className="mt-1 block text-xs text-primary hover:underline">{contact.phone}</a>}
                    {contact.email && <a href={`mailto:${contact.email}`} className="block text-xs text-primary hover:underline">{contact.email}</a>}
                    {contact.notes && <p className="mt-1 text-xs text-muted-foreground">{contact.notes}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}
          {(concessionaria.documents?.length ?? 0) > 0 && (
            <div className="mt-5 border-t border-white/5 pt-4">
              <h3 className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">Normas e manuais</h3>
              <div className="space-y-2">
                {concessionaria.documents.map((document) => (
                  <div key={document.id} className="rounded-xl bg-background/50 px-3 py-2" data-testid={`link-project-concessionaria-document-${document.id}`}>
                    <div className="flex min-h-11 items-center justify-between gap-3">
                      <a href={document.downloadUrl} className="flex min-w-0 items-center gap-2 truncate text-sm text-foreground hover:text-primary">
                        <FileText className="h-4 w-4 shrink-0 text-primary" />{document.title}
                      </a>
                      <a href={document.downloadUrl} aria-label={`Baixar ${document.title}`} className="shrink-0 text-muted-foreground hover:text-primary">
                        <Download className="h-4 w-4" />
                      </a>
                    </div>
                    <p className="ml-6 text-[11px] text-muted-foreground">
                      {document.versionLabel ? `${document.versionLabel} · ` : ""}
                      {document.referenceDate ? new Date(`${document.referenceDate}T00:00:00`).toLocaleDateString("pt-BR") : ""}
                      {document.versionLabel || document.referenceDate ? " · " : ""}
                      {document.name}
                    </p>
                    {document.sourceUrl && <a href={document.sourceUrl} target="_blank" rel="noreferrer" className="ml-6 inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-primary"><ExternalLink className="h-3 w-3" />Fonte oficial</a>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Documents */}
      <div className="mb-5">
        <DocumentsPanel
          projectId={project.id}
          documents={documents}
          locked={!contractAccepted}
          onUploaded={invalidate}
        />
      </div>

      {/* Payments */}
      <PaymentPanel services={services} />
    </HomologacaoLayout>
  );
}
