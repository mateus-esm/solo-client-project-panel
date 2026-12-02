/**
 * Edição rápida do projeto sem sair da tela onde você está.
 *
 * O caminho antigo para trocar um telefone era: pipeline → ficha do projeto →
 * editar → voltar. Aqui abre uma gaveta por cima, salva e fecha.
 *
 * Dados do cliente e do projeto convivem na mesma gaveta porque na cabeça de
 * quem opera é tudo "o projeto do Fulano" — e o servidor mantém os dois
 * cadastros em sincronia ao salvar.
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Save, Loader2, User, Zap, MessageCircle, FileCheck2, ClipboardList, Copy } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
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
import { useToast } from "@/hooks/use-toast";
import { NotificarWhatsApp } from "@/components/notificar-whatsapp";
import {
  api,
  STAGES,
  STAGE_LABELS,
  subStagesFor,
  type InternalProject,
  type StageId,
  type Technician,
} from "@/lib/internal-api";

type Aba = "dados" | "formulario" | "notificar";
const NO_TECH = "__none__";

/** Campos editáveis, como texto — o formulário converte na hora de salvar. */
interface Form {
  clientName: string;
  clientPhone: string;
  clientEmail: string;
  city: string;
  state: string;
  systemPower: string;
  capex: string;
  valorProjeto: string;
  notes: string;
  stage: StageId;
  subStage: string | null;
  homologacaoTechnicianId: number | null;
}

function paraForm(p: InternalProject): Form {
  return {
    clientName: p.clientName,
    clientPhone: p.clientPhone ?? "",
    clientEmail: p.clientEmail,
    city: p.city,
    state: p.state,
    systemPower: p.systemPower != null ? String(p.systemPower) : "",
    capex: p.capex != null ? String(p.capex) : "",
    valorProjeto: p.valorProjeto != null ? String(p.valorProjeto) : "",
    notes: p.notes ?? "",
    stage: p.stage,
    subStage: p.subStage,
    homologacaoTechnicianId: p.homologacaoTechnicianId,
  };
}

function numeroOuNulo(v: string): number | null {
  const n = Number(v.replace(",", "."));
  return v.trim() === "" || !Number.isFinite(n) ? null : n;
}

export function ProjetoQuickEdit({
  projectId,
  onClose,
}: {
  projectId: number | null;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [aba, setAba] = useState<Aba>("dados");
  const [enviandoFormulario, setEnviandoFormulario] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);

  const { data: projeto } = useQuery<InternalProject>({
    queryKey: ["internal-project-quick", projectId],
    queryFn: () => api.get<InternalProject>(`/internal/projects/${projectId}/resumo`),
    enabled: projectId !== null,
  });
  const { data: technicians } = useQuery<Technician[]>({
    queryKey: ["internal-technicians"],
    queryFn: () => api.get<Technician[]>("/internal/technicians"),
  });
  const {
    data: clientIntakeLink,
    isLoading: isLoadingClientIntakeLink,
    isError: isClientIntakeLinkError,
  } = useQuery<{ url: string }>({
    queryKey: ["client-intake-link", projectId],
    queryFn: () => api.get<{ url: string }>(`/internal/projects/${projectId}/client-intake/link`),
    enabled: projectId !== null && aba === "formulario",
  });

  useEffect(() => {
    if (projeto) setForm(paraForm(projeto));
  }, [projeto]);

  // Cada abertura começa nos dados — é para isso que a gaveta existe.
  useEffect(() => {
    if (projectId !== null) {
      setAba("dados");
      setEnviandoFormulario(null);
    }
  }, [projectId]);

  const salvar = useMutation({
    mutationFn: () => {
      if (!form) throw new Error("Formulário não carregado");
      return api.patch(`/internal/projects/${projectId}`, {
        clientName: form.clientName,
        clientPhone: form.clientPhone || null,
        clientEmail: form.clientEmail,
        city: form.city,
        state: form.state,
        systemPower: numeroOuNulo(form.systemPower) ?? 0,
        capex: numeroOuNulo(form.capex),
        valorProjeto: numeroOuNulo(form.valorProjeto),
        notes: form.notes || null,
        stage: form.stage,
        ...(form.subStage ? { subStage: form.subStage } : {}),
        homologacaoTechnicianId: form.homologacaoTechnicianId,
      });
    },
    onSuccess: () => {
      // A gaveta vive por cima do pipeline e da lista de clientes; as duas
      // precisam refletir a edição sem recarregar a página.
      for (const key of [
        ["internal-projects"],
        ["internal-project-quick", projectId],
        ["internal-project", projectId],
        ["internal-clients"],
      ]) {
        queryClient.invalidateQueries({ queryKey: key });
      }
      toast({ title: "Projeto atualizado", description: "Cadastro do cliente também." });
    },
    onError: (err: Error) =>
      toast({ title: "Não deu para salvar", description: err.message, variant: "destructive" }),
  });

  const set = (key: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => (f ? { ...f, [key]: e.target.value } : f));

  const subStages = form ? subStagesFor(form.stage) : [];

  return (
    <Sheet open={projectId !== null} onOpenChange={(v) => !v && onClose()}>
      <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle className="flex items-center justify-between gap-3 pr-6">
            <span className="truncate">{projeto?.clientName ?? "Carregando…"}</span>
            {projectId !== null && (
              <Link href={`/interno/projetos/${projectId}`}>
                <span
                  className="text-xs text-primary hover:underline inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  onClick={onClose}
                >
                  Ficha completa <ExternalLink className="w-3 h-3" />
                </span>
              </Link>
            )}
          </SheetTitle>
        </SheetHeader>

        <div className="flex items-center gap-1 mt-4 mb-5 bg-background/50 rounded-xl p-1">
          {(
            [
              ["dados", "Dados", User],
              ["formulario", "Formulário", ClipboardList],
              ["notificar", "Notificar", MessageCircle],
            ] as const
          ).map(([id, label, Icone]) => (
            <button
              key={id}
              onClick={() => {
                setAba(id);
                setEnviandoFormulario(null);
              }}
              className={
                "flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs transition-colors " +
                (aba === id ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground")
              }
            >
              <Icone className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>

        {aba === "dados" && form && (
          <div className="space-y-4">
            <div>
              <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-2">
                Cliente e projeto
              </p>
              <div className="space-y-3">
                <div>
                  <Label className="text-xs text-muted-foreground">Nome do cliente / projeto</Label>
                  <Input value={form.clientName} onChange={set("clientName")} className="h-9 mt-1" data-testid="input-project-client-name" />
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    Esse nome aparece no ERP e é usado para identificar o cliente nos documentos. Para assinatura, informe nome e sobrenome.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label className="text-xs text-muted-foreground">WhatsApp</Label>
                    <Input
                      value={form.clientPhone}
                      onChange={set("clientPhone")}
                      placeholder="(85) 9 9999-9999"
                      className="h-9 mt-1"
                    />
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">E-mail</Label>
                    <Input
                      type="email"
                      value={form.clientEmail}
                      onChange={set("clientEmail")}
                      className="h-9 mt-1"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div>
              <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-2 flex items-center gap-1.5">
                <Zap className="w-3 h-3 text-primary" /> Projeto
              </p>
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-3">
                  <div className="col-span-2">
                    <Label className="text-xs text-muted-foreground">Cidade</Label>
                    <Input value={form.city} onChange={set("city")} className="h-9 mt-1" />
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">UF</Label>
                    <Input
                      value={form.state}
                      onChange={set("state")}
                      maxLength={2}
                      className="h-9 mt-1"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <Label className="text-xs text-muted-foreground">Potência (kWp)</Label>
                    <Input
                      value={form.systemPower}
                      onChange={set("systemPower")}
                      className="h-9 mt-1"
                    />
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">Capex (R$)</Label>
                    <Input value={form.capex} onChange={set("capex")} className="h-9 mt-1" />
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">Valor (R$)</Label>
                    <Input
                      value={form.valorProjeto}
                      onChange={set("valorProjeto")}
                      className="h-9 mt-1"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label className="text-xs text-muted-foreground">Macro-etapa</Label>
                    <Select
                      value={form.stage}
                      onValueChange={(v) =>
                        setForm((f) => (f ? { ...f, stage: v as StageId, subStage: null } : f))
                      }
                    >
                      <SelectTrigger className="h-9 mt-1">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {STAGES.map((s) => (
                          <SelectItem key={s} value={s}>
                            {STAGE_LABELS[s]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {subStages.length > 0 && (
                    <div>
                      <Label className="text-xs text-muted-foreground">Sub-etapa</Label>
                      <Select
                        value={
                          subStages.some((g) => g.slug === form.subStage)
                            ? (form.subStage as string)
                            : undefined
                        }
                        onValueChange={(v) => setForm((f) => (f ? { ...f, subStage: v } : f))}
                      >
                        <SelectTrigger className="h-9 mt-1">
                          <SelectValue placeholder="Selecionar…" />
                        </SelectTrigger>
                        <SelectContent>
                          {subStages.map((g) => (
                            <SelectItem key={g.slug} value={g.slug}>
                              {g.title}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground flex items-center gap-1.5">
                    <FileCheck2 className="w-3 h-3 text-primary" /> Técnico de homologação
                  </Label>
                  <Select
                    value={
                      form.homologacaoTechnicianId == null
                        ? NO_TECH
                        : String(form.homologacaoTechnicianId)
                    }
                    onValueChange={(v) =>
                      setForm((f) =>
                        f
                          ? {
                              ...f,
                              homologacaoTechnicianId: v === NO_TECH ? null : Number(v),
                            }
                          : f
                      )
                    }
                  >
                    <SelectTrigger className="h-9 mt-1">
                      <SelectValue placeholder="Não atribuído" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_TECH}>Não atribuído</SelectItem>
                      {(technicians ?? []).map((technician) => (
                        <SelectItem key={technician.id} value={String(technician.id)}>
                          {technician.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground mt-1">
                    A atribuição define o acesso deste projeto no portal do técnico.
                  </p>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Observações</Label>
                  <Textarea rows={3} value={form.notes} onChange={set("notes")} className="mt-1 text-sm" />
                </div>
              </div>
            </div>

            <Button className="w-full" onClick={() => salvar.mutate()} disabled={salvar.isPending}>
              {salvar.isPending ? (
                <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
              ) : (
                <Save className="w-4 h-4 mr-1.5" />
              )}
              Salvar
            </Button>
          </div>
        )}

        {aba === "formulario" && projectId !== null && (
          <div className="space-y-4 rounded-2xl border border-white/10 bg-background/50 p-4">
            <div>
              <h3 className="text-sm font-medium">Dados para projeto elétrico</h3>
              <p className="text-xs text-muted-foreground mt-1">
                O cliente acessa o formulário com o e-mail cadastrado e um código de verificação.
                Este link seleciona o projeto correto, mesmo quando o e-mail atende outros projetos.
              </p>
            </div>
            <div>
              <Label htmlFor="client-intake-link">Link do formulário</Label>
              <Input
                id="client-intake-link"
                className="mt-2 text-xs"
                readOnly
                value={clientIntakeLink?.url ?? ""}
                placeholder={
                  isLoadingClientIntakeLink
                    ? "Gerando link…"
                    : isClientIntakeLinkError
                      ? "Não foi possível gerar o link"
                      : "Link indisponível"
                }
                onFocus={(event) => event.target.select()}
              />
              {isClientIntakeLinkError && (
                <p className="text-xs text-destructive mt-2">
                  Não foi possível carregar o link. Feche e abra esta aba novamente para tentar de novo.
                </p>
              )}
            </div>
            <Button
              variant="outline"
              disabled={!clientIntakeLink?.url}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(clientIntakeLink!.url);
                  toast({ title: "Link copiado", description: "Cole o link na conversa com o cliente." });
                } catch {
                  toast({ title: "Não foi possível copiar", description: "Selecione o link acima e copie manualmente.", variant: "destructive" });
                }
              }}
            >
              <Copy className="w-4 h-4 mr-2" /> Copiar link
            </Button>
            <div className="grid gap-2 sm:grid-cols-2">
              <Button
                onClick={() => {
                  setEnviandoFormulario("privado:cliente");
                  setAba("notificar");
                }}
              >
                <MessageCircle className="w-4 h-4 mr-2" /> Enviar direto ao cliente
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setEnviandoFormulario("grupo:cliente");
                  setAba("notificar");
                }}
              >
                <MessageCircle className="w-4 h-4 mr-2" /> Enviar ao grupo do cliente
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Revise a mensagem do modelo PRJ-01 antes de enviar. Para o grupo, crie ou vincule o grupo na próxima tela se ainda não existir.
            </p>
          </div>
        )}

        {aba === "notificar" && projectId !== null && (
          // O mesmo bloco da ficha do projeto: template, ajuste, envio, grupos.
          <NotificarWhatsApp
            key={`${projectId}-${enviandoFormulario ?? "padrao"}`}
            projectId={projectId}
            initialTemplateCode={enviandoFormulario ? "PRJ-01" : undefined}
            initialDestinationId={enviandoFormulario ?? undefined}
            forceClientIntakeMessage={Boolean(enviandoFormulario)}
            invalidateKeys={[["internal-projects"], ["internal-project-quick", projectId]]}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
