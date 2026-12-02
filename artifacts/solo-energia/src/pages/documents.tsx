import { useRef, useCallback, useState } from "react";
import { useListDocuments, useUploadDocument, useListProjects } from "@workspace/api-client-react";
import type { Document, SectionVisibility } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Layout } from "@/components/layout";
import { motion, AnimatePresence } from "framer-motion";
import {
  FileText,
  Download,
  Upload,
  CheckCircle2,
  RotateCcw,
  Eye,
  Loader2,
  User,
  Wrench,
  Receipt,
  Scale,
  Package,
  ChevronDown,
} from "lucide-react";
import { format, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import { staggerContainer, itemUp, redBullSpring } from "@/lib/animations";
import { EmbeddedClicksignSignature } from "@/components/embedded-clicksign-signature";
import { useAuth } from "@/hooks/use-auth";

const ALLOWED_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/jpg"];
const ALLOWED_EXT = ".pdf,.jpg,.jpeg,.png";
const MAX_SIZE = 10 * 1024 * 1024;
type ClientDocument = Document & {
  signatureStatus?: string | null;
  signatureDeliveryMode?: "portal" | "whatsapp" | null;
  signatureApplicable?: boolean | null;
};

// Display category config: icon, label, subtitle, section number
const DISPLAY_CATEGORIES: {
  key: string;
  label: string;
  subtitle: string;
  number: string;
  icon: React.ComponentType<{ className?: string }>;
  iconBg: string;
  iconColor: string;
}[] = [
  { key: "cliente", label: "Documentos do Cliente", subtitle: "Você precisa nos enviar estes documentos", number: "01", icon: User, iconBg: "bg-orange-500/10", iconColor: "text-orange-400" },
  { key: "engenharia", label: "Projeto de Engenharia", subtitle: "Documentos técnicos do seu projeto solar", number: "02", icon: Wrench, iconBg: "bg-blue-500/10", iconColor: "text-blue-400" },
  { key: "fiscal", label: "Notas Fiscais", subtitle: "Documentação fiscal dos equipamentos e serviços", number: "03", icon: Receipt, iconBg: "bg-emerald-500/10", iconColor: "text-emerald-400" },
  { key: "legal", label: "Documentos Legais", subtitle: "ART, FSA e aprovações regulatórias", number: "04", icon: Scale, iconBg: "bg-purple-500/10", iconColor: "text-purple-400" },
  { key: "equipamentos", label: "Equipamentos & Datasheets", subtitle: "Fichas técnicas dos painéis e inversores", number: "05", icon: Package, iconBg: "bg-sky-500/10", iconColor: "text-sky-400" },
];

// Fallback placeholders shown when no live docs exist
const STATIC_PLACEHOLDERS: Record<string, { name: string; description: string }[]> = {
  cliente: [
    { name: "RG / CNH", description: "Documento de identidade do titular" },
    { name: "Conta de Energia", description: "Conta de luz recente (últimos 3 meses)" },
    { name: "IPTU", description: "Comprovante de propriedade do imóvel" },
    { name: "Comprovante de Residência", description: "Conta de água, gás ou correspondência bancária" },
  ],
  engenharia: [
    { name: "Projeto de Engenharia", description: "Planta técnica completa da instalação" },
    { name: "Formulário de Rateio", description: "Distribuição de créditos entre unidades consumidoras" },
  ],
  legal: [
    { name: "FSA — Ficha de Solicitação de Acesso", description: "Formulário enviado à concessionária para homologação" },
    { name: "ART — Anotação de Responsabilidade Técnica", description: "Documento de responsabilidade do engenheiro" },
  ],
};

function getDisplayCategory(doc: Document): string {
  if (doc.displayCategory) return doc.displayCategory;
  return doc.category === "entrada" ? "cliente" : "engenharia";
}

interface DocCardProps {
  doc: ClientDocument;
  onUploaded: () => void;
  readOnly: boolean;
}

function DocCard({ doc, onUploaded, readOnly }: DocCardProps) {
  const isPending = doc.type === "pending_upload";
  const isUploaded = doc.type === "available_download";
  const isEntrada = doc.category === "entrada";
  const fileInputRef = useRef<HTMLInputElement>(null);
  const signedFileInputRef = useRef<HTMLInputElement>(null);
  const [sendingSignedCopy, setSendingSignedCopy] = useState(false);

  const { mutate: uploadDoc, isPending: uploading } = useUploadDocument({
    mutation: {
      onSuccess: () => {
        toast.success(`${doc.name} enviado com sucesso!`);
        onUploaded();
        if (fileInputRef.current) fileInputRef.current.value = "";
      },
      onError: (err: Error) => {
        toast.error(err?.message || "Erro ao enviar arquivo");
        if (fileInputRef.current) fileInputRef.current.value = "";
      },
    },
  });

  const handleFileSelect = useCallback(
    (file: File) => {
      if (!ALLOWED_TYPES.includes(file.type)) {
        toast.error("Tipo de arquivo não permitido. Use PDF, JPG ou PNG."); return;
      }
      if (file.size > MAX_SIZE) {
        toast.error("Arquivo muito grande. O limite é 10 MB."); return;
      }
      uploadDoc({ id: doc.id, data: { file } });
    },
    [doc.id, uploadDoc]
  );

  const isSignatureDocument = Boolean(doc.signatureStatus && doc.signatureStatus !== "not_applicable");
  const signatureLabels: Record<string, string> = {
    awaiting_release: "Aguardando liberação",
    preparing: "Preparando assinatura",
    sent: "Enviado para assinatura",
    signed: "Assinado",
    refused: "Recusado",
    expired: "Expirado",
    client_signed_pending_review: "Assinatura reenviada, aguardando conferência",
  };

  async function uploadSignedCopy(file: File) {
    if (file.type !== "application/pdf") {
      toast.error("Envie o documento assinado em PDF.");
      return;
    }
    if (file.size > MAX_SIZE) {
      toast.error("Arquivo muito grande. O limite é 10 MB.");
      return;
    }
    setSendingSignedCopy(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch(`/api/documents/${doc.id}/signature-upload`, {
        method: "POST",
        credentials: "include",
        body,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message ?? "Não foi possível enviar o documento.");
      toast.success("Documento enviado para conferência da equipe.");
      onUploaded();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível enviar o documento.");
    } finally {
      setSendingSignedCopy(false);
      if (signedFileInputRef.current) signedFileInputRef.current.value = "";
    }
  }

  return (
    <motion.div
      variants={itemUp}
      className="glass-card hover:bg-secondary/30 transition-colors rounded-2xl p-6 flex flex-col justify-between group"
    >
      <div className="flex gap-4 mb-4">
        <div className="w-12 h-12 rounded-xl bg-background border border-border flex items-center justify-center shrink-0 group-hover:border-white/10 transition-colors">
          <FileText className={`w-6 h-6 ${uploading ? "text-primary animate-pulse" : isUploaded && isEntrada ? "text-[#4ADE80]" : isPending ? "text-muted-foreground" : "text-primary"}`} />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="font-bold text-lg leading-tight mb-1">{doc.name}</h3>
          <p className="text-sm text-muted-foreground line-clamp-2">{doc.description}</p>
          {isSignatureDocument && (
            <p className="mt-2 text-xs font-semibold text-primary">
              Assinatura: {signatureLabels[doc.signatureStatus ?? ""] ?? "Aguardando liberação"}
            </p>
          )}
        </div>
      </div>

      <div className="mb-4">
        {uploading ? (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-primary/10 text-primary border border-primary/20 text-xs font-semibold uppercase tracking-wider font-mono">
            <Loader2 className="w-3 h-3 animate-spin" /> Enviando…
          </span>
        ) : isUploaded && isEntrada ? (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#4ADE80]/10 text-[#4ADE80] border border-[#4ADE80]/20 text-xs font-semibold uppercase tracking-wider font-mono">
            <CheckCircle2 className="w-3 h-3" /> Enviado ✓
          </span>
        ) : isPending ? (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-yellow-500/10 text-yellow-500 border border-yellow-500/20 text-xs font-semibold uppercase tracking-wider font-mono">
            <Upload className="w-3 h-3" /> {doc.required ? "Envio Obrigatório" : "Upload Pendente"}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-500/10 text-blue-400 border border-blue-500/20 text-xs font-semibold uppercase tracking-wider font-mono">
            <Download className="w-3 h-3" /> Solo Envia
          </span>
        )}
      </div>

      <AnimatePresence>
        {uploading && (
          <motion.div
            initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}
            className="mb-4 overflow-hidden"
          >
            <div className="h-1.5 bg-secondary rounded-full overflow-hidden">
              <motion.div className="h-full rounded-full" style={{ background: "var(--brand-gradient)" }}
                initial={{ x: "-100%" }} animate={{ x: "200%" }}
                transition={{ duration: 1.2, ease: "easeInOut", repeat: Infinity }} />
            </div>
            <p className="text-xs text-muted-foreground mt-1.5 font-mono">Enviando…</p>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="pt-4 border-t border-border/50 mt-auto flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground font-mono tabular-nums">
          {doc.uploadedAt
            ? `Enviado ${format(parseISO(doc.uploadedAt), "dd MMM, yyyy", { locale: ptBR })}`
            : format(parseISO(doc.createdAt), "dd MMM, yyyy", { locale: ptBR })}
        </span>
        <div className="flex items-center gap-2">
          {isSignatureDocument
            && doc.signatureStatus !== "signed"
            && doc.signatureStatus !== "client_signed_pending_review"
            && (
              <>
                <input
                  ref={signedFileInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void uploadSignedCopy(file);
                  }}
                />
                <button
                  type="button"
                  disabled={readOnly || sendingSignedCopy}
                  onClick={() => signedFileInputRef.current?.click()}
                  className="flex items-center gap-1.5 px-3 py-2 bg-secondary hover:bg-white/10 text-foreground text-sm font-bold rounded-xl transition-colors disabled:opacity-50"
                >
                  {sendingSignedCopy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  Reenviar assinado
                </button>
              </>
            )}
          {doc.signatureStatus === "client_signed_pending_review" && (
            <span className="text-xs text-amber-400">Aguardando conferência da Solo</span>
          )}
          {isEntrada && !readOnly && (
            <input ref={fileInputRef} type="file" accept={ALLOWED_EXT} className="hidden"
              onChange={(e) => { const file = e.target.files?.[0]; if (file) handleFileSelect(file); }} />
          )}
          {isUploaded && doc.fileUrl && (
            <a href={doc.fileUrl} target="_blank" rel="noreferrer"
              className="flex items-center gap-1.5 px-3 py-2 bg-secondary hover:bg-white/10 text-foreground text-sm font-bold rounded-xl transition-colors">
              <Eye className="w-3.5 h-3.5" /> Visualizar
            </a>
          )}
          {isEntrada && !readOnly && (
            <button disabled={uploading} onClick={() => fileInputRef.current?.click()}
              className={`flex items-center gap-2 px-4 py-2 text-sm font-bold rounded-xl transition-colors shadow-lg disabled:opacity-50 disabled:cursor-not-allowed ${
                isUploaded ? "bg-secondary hover:bg-white/10 text-muted-foreground hover:text-foreground shadow-none" : "bg-primary text-primary-foreground hover:bg-primary/90 shadow-primary/20"
              }`}
            >
              {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : isUploaded ? <><RotateCcw className="w-3.5 h-3.5" /> Substituir</> : <><Upload className="w-4 h-4" /> Enviar</>}
            </button>
          )}
          {!isEntrada && doc.fileUrl && (
            <a href={doc.fileUrl} target="_blank" rel="noreferrer"
              className="flex items-center gap-2 px-4 py-2 bg-secondary hover:bg-white/10 text-foreground text-sm font-bold rounded-xl transition-colors">
              <Download className="w-4 h-4" /> Baixar
            </a>
          )}
          {!isEntrada && !doc.fileUrl && (
            <span className="text-xs text-muted-foreground font-mono">Em breve</span>
          )}
        </div>
      </div>
      {isSignatureDocument && doc.signatureStatus === "sent" && doc.signatureDeliveryMode === "whatsapp" && (
        <div className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-4 text-sm text-muted-foreground">
          A Clicksign enviou o link de assinatura pelo WhatsApp cadastrado. Abra a mensagem recebida para assinar.
          Se não encontrar o aviso, peça ao gestor para reenviar a solicitação.
        </div>
      )}
      {isSignatureDocument && doc.signatureStatus === "sent" && doc.signatureDeliveryMode !== "whatsapp" && (
        <div className="mt-4 border-t border-border/50 pt-4">
          {!readOnly && (
            <>
              <EmbeddedClicksignSignature documentId={doc.id} onSigned={onUploaded} />
              <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                Se a Clicksign mostrar erro 500, feche e tente abrir novamente. Se persistir,
                baixe o PDF, assine por fora e use “Reenviar assinado”; o gestor confirmará a cópia.
              </p>
            </>
          )}
        </div>
      )}
    </motion.div>
  );
}

function StaticDocPlaceholder({ name, description }: { name: string; description: string }) {
  return (
    <motion.div variants={itemUp} className="glass-card rounded-2xl p-6 flex flex-col justify-between">
      <div className="flex gap-4 mb-4">
        <div className="w-12 h-12 rounded-xl bg-background border border-border flex items-center justify-center shrink-0">
          <FileText className="w-6 h-6 text-muted-foreground" />
        </div>
        <div>
          <h3 className="font-bold text-lg leading-tight mb-1">{name}</h3>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
      </div>
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-secondary text-muted-foreground border border-border text-xs font-semibold uppercase tracking-wider font-mono">
        Aguardando solicitação
      </span>
    </motion.div>
  );
}

function CategorySection({
  catKey, label, subtitle, sectionNumber, IconComponent, iconBg, iconColor, docs, onUploaded, readOnly,
}: {
  catKey: string;
  label: string;
  subtitle: string;
  sectionNumber: string;
  IconComponent: React.ComponentType<{ className?: string }>;
  iconBg: string;
  iconColor: string;
  docs: ClientDocument[];
  onUploaded: () => void;
  readOnly: boolean;
}) {
  const [open, setOpen] = useState(true);
  const staticDocs = STATIC_PLACEHOLDERS[catKey];
  const hasLiveDocs = docs.length > 0;

  // Count badge: show how many docs have a file (uploaded or available) out of total in section
  const withFile = docs.filter((d) => d.fileUrl != null).length;
  const totalCount = hasLiveDocs ? docs.length : (staticDocs?.length ?? 0);
  const allFilled = hasLiveDocs && withFile === docs.length;
  const showBadge = hasLiveDocs;

  return (
    <section className="glass-card rounded-3xl overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-6 py-5 text-left hover:bg-white/[0.025] transition-colors"
      >
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-xs font-mono text-muted-foreground/40 shrink-0 tabular-nums">{sectionNumber}</span>
          <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${iconBg}`}>
            <IconComponent className={`w-4 h-4 ${iconColor}`} />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-bold leading-tight truncate">{label}</h2>
            <p className="text-xs text-muted-foreground truncate">{subtitle}</p>
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0 ml-4">
          {showBadge && (
            <span className={`text-xs font-mono font-bold px-2.5 py-1 rounded-lg tabular-nums ${
              allFilled
                ? "bg-emerald-500/10 text-emerald-400"
                : "bg-yellow-500/10 text-yellow-500"
            }`}>
              {withFile}/{docs.length}
            </span>
          )}
          {!showBadge && totalCount > 0 && (
            <span className="text-xs font-mono text-muted-foreground/60 px-2 py-1 rounded-lg bg-secondary tabular-nums">
              {totalCount}
            </span>
          )}
          <motion.div animate={{ rotate: open ? 180 : 0 }} transition={redBullSpring}>
            <ChevronDown className="w-5 h-5 text-muted-foreground" />
          </motion.div>
        </div>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.3, ease: [0.25, 0.46, 0.45, 0.94] }}
            style={{ overflow: "hidden" }}
          >
            <div className="border-t border-border/30 p-6">
              {hasLiveDocs ? (
                <motion.div variants={staggerContainer} initial="hidden" animate="show" className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {docs.map((doc) => <DocCard key={doc.id} doc={doc} onUploaded={onUploaded} readOnly={readOnly} />)}
                </motion.div>
              ) : staticDocs ? (
                <motion.div variants={staggerContainer} initial="hidden" animate="show" className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {staticDocs.map((d, i) => <StaticDocPlaceholder key={i} name={d.name} description={d.description} />)}
                </motion.div>
              ) : (
                <div className="rounded-2xl border border-dashed border-border p-8 text-center flex flex-col items-center">
                  <CheckCircle2 className="w-10 h-10 mb-3" style={{ color: "#4ADE80" }} />
                  <p className="text-muted-foreground text-sm">Nenhum documento nesta categoria.</p>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

export default function Documents() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const readOnly = user?.isReadOnlyView === true;
  const { data: documents = [], isLoading } = useListDocuments();
  const { data: projects } = useListProjects();
  const project = projects?.[0];
  const sv: SectionVisibility = (project?.sectionVisibility as SectionVisibility) ?? {};

  const handleUploaded = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["/api/documents"] });
  }, [queryClient]);

  // Group by displayCategory
  const grouped: Record<string, ClientDocument[]> = {};
  for (const doc of documents) {
    const key = getDisplayCategory(doc);
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(doc as ClientDocument);
  }

  // Show only categories that are visible per sectionVisibility, have live docs, or have static placeholders
  const alwaysShow = new Set(["cliente", "engenharia"]);
  const visibleCategories = DISPLAY_CATEGORIES.filter((cat) => {
    const vizKey = `documents_${cat.key}` as keyof SectionVisibility;
    if (sv[vizKey] === false) return false;
    return alwaysShow.has(cat.key) || (grouped[cat.key] && grouped[cat.key].length > 0);
  });

  return (
    <Layout>
      <div className="max-w-5xl mx-auto">
        <motion.div
          initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={redBullSpring}
          className="glass-card grain-overlay rounded-3xl p-8 mb-10 overflow-hidden relative"
        >
          <div className="absolute top-0 right-0 w-64 h-64 bg-blue-500/8 rounded-full blur-[80px] -translate-y-1/2 translate-x-1/4 pointer-events-none" />
          <div className="relative z-10">
            <p className="text-xs text-muted-foreground uppercase tracking-[0.22em] font-mono mb-3">Central de Documentos</p>
            <h1 className="text-3xl md:text-4xl font-display mb-3">Seus Documentos</h1>
            <p className="text-muted-foreground text-base md:text-lg">
              Gerencie as documentações necessárias para o andamento do seu projeto solar.
            </p>
          </div>
        </motion.div>

        {isLoading ? (
          <div className="space-y-6 animate-pulse">
            <div className="h-40 bg-card rounded-3xl border border-border" />
            <div className="h-40 bg-card rounded-3xl border border-border" />
          </div>
        ) : (
          <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-3">
            {visibleCategories.map((cat) => (
              <CategorySection
                key={cat.key}
                catKey={cat.key}
                label={cat.label}
                subtitle={cat.subtitle}
                sectionNumber={cat.number}
                IconComponent={cat.icon}
                iconBg={cat.iconBg}
                iconColor={cat.iconColor}
                docs={grouped[cat.key] ?? []}
                onUploaded={handleUploaded}
                readOnly={readOnly}
              />
            ))}
          </motion.div>
        )}
      </div>
    </Layout>
  );
}
