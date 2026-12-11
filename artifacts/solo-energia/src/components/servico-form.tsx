import { useEffect, useState, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2, Plus, Upload, FileSignature, CheckCircle2, Receipt, Image } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Check, ChevronsUpDown } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { ExecutionSection } from "@/components/execution-section";
import { ReturnsPanel } from "@/components/service-returns";
import { QualificationWarning, QualityRatingSection } from "@/components/team-qualifications";
import {
  api,
  SERVICE_TIPOS,
  SERVICE_STATUS,
  SERVICE_STATUS_PAGAMENTO,
  type InternalProject,
  type ServiceItem,
  type InstallerAccount,
  formatBRL,
} from "@/lib/internal-api";

import { MaterialChainSection } from "@/components/material-chain-section";

const NONE = "__none__";

// Converts an ISO timestamp to the value shape <input type="datetime-local"> expects.
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface FormState {
  name: string;
  tipoServico: string;
  projectId: string;
  valorServico: string;
  status: string;
  statusPagamento: string;
  pagamentoRealizado: boolean;
  dataExecucao: string;
  dataInicio: string;
  dataTermino: string;
  equipeExecucao: string;
  endereco: string;
  responsavelEmail: string;
  observacoes: string;
  valorProposto: string;
  valorFechado: string;
  custoLogistica: string;
  outrosCustos: string;
  formaPagamento: string;
  pixConta: string;
  bankDetails: string;
  contactEmail: string;
  contactPhone: string;
  execucaoServicoId: string;
}

interface ProposalFormState {
  teamName: string;
  scope: string;
  agreedValue: string;
  paymentMethod: string;
  paymentConditions: string;
  contractTerms: string;
}

function starterContractTerms(serviceType: string): string {
  const normalized = serviceType.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const installation = normalized.includes("instal") || normalized.includes("renov");
  return installation
    ? "A equipe executará os serviços de instalação ou renovação descritos no escopo aprovado, observando as orientações técnicas, normas de segurança aplicáveis e o cronograma combinado. A equipe deverá utilizar o portal da equipe da Solo Energia para acompanhar o serviço e manter atualizadas as informações obrigatórias, incluindo andamento, datas, registros da execução, evidências e eventuais impedimentos. Alterações de escopo ou custo deverão ser comunicadas e aprovadas antes de sua execução. As partes alinharão acesso ao local, materiais e condições necessárias para o trabalho."
    : "A equipe executará os serviços descritos no escopo aprovado, observando as orientações técnicas, normas de segurança aplicáveis e o cronograma combinado. A equipe deverá utilizar o portal da equipe da Solo Energia para acompanhar o serviço e manter atualizadas as informações obrigatórias, incluindo andamento, datas, registros da execução, evidências e eventuais impedimentos. Alterações de escopo ou custo deverão ser comunicadas e aprovadas antes de sua execução. As partes alinharão acesso ao local e condições necessárias para o trabalho.";
}

const PROPOSAL_STATUS_LABELS: Record<NonNullable<ServiceItem["propostaStatus"]>, string> = {
  rascunho: "Rascunho",
  enviada: "Enviada",
  aceita: "Aceita",
  ajuste_data_solicitado: "Mudança de data solicitada",
  recusada: "Recusada",
  assinada: "Assinada",
};

const EMPTY: FormState = {
  name: "",
  tipoServico: SERVICE_TIPOS[0],
  projectId: NONE,
  valorServico: "",
  status: SERVICE_STATUS[0],
  statusPagamento: SERVICE_STATUS_PAGAMENTO[0],
  pagamentoRealizado: false,
  dataExecucao: "",
  dataInicio: "",
  dataTermino: "",
  equipeExecucao: "",
  endereco: "",
  responsavelEmail: "",
  observacoes: "",
  valorProposto: "",
  valorFechado: "",
  custoLogistica: "",
  outrosCustos: "",
  formaPagamento: "",
  pixConta: "",
  bankDetails: "",
  contactEmail: "",
  contactPhone: "",
  execucaoServicoId: NONE,
};

/** Seletor de projeto com busca — em listas grandes o Select puro esconde nomes. */
function ProjectCombobox({
  projects,
  value,
  onChange,
}: {
  projects: InternalProject[];
  value: string;
  onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const sorted = [...projects].sort((a, b) =>
    a.clientName.localeCompare(b.clientName, "pt-BR", { sensitivity: "base" }),
  );
  const selected = value !== NONE ? projects.find((p) => String(p.id) === value) : undefined;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal h-9 px-3"
        >
          <span className="truncate">{selected ? selected.clientName : "Sem projeto"}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="p-0 w-[--radix-popover-trigger-width]" align="start">
        <Command>
          <CommandInput placeholder="Buscar projeto..." />
          <CommandList>
            <CommandEmpty>Nenhum projeto encontrado.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="__sem_projeto__"
                onSelect={() => { onChange(NONE); setOpen(false); }}
              >
                <Check className={`mr-2 h-4 w-4 ${value === NONE ? "opacity-100" : "opacity-0"}`} />
                Sem projeto
              </CommandItem>
              {sorted.map((p) => (
                <CommandItem
                  key={p.id}
                  value={`${p.clientName} ${p.id}`}
                  onSelect={() => { onChange(String(p.id)); setOpen(false); }}
                >
                  <Check className={`mr-2 h-4 w-4 ${value === String(p.id) ? "opacity-100" : "opacity-0"}`} />
                  <span className="truncate">{p.clientName}</span>
                  <span className="ml-auto text-xs text-muted-foreground">#{p.id}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function FileSection({
  service,
  kind,
  title,
}: {
  service: ServiceItem;
  kind: "contrato_escopo" | "imagens_documentacao";
  title: string;
}) {
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const files = service.files.filter((f) => f.kind === kind);

  const addMutation = useMutation({
    mutationFn: () =>
      api.post(`/internal/services/${service.id}/files`, { kind, name: name || url, url }),
    onSuccess: () => {
      setUrl("");
      setName("");
      queryClient.invalidateQueries({ queryKey: ["internal-services"] });
    },
    onError: (err: Error) =>
      toast({ title: "Erro ao anexar", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (fileId: number) => api.del(`/internal/files/${fileId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["internal-services"] }),
  });

  return (
    <div className="bg-background/50 rounded-xl p-4">
      <Label className="text-xs">{title}</Label>
      <div className="space-y-2 mt-2">
        {files.map((f) => (
          <div key={f.id} className="flex items-center gap-2 text-sm">
            <a
              href={f.url}
              target="_blank"
              rel="noreferrer"
              className="text-primary hover:underline truncate flex-1"
            >
              {f.name ?? f.url}
            </a>
            <button
              className="text-muted-foreground hover:text-destructive"
              onClick={() => deleteMutation.mutate(f.id)}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
        {files.length === 0 && <p className="text-xs text-muted-foreground">Nenhum arquivo.</p>}
      </div>
      <div className="flex gap-2 mt-3">
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nome"
          className="h-8 text-sm w-32"
        />
        <Input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Link (Drive, etc.)"
          className="h-8 text-sm flex-1"
        />
        <Button
          size="sm"
          variant="secondary"
          className="h-8"
          disabled={!url || addMutation.isPending}
          onClick={() => addMutation.mutate()}
        >
          <Plus className="w-3.5 h-3.5" />
        </Button>
      </div>
    </div>
  );
}

// Uploads a contract or comprovante file to the service via object storage.
function UploadSection({
  service,
  target,
  title,
  icon: Icon,
}: {
  service: ServiceItem;
  target: "contract" | "comprovante";
  title: string;
  icon: typeof Upload;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const url = target === "contract" ? service.contratoUrl : service.comprovanteUrl;

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`/api/internal/services/${service.id}/${target}/upload`, {
        method: "POST",
        credentials: "include",
        body: fd,
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message ?? "Falha no upload");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["internal-services"] });
      toast({ title: "Arquivo enviado" });
    },
    onError: (err: Error) => toast({ title: "Erro", description: err.message, variant: "destructive" }),
  });

  return (
    <div className="bg-background/50 rounded-xl p-4">
      <Label className="text-xs flex items-center gap-1.5"><Icon className="w-3.5 h-3.5" /> {title}</Label>
      <div className="mt-2 flex items-center gap-2">
        {url ? (
          <a href={url} target="_blank" rel="noreferrer" className="text-primary hover:underline text-sm truncate flex-1">
            Ver arquivo
          </a>
        ) : (
          <span className="text-xs text-muted-foreground flex-1">Nenhum arquivo.</span>
        )}
        {target === "contract" && service.contratoStatus === "aceito" && (
          <span className="text-xs text-energy-green flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5" /> Aceito
          </span>
        )}
        {target === "contract" && service.contratoStatus === "enviado" && (
          <span className="text-xs text-chart-3">Aguardando aceite</span>
        )}
        <input ref={inputRef} type="file" accept="application/pdf,image/*" className="hidden"
          onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
        <Button size="sm" variant="secondary" className="h-8" disabled={upload.isPending} onClick={() => inputRef.current?.click()}>
          <Upload className="w-3.5 h-3.5" />
        </Button>
      </div>
      {target === "contract" && service.contratoAceitoPor && (
        <p className="text-[11px] text-muted-foreground mt-1">
          Aceito por {service.contratoAceitoPor}
          {service.contratoAceitoEm ? ` em ${new Date(service.contratoAceitoEm).toLocaleString("pt-BR")}` : ""}
        </p>
      )}
    </div>
  );
}

function LightingDesignSection({ service }: { service: ServiceItem }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const files = service.files.filter((file) => file.kind === "projeto_luminotecnico");
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch(`/api/internal/services/${service.id}/lighting-design/upload`, {
        method: "POST",
        credentials: "include",
        body,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message ?? "Falha ao enviar projeto");
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["internal-services"] });
      toast({ title: "Projeto luminotécnico anexado", description: "A equipe de execução terá acesso ao arquivo." });
    },
    onError: (error: Error) => toast({ title: "Erro no envio", description: error.message, variant: "destructive" }),
  });

  return (
    <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
      <Label className="text-xs flex items-center gap-1.5"><Image className="h-3.5 w-3.5" /> Projeto luminotécnico para a equipe</Label>
      <p className="mt-1 text-xs text-muted-foreground">PDF ou imagem. O arquivo fica privado e só aparece para a administração e a equipe deste serviço.</p>
      <div className="mt-3 space-y-2">
        {files.map((file) => (
          <div key={file.id} className="flex items-center gap-2 text-sm">
            <a href={file.url} target="_blank" rel="noreferrer" className="flex-1 truncate text-primary hover:underline">
              {file.name || "Abrir projeto luminotécnico"}
            </a>
            <button
              className="text-muted-foreground hover:text-destructive"
              aria-label="Remover projeto luminotécnico"
              onClick={async () => {
                try {
                  await api.del(`/internal/files/${file.id}`);
                  await queryClient.invalidateQueries({ queryKey: ["internal-services"] });
                } catch (error) {
                  toast({ title: "Erro ao remover arquivo", description: (error as Error).message, variant: "destructive" });
                }
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) upload.mutate(file);
          event.target.value = "";
        }}
      />
      <Button
        type="button"
        size="sm"
        variant="secondary"
        className="mt-3 h-8"
        disabled={upload.isPending}
        onClick={() => inputRef.current?.click()}
      >
        {upload.isPending ? "Enviando..." : <><Upload className="mr-2 h-3.5 w-3.5" /> Anexar ou substituir</>}
      </Button>
    </div>
  );
}

// Assigns which team members go to a service, filtered by the selected team.
function MembersPicker({ service, teamName }: { service: ServiceItem; teamName: string }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: accounts } = useQuery<InstallerAccount[]>({
    queryKey: ["internal-installers"],
    queryFn: () => api.get<InstallerAccount[]>("/internal/installers"),
  });
  const account = (accounts ?? []).find((a) =>
    service.propostaStatus === "assinada" && service.propostaEquipeContaId
      ? a.id === service.propostaEquipeContaId
      : a.teamName === teamName,
  );
  const assignedIds = new Set(
    (service.members ?? [])
      .filter((member) => member.accountId === account?.id)
      .map((member) => member.id),
  );

  const save = useMutation({
    mutationFn: (memberIds: number[]) =>
      api.put(`/internal/services/${service.id}/members`, { memberIds }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["internal-services"] }),
    onError: (err: Error) => toast({ title: "Erro", description: err.message, variant: "destructive" }),
  });

  const toggle = (id: number) => {
    const next = assignedIds.has(id)
      ? [...assignedIds].filter((x) => x !== id)
      : [...assignedIds, id];
    save.mutate(next);
  };

  const decide = useMutation({
    mutationFn: (decision: "aprovada" | "recusada") =>
      api.post(`/internal/services/${service.id}/escalacao/decision`, { decision }),
    onSuccess: (_data, decision) => {
      toast({
        title: decision === "aprovada" ? "Escalação aprovada" : "Escalação recusada",
      });
      queryClient.invalidateQueries({ queryKey: ["internal-services"] });
    },
    onError: (err: Error) =>
      toast({ title: "Erro", description: err.message, variant: "destructive" }),
  });

  return (
    <div className="bg-background/50 rounded-xl p-4">
      <Label className="text-xs">Membros no serviço</Label>
      {service.escalacaoStatus === "pendente" && (
        <div className="mt-2 mb-1 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
          <p className="text-xs text-amber-600 dark:text-amber-400 font-medium">
            Escalação proposta pelo instalador
            {service.escalacaoEnviadaPor ? ` (${service.escalacaoEnviadaPor})` : ""}
            {" — "}os membros selecionados abaixo aguardam sua aprovação.
          </p>
          <div className="flex gap-2 mt-2">
            <Button
              size="sm"
              className="h-7 text-xs"
              disabled={decide.isPending}
              onClick={() => decide.mutate("aprovada")}
            >
              <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Aceitar
            </Button>
            <Button
              size="sm"
              variant="destructive"
              className="h-7 text-xs"
              disabled={decide.isPending}
              onClick={() => decide.mutate("recusada")}
            >
              <Trash2 className="w-3.5 h-3.5 mr-1" /> Recusar
            </Button>
          </div>
        </div>
      )}
      {service.escalacaoStatus === "aprovada" && (
        <p className="text-xs text-emerald-600 dark:text-emerald-400 mt-2">
          Escalação aprovada
          {service.escalacaoDecididaEm
            ? ` em ${new Date(service.escalacaoDecididaEm).toLocaleDateString("pt-BR")}`
            : ""}
          .
        </p>
      )}
      {service.escalacaoStatus === "recusada" && (
        <p className="text-xs text-destructive mt-2">
          Escalação recusada — o instalador pode enviar uma nova proposta.
        </p>
      )}
      {!account ? (
        <p className="text-xs text-muted-foreground mt-2">
          Selecione uma equipe cadastrada em "Equipe de execução" para escolher os membros.
        </p>
      ) : account.members.length === 0 ? (
        <p className="text-xs text-muted-foreground mt-2">Esta equipe não tem membros cadastrados.</p>
      ) : (
        <div className="flex flex-wrap gap-2 mt-2">
          {account.members.map((m) => {
            const active = assignedIds.has(m.id);
            return (
              <button
                key={m.id}
                onClick={() => toggle(m.id)}
                className={
                  "px-3 py-1.5 rounded-full text-xs border transition-colors " +
                  (active
                    ? "bg-primary/15 text-primary border-primary/30"
                    : "text-muted-foreground border-white/10 hover:bg-white/5")
                }
              >
                {m.name}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ServicoFormDialog({
  open,
  onOpenChange,
  service,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  service: ServiceItem | null;
}) {
  const [form, setForm] = useState<FormState>(EMPTY);
  const [proposal, setProposal] = useState<ProposalFormState>({
    teamName: "",
    scope: "",
    agreedValue: "",
    paymentMethod: "",
    paymentConditions: "",
    contractTerms: starterContractTerms(SERVICE_TIPOS[0]),
  });
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: projects } = useQuery<InternalProject[]>({
    queryKey: ["internal-projects"],
    queryFn: () => api.get<InternalProject[]>("/internal/projects"),
  });

  const { data: installers } = useQuery<InstallerAccount[]>({
    queryKey: ["internal-installers"],
    queryFn: () => api.get<InstallerAccount[]>("/internal/installers"),
  });

  // Nome composto: "Tipo de serviço | Nome do projeto - Potência".
  // Sem projeto resolvido, mantém o nome salvo (edição) e bloqueia salvar em serviço novo.
  const selectedProject =
    form.projectId !== NONE ? (projects ?? []).find((p) => String(p.id) === form.projectId) : undefined;
  const composedName = selectedProject
    ? `${form.tipoServico} | ${selectedProject.clientName} - ${selectedProject.systemPower} kWp`
    : service
      ? form.name
      : "";

  // Valores legados que não existem mais nas listas atuais continuam visíveis/selecionáveis.
  const tipoOptions: string[] =
    form.tipoServico && !SERVICE_TIPOS.includes(form.tipoServico as (typeof SERVICE_TIPOS)[number])
      ? [form.tipoServico, ...SERVICE_TIPOS]
      : [...SERVICE_TIPOS];
  const { data: allServices } = useQuery<ServiceItem[]>({
    queryKey: ["internal-services"],
    queryFn: () => api.get<ServiceItem[]>("/internal/services"),
  });
  const isVisitForm = form.tipoServico === "Visita Técnica";
  const linkableServices = (allServices ?? []).filter(
    (s) =>
      form.projectId !== NONE &&
      String(s.projectId) === form.projectId &&
      s.id !== service?.id &&
      s.tipoServico !== "Visita Técnica",
  );
  const teamNames = (installers ?? []).map((acc) => acc.teamName);
  const legacyTeam = form.equipeExecucao && !teamNames.includes(form.equipeExecucao) ? form.equipeExecucao : null;

  useEffect(() => {
    if (!open) return;
    if (service) {
      setForm({
        name: service.name,
        tipoServico: service.tipoServico ?? SERVICE_TIPOS[0],
        projectId: service.projectId ? String(service.projectId) : NONE,
        valorServico: service.valorServico != null ? String(service.valorServico) : "",
        status: service.status,
        statusPagamento: service.statusPagamento,
        pagamentoRealizado: service.pagamentoRealizado,
        dataExecucao: toLocalInput(service.dataExecucao),
        dataInicio: toLocalInput(service.dataInicio),
        dataTermino: toLocalInput(service.dataTermino),
        equipeExecucao: service.propostaEquipe ?? service.equipeExecucao ?? "",
        endereco: service.endereco ?? "",
        responsavelEmail: service.responsavelEmail ?? "",
        observacoes: service.observacoes ?? "",
        valorProposto: service.valorProposto != null ? String(service.valorProposto) : "",
        valorFechado: service.valorFechado != null ? String(service.valorFechado) : "",
        custoLogistica: service.custoLogistica != null ? String(service.custoLogistica) : "",
        outrosCustos: service.outrosCustos != null ? String(service.outrosCustos) : "",
        formaPagamento: service.formaPagamento ?? "",
        pixConta: service.pixConta ?? "",
        bankDetails: service.bankDetails ?? "",
        contactEmail: service.contactEmail ?? "",
        contactPhone: service.contactPhone ?? "",
        execucaoServicoId: service.execucaoServicoId ? String(service.execucaoServicoId) : NONE,
      });
      setProposal({
        teamName: service.propostaEquipe ?? service.equipeExecucao ?? "",
        scope: service.propostaEscopo ?? "",
        agreedValue: service.propostaValor != null ? String(service.propostaValor) : "",
        paymentMethod: service.propostaFormaPagamento ?? "",
        paymentConditions: service.propostaCondicoesPagamento ?? "",
        contractTerms: service.contratoTermos ?? starterContractTerms(service.tipoServico ?? SERVICE_TIPOS[0]),
      });
    } else {
      setForm(EMPTY);
      setProposal({
        teamName: "",
        scope: "",
        agreedValue: "",
        paymentMethod: "",
        paymentConditions: "",
        contractTerms: starterContractTerms(SERVICE_TIPOS[0]),
      });
    }
  }, [open, service]);

  const payload = () => ({
    name: composedName,
    tipoServico: form.tipoServico,
    projectId: form.projectId === NONE ? null : Number(form.projectId),
    valorServico: form.valorServico ? Number(form.valorServico) : null,
    status: form.status,
    statusPagamento: form.statusPagamento,
    pagamentoRealizado: form.pagamentoRealizado,
    dataExecucao: form.dataExecucao ? new Date(form.dataExecucao).toISOString() : null,
    dataInicio: form.dataInicio ? new Date(form.dataInicio).toISOString() : null,
    dataTermino: form.dataTermino ? new Date(form.dataTermino).toISOString() : null,
    // A equipe escolhida neste formulário é o alvo da proposta, não uma atribuição.
    // Só a assinatura confirma a equipe; salvar a ficha preserva a atribuição atual.
    equipeExecucao: service?.equipeExecucao ?? null,
    endereco: form.endereco || null,
    responsavelEmail: form.responsavelEmail || null,
    observacoes: form.observacoes || null,
    valorProposto: form.valorProposto ? Number(form.valorProposto) : null,
    valorFechado: form.valorFechado ? Number(form.valorFechado) : null,
    custoLogistica: form.custoLogistica ? Number(form.custoLogistica) : null,
    outrosCustos: form.outrosCustos ? Number(form.outrosCustos) : null,
    // Omit untouched blanks on assignment so the API can apply profile defaults.
    // Clearing a previously populated field still sends null.
    formaPagamento: form.formaPagamento || (service?.formaPagamento ? null : undefined),
    pixConta: form.pixConta || (service?.pixConta ? null : undefined),
    bankDetails: form.bankDetails || (service?.bankDetails ? null : undefined),
    contactEmail: form.contactEmail || (service?.contactEmail ? null : undefined),
    contactPhone: form.contactPhone || (service?.contactPhone ? null : undefined),
    execucaoServicoId:
      form.tipoServico === "Visita Técnica" && form.execucaoServicoId !== NONE
        ? Number(form.execucaoServicoId)
        : null,
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      service
        ? api.patch<ServiceItem>(`/internal/services/${service.id}`, payload())
        : api.post<ServiceItem>("/internal/services", payload()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["internal-services"] });
      toast({ title: service ? "Serviço atualizado" : "Serviço criado" });
      onOpenChange(false);
    },
    onError: (err: Error) =>
      toast({ title: "Erro ao salvar", description: err.message, variant: "destructive" }),
  });

  const proposalLocked = service?.propostaStatus === "aceita" || service?.propostaStatus === "assinada";
  const proposalCanSend =
    !!service &&
    !proposalLocked &&
    proposal.teamName.trim().length > 0 &&
    proposal.scope.trim().length >= 10 &&
    Number(proposal.agreedValue) > 0 &&
    proposal.paymentMethod.trim().length > 0 &&
    proposal.paymentConditions.trim().length > 0 &&
    proposal.contractTerms.trim().length >= 10;

  const sendProposalMutation = useMutation({
    mutationFn: () => {
      if (!service) throw new Error("Salve o serviço antes de enviar a proposta.");
      return api.post<ServiceItem & { proposalNotificationSent: boolean }>(`/internal/services/${service.id}/proposal/send`, {
        teamName: proposal.teamName.trim(),
        scope: proposal.scope.trim(),
        agreedValue: Number(proposal.agreedValue),
        paymentMethod: proposal.paymentMethod.trim(),
        paymentConditions: proposal.paymentConditions.trim(),
        contractTerms: proposal.contractTerms.trim(),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["internal-services"] });
      toast({
        title: "Proposta enviada ao grupo da equipe",
        description: "O WhatsApp aceitou o envio, e a mensagem inclui o link direto para responder no app.",
      });
      onOpenChange(false);
    },
    onError: (err: Error) => {
      queryClient.invalidateQueries({ queryKey: ["internal-services"] });
      toast({ title: "Erro ao enviar proposta", description: err.message, variant: "destructive" });
    },
  });

  const set =
    (key: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{service ? "Formulário de Serviço" : "Novo Serviço"}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid md:grid-cols-2 gap-3">
            <div>
              <Label>Serviço (nome gerado automaticamente)</Label>
              <Input
                value={composedName}
                readOnly
                disabled
                className="opacity-80"
                placeholder="Selecione um projeto"
              />
            </div>
            <div>
              <Label>Tipo de serviço</Label>
              <Select
                value={form.tipoServico}
                onValueChange={(v) => setForm((f) => ({ ...f, tipoServico: v }))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {tipoOptions.map((t) => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-3">
            <div>
              <Label>Projeto</Label>
              <ProjectCombobox
                projects={projects ?? []}
                value={form.projectId}
                onChange={(v) => setForm((f) => ({ ...f, projectId: v }))}
              />
            </div>
            <div>
              <Label>Valor do serviço (R$)</Label>
              <Input type="number" value={form.valorServico} onChange={set("valorServico")} />
            </div>
          </div>

          {isVisitForm && (
            <div>
              <Label>Serviço de execução liberado por esta visita</Label>
              <Select
                value={form.execucaoServicoId}
                onValueChange={(v) => setForm((f) => ({ ...f, execucaoServicoId: v }))}
              >
                <SelectTrigger data-testid="select-execucao-servico">
                  <SelectValue placeholder="Selecione" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Nenhum</SelectItem>
                  {linkableServices.map((s) => (
                    <SelectItem key={s.id} value={String(s.id)}>
                      #{s.id} — {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {form.projectId === NONE && (
                <p className="text-[11px] text-muted-foreground mt-1">Escolha o projeto para listar os serviços.</p>
              )}
            </div>
          )}

          <div className="grid md:grid-cols-3 gap-3">
            <div>
              <Label>Data de execução</Label>
              <Input type="datetime-local" value={form.dataExecucao} onChange={set("dataExecucao")} />
            </div>
            <div>
              <Label>Início</Label>
              <Input type="datetime-local" value={form.dataInicio} onChange={set("dataInicio")} />
            </div>
            <div>
              <Label>Término</Label>
              <Input type="datetime-local" value={form.dataTermino} onChange={set("dataTermino")} />
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="proposal-team">Equipe para a proposta</Label>
              <Select
                value={form.equipeExecucao || NONE}
                onValueChange={(v) => {
                  const teamName = v === NONE ? "" : v;
                  setForm((f) => ({ ...f, equipeExecucao: teamName }));
                  setProposal((current) => ({ ...current, teamName }));
                }}
                disabled={proposalLocked}
              >
                <SelectTrigger id="proposal-team" data-testid="select-proposal-team">
                  <SelectValue placeholder="Sem equipe" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Sem equipe</SelectItem>
                  {legacyTeam && (
                    <SelectItem value={legacyTeam}>{legacyTeam} (equipe removida)</SelectItem>
                  )}
                  {(installers ?? []).map((acc) => (
                    <SelectItem key={acc.id} value={acc.teamName}>
                      {acc.teamName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {(() => {
                const acc = (installers ?? []).find((a) => a.teamName === form.equipeExecucao);
                return acc ? (
                  <div className="mt-2"><QualificationWarning summary={acc.qualificationSummary} teamName={acc.teamName} /></div>
                ) : null;
              })()}
              {service?.equipeExecucao && (
                <p className="mt-1 text-xs text-muted-foreground" data-testid="text-current-assigned-team">
                  Atribuição atual: {service.equipeExecucao}. A proposta não altera essa atribuição.
                </p>
              )}
            </div>
            <div>
              <Label>Responsável (e-mail)</Label>
              <Input value={form.responsavelEmail} onChange={set("responsavelEmail")} />
            </div>
          </div>

          <div>
            <Label>Endereço</Label>
            <Input value={form.endereco} onChange={set("endereco")} />
          </div>

          <div className="grid md:grid-cols-2 gap-3">
            <div>
              <Label>Status</Label>
              <Select value={form.status} onValueChange={(v) => setForm((f) => ({ ...f, status: v }))}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SERVICE_STATUS.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Status do pagamento</Label>
              <Select
                value={form.statusPagamento}
                onValueChange={(v) => setForm((f) => ({ ...f, statusPagamento: v }))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SERVICE_STATUS_PAGAMENTO.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex items-center justify-between bg-background/50 rounded-xl px-4 py-3">
            <Label className="mb-0">Pagamento realizado</Label>
            <Switch
              checked={form.pagamentoRealizado}
              onCheckedChange={(v) => setForm((f) => ({ ...f, pagamentoRealizado: v }))}
            />
          </div>

          <div className="border border-white/5 rounded-xl p-4 space-y-3">
            <Label className="text-xs uppercase tracking-wider text-muted-foreground">Financeiro</Label>
            <div className="grid md:grid-cols-2 gap-3">
              <div>
                <Label>Valor proposto (R$)</Label>
                <Input type="number" value={form.valorProposto} onChange={set("valorProposto")} />
              </div>
              <div>
                <Label>Valor fechado (R$)</Label>
                <Input type="number" value={form.valorFechado} onChange={set("valorFechado")} />
              </div>
              <div>
                <Label>Custo de logística (R$)</Label>
                <Input type="number" value={form.custoLogistica} onChange={set("custoLogistica")} />
              </div>
              <div>
                <Label>Outros custos (R$)</Label>
                <Input type="number" value={form.outrosCustos} onChange={set("outrosCustos")} />
              </div>
              <div>
                <Label>Forma de pagamento</Label>
                <Input value={form.formaPagamento} onChange={set("formaPagamento")} placeholder="PIX, transferência..." />
              </div>
              <div>
                <Label>Conta / chave PIX</Label>
                <Input value={form.pixConta} onChange={set("pixConta")} />
              </div>
              <div>
                <Label>Dados bancários da equipe</Label>
                <Input value={form.bankDetails} onChange={set("bankDetails")} />
              </div>
              <div>
                <Label>E-mail de contato da equipe</Label>
                <Input type="email" value={form.contactEmail} onChange={set("contactEmail")} />
              </div>
              <div>
                <Label>Telefone da equipe</Label>
                <Input value={form.contactPhone} onChange={set("contactPhone")} />
              </div>
            </div>
          </div>

          <div>
            <Label>Observações</Label>
            <Textarea value={form.observacoes} onChange={set("observacoes")} rows={3} />
          </div>

          <section className="rounded-xl border border-primary/20 bg-primary/5 p-4 space-y-4" aria-labelledby="proposal-heading">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 id="proposal-heading" className="text-sm font-semibold">Proposta e assinatura</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Prepare os termos para a equipe. A equipe proposta não será atribuída ao serviço até a assinatura.
                </p>
              </div>
              <div
                data-testid="status-proposta"
                aria-live="polite"
                className="rounded-full border border-primary/20 bg-background px-3 py-1 text-xs font-medium"
              >
                Status: {service?.propostaStatus ? PROPOSAL_STATUS_LABELS[service.propostaStatus] : "Sem proposta"}
              </div>
            </div>

            <p className="text-sm" data-testid="text-equipe-proposta">
              <span className="text-muted-foreground">Equipe selecionada para a proposta: </span>
              <span className="font-medium">{proposal.teamName || "Nenhuma selecionada"}</span>
            </p>

            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <Label htmlFor="proposal-value">Valor acordado (R$)</Label>
                <Input
                  id="proposal-value"
                  data-testid="input-proposal-value"
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={proposal.agreedValue}
                  onChange={(event) => setProposal((current) => ({ ...current, agreedValue: event.target.value }))}
                  disabled={proposalLocked}
                />
              </div>
              <div className="md:col-span-2">
                <Label htmlFor="proposal-scope">Escopo do trabalho</Label>
                <Textarea
                  id="proposal-scope"
                  data-testid="input-proposal-scope"
                  value={proposal.scope}
                  onChange={(event) => setProposal((current) => ({ ...current, scope: event.target.value }))}
                  rows={3}
                  minLength={10}
                  disabled={proposalLocked}
                  placeholder="Descreva os serviços, entregas e limites do trabalho."
                />
              </div>
              <div>
                <Label htmlFor="proposal-payment-method">Forma de pagamento</Label>
                <Input
                  id="proposal-payment-method"
                  data-testid="input-proposal-payment-method"
                  value={proposal.paymentMethod}
                  onChange={(event) => setProposal((current) => ({ ...current, paymentMethod: event.target.value }))}
                  disabled={proposalLocked}
                  placeholder="PIX, transferência, etc."
                />
              </div>
              <div>
                <Label htmlFor="proposal-payment-conditions">Condições de pagamento</Label>
                <Textarea
                  id="proposal-payment-conditions"
                  data-testid="input-proposal-payment-conditions"
                  value={proposal.paymentConditions}
                  onChange={(event) => setProposal((current) => ({ ...current, paymentConditions: event.target.value }))}
                  rows={2}
                  disabled={proposalLocked}
                  placeholder="Ex.: entrada e saldo na conclusão"
                />
              </div>
              <div className="md:col-span-2">
                <Label htmlFor="proposal-contract-terms">Termos iniciais do contrato</Label>
                <Textarea
                  id="proposal-contract-terms"
                  data-testid="input-proposal-contract-terms"
                  value={proposal.contractTerms}
                  onChange={(event) => setProposal((current) => ({ ...current, contractTerms: event.target.value }))}
                  rows={6}
                  minLength={10}
                  disabled={proposalLocked}
                />
                <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-300">
                  Texto-base para revisão. É um rascunho inicial e exige análise jurídica antes do uso; não representa garantia de suficiência legal.
                </p>
              </div>
            </div>

            {service?.propostaStatus && service.propostaStatus !== "rascunho" && (
              <div className="rounded-lg border border-border/70 bg-background/70 p-3 space-y-1 text-xs" data-testid="content-proposal-details">
                <p><span className="text-muted-foreground">Equipe: </span>{service.propostaEquipe || "—"}</p>
                <p><span className="text-muted-foreground">Escopo: </span>{service.propostaEscopo || "—"}</p>
                <p><span className="text-muted-foreground">Valor: </span>{formatBRL(service.propostaValor)}</p>
                <p><span className="text-muted-foreground">Forma de pagamento: </span>{service.propostaFormaPagamento || "—"}</p>
                <p><span className="text-muted-foreground">Condições: </span>{service.propostaCondicoesPagamento || "—"}</p>
                {service.propostaEnviadaEm && (
                  <p>Enviada em {new Date(service.propostaEnviadaEm).toLocaleString("pt-BR")}</p>
                )}
                {service.propostaRespondidaEm && (
                  <p>
                    Respondida por {service.propostaRespondidaPor || "—"} em{" "}
                    {new Date(service.propostaRespondidaEm).toLocaleString("pt-BR")}
                  </p>
                )}
              </div>
            )}

            {(service?.propostaStatus === "aceita" || service?.propostaStatus === "assinada") && (
              <div className="rounded-lg border border-emerald-600/25 bg-emerald-600/5 p-3 space-y-3" data-testid="content-contract-review">
                <div>
                  <h4 className="text-sm font-semibold">
                    {service.propostaStatus === "assinada" ? "Contrato assinado" : "Contrato para assinatura"}
                  </h4>
                  <p className="text-xs text-muted-foreground" data-testid="text-contract-version">
                    Versão {service.contratoVersao ?? "—"}
                  </p>
                </div>
                <div className="grid gap-1 text-xs sm:grid-cols-2" data-testid="content-signature-metadata">
                  <p>Assinado por: {service.contratoAssinadoPor || "—"}</p>
                  <p>CPF: {service.contratoAssinadoCpf || "—"}</p>
                  <p className="sm:col-span-2">
                    Data e hora: {service.contratoAssinadoEm
                      ? new Date(service.contratoAssinadoEm).toLocaleString("pt-BR")
                      : "—"}
                  </p>
                </div>
                <div>
                  <Label htmlFor="stored-contract-content">Conteúdo exato do contrato assinado</Label>
                  <pre
                    id="stored-contract-content"
                    data-testid="text-stored-contract-content"
                    className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-md border bg-background p-3 font-sans text-xs leading-relaxed"
                  >
                    {service.contratoConteudo ?? "Conteúdo do contrato não disponível."}
                  </pre>
                </div>
              </div>
            )}
            {service?.propostaStatus === "ajuste_data_solicitado" && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm" data-testid="notice-proposal-date-change">
                <p className="font-medium">A equipe aceitou o serviço, mas pediu alteração de data.</p>
                <p className="mt-1 text-muted-foreground">
                  Data prevista: {service.dataExecucao
                    ? new Date(service.dataExecucao).toLocaleString("pt-BR")
                    : "não definida"}
                  {" · "}Nova data solicitada: {service.propostaDataSolicitada
                    ? new Date(`${service.propostaDataSolicitada}T12:00:00`).toLocaleDateString("pt-BR")
                    : "não informada"}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Ajuste a data prevista acima e envie a proposta novamente para a equipe confirmar o novo agendamento.
                </p>
              </div>
            )}

            {!service ? (
              <p className="text-xs text-muted-foreground" data-testid="text-proposal-save-required">
                Salve o serviço antes de enviar a proposta. Salvar o serviço não envia a proposta nem atribui a equipe.
              </p>
            ) : proposalLocked ? (
              <p className="text-xs text-muted-foreground" data-testid="text-proposal-locked">
                Esta proposta já foi aceita ou assinada e não pode ser substituída.
              </p>
            ) : (
              <Button
                type="button"
                className="w-full"
                data-testid="button-send-proposal"
                disabled={!proposalCanSend || sendProposalMutation.isPending}
                onClick={() => sendProposalMutation.mutate()}
              >
                {sendProposalMutation.isPending ? "Enviando proposta..." : "Enviar proposta à equipe"}
              </Button>
            )}
          </section>

          {service ? (
            <div className="space-y-3">
              <div className="grid md:grid-cols-2 gap-3">
                {!["enviada", "aceita", "assinada"].includes(service.propostaStatus ?? "") && (
                  <UploadSection service={service} target="contract" title="Contrato de prestação (legado)" icon={FileSignature} />
                )}
                <UploadSection service={service} target="comprovante" title="Comprovante de pagamento" icon={Receipt} />
              </div>
              <MembersPicker service={service} teamName={service.equipeExecucao ?? ""} />
              <MaterialChainSection service={service} />
              <ExecutionSection serviceId={service.id} />
              <ReturnsPanel serviceId={service.id} canOpen />
              {service.status === "Concluído" && <QualityRatingSection service={service} />}
              <div className="grid md:grid-cols-2 gap-3">
                <FileSection service={service} kind="contrato_escopo" title="Contrato e Escopo (links)" />
                <FileSection
                  service={service}
                  kind="imagens_documentacao"
                  title="Imagens e Documentação"
                />
              </div>
              {["instalacao", "instalacao usina", "instalacao de usina"].includes(
                (form.tipoServico || "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim(),
              ) && <LightingDesignSection service={service} />}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Salve o serviço para anexar contrato, comprovante, membros e documentação.
            </p>
          )}

          <Button
            className="w-full"
            disabled={!composedName || saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            {saveMutation.isPending ? "Salvando..." : "Salvar serviço"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
