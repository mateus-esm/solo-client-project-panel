import { useRef } from "react";
import { AlertCircle, BookOpen, Camera, CheckCircle2, FileText, Loader2, Upload } from "lucide-react";
import {
  type Service,
  useUpdateServiceChecklist,
  useUploadChecklistEvidence,
} from "@/hooks/use-installer-services";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";

type ChecklistItem = { key: string; label: string; evidenceRequired?: boolean };
type ChecklistTemplate = {
  title: string;
  popTitle: string;
  popSteps: string[];
  items: ChecklistItem[];
};

const CHECKLISTS: Record<string, ChecklistTemplate> = {
  visita_tecnica: {
    title: "Visita Técnica",
    popTitle: "POP inicial — validar com a equipe técnica",
    popSteps: [
      "Confirmar acesso, endereço e condições de segurança antes de iniciar a vistoria.",
      "Registrar fotos dos locais e medidas observadas; anotar impedimentos e dúvidas para validação.",
      "Consolidar estrutura, distâncias, proteção elétrica e materiais necessários para orçamento/planejamento.",
      "Não executar intervenção elétrica durante a visita sem autorização e profissional habilitado.",
    ],
    items: [
      { key: "foto_local_inversor", label: "Fotografar o local previsto para o inversor", evidenceRequired: true },
      { key: "estrutura_telhado", label: "Verificar e fotografar as condições da estrutura do telhado", evidenceRequired: true },
      { key: "distancia_enel", label: "Registrar a distância entre inversor e padrão da Enel" },
      { key: "disjuntor", label: "Registrar o disjuntor existente e suas identificações", evidenceRequired: true },
      { key: "local_quadro", label: "Registrar o local previsto para quadro e disjuntores", evidenceRequired: true },
      { key: "materiais_ca", label: "Listar materiais necessários no lado CA e quantidades" },
      { key: "acesso_seguranca", label: "Registrar acesso, riscos observados e condições de segurança" },
      { key: "resumo_visita", label: "Salvar resumo da vistoria e pendências para o cliente/equipe" },
    ],
  },
  instalacao_usina: {
    title: "Instalação Usina",
    popTitle: "POP inicial — validar com a equipe técnica",
    popSteps: [
      "Antes de iniciar, conferir o escopo, o projeto disponível, materiais e condições de segurança do local.",
      "Executar a montagem conforme projeto aprovado e procedimentos da equipe responsável; não improvisar alterações.",
      "Registrar evidências legíveis de módulos, inversor, datalogger, strings, aterramento e proteções.",
      "Ao final, revisar o serviço, documentar pendências e orientar o responsável sobre o acompanhamento da usina.",
    ],
    items: [
      { key: "conferencia_materiais", label: "Conferir materiais e equipamentos recebidos" },
      { key: "projeto_luminotecnico", label: "Consultar o projeto luminotécnico anexado pela administração" },
      { key: "estrutura_fixacao", label: "Registrar estrutura e fixação antes da montagem", evidenceRequired: true },
      { key: "modulos_instalados", label: "Fotografar os módulos instalados", evidenceRequired: true },
      { key: "mapa_strings", label: "Anexar ou fotografar o mapa de strings executado", evidenceRequired: true },
      { key: "inversor_instalado", label: "Fotografar inversor instalado e identificação", evidenceRequired: true },
      { key: "datalogger", label: "Fotografar datalogger e registrar identificação", evidenceRequired: true },
      { key: "aterramento", label: "Fotografar os pontos de aterramento executados", evidenceRequired: true },
      { key: "disjuntores_padrao", label: "Fotografar disjuntores e conexões no padrão", evidenceRequired: true },
      { key: "quadro_eletrico", label: "Fotografar quadro elétrico identificado e fechado", evidenceRequired: true },
      { key: "comissionamento", label: "Registrar testes e comissionamento feitos por profissional habilitado" },
      { key: "limpeza_entrega", label: "Registrar limpeza, entrega e pendências da instalação" },
    ],
  },
  om: {
    title: "O&M",
    popTitle: "POP inicial — requer revisão técnica da Solo Energia antes da publicação",
    popSteps: [
      "Registrar a solicitação, sintomas informados e histórico disponível antes da inspeção.",
      "Inspecionar visualmente a usina e documentar anomalias com fotos, sem abrir equipamentos energizados.",
      "Qualquer medição, manobra ou intervenção deve ser feita somente por profissional habilitado, com autorização e procedimento de segurança aplicável.",
      "Registrar ações executadas, peças/insumos, resultados observados e recomendações para o próximo atendimento.",
    ],
    items: [
      { key: "relato_cliente", label: "Registrar relato do cliente e sintomas observados" },
      { key: "identificacao_usina", label: "Confirmar identificação da usina e equipamentos" },
      { key: "inspecao_visual", label: "Registrar inspeção visual de módulos, estrutura e cabeamento", evidenceRequired: true },
      { key: "inversor_alertas", label: "Fotografar inversor, tela/indicadores e alertas visíveis", evidenceRequired: true },
      { key: "monitoramento", label: "Registrar situação do monitoramento e datalogger", evidenceRequired: true },
      { key: "anomalias", label: "Fotografar e descrever anomalias ou danos encontrados", evidenceRequired: true },
      { key: "servico_realizado", label: "Descrever serviço realizado e materiais utilizados" },
      { key: "relatorio_recomendacoes", label: "Salvar relatório, recomendações e pendências" },
    ],
  },
};

function getChecklist(tipoServico: string | null): ChecklistTemplate | null {
  const normalized = (tipoServico ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
  if (normalized === "visita tecnica") return CHECKLISTS.visita_tecnica;
  if (["instalacao", "instalacao usina", "instalacao de usina"].includes(normalized)) return CHECKLISTS.instalacao_usina;
  if (["o&m", "om", "manutencao", "operacao e manutencao"].includes(normalized)) return CHECKLISTS.om;
  return null;
}

export function serviceChecklistMissingItems(service: Service): string[] {
  const template = getChecklist(service.tipoServico);
  if (!template) return [];
  return template.items
    .filter((item) => {
      const done = Boolean(service.checklistData?.[item.key]?.done);
      const hasEvidence = service.files.some((file) => file.kind === `evidence:${item.key}`);
      return !done || (item.evidenceRequired && !hasEvidence);
    })
    .map((item) => item.label);
}

export function ServiceChecklist({ service }: { service: Service }) {
  const template = getChecklist(service.tipoServico);
  const update = useUpdateServiceChecklist();
  const upload = useUploadChecklistEvidence();
  const { toast } = useToast();
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({});

  if (!template) return null;

  const doneCount = template.items.filter((item) => service.checklistData?.[item.key]?.done).length;
  const pending = serviceChecklistMissingItems(service);
  const isLocked = service.status === "Concluído";

  const save = (itemKey: string, values: { done?: boolean; notes?: string }) => {
    update.mutate(
      { id: service.id, itemKey, ...values },
      {
        onError: (err) => toast({ title: "Não foi possível salvar", description: err.message, variant: "destructive" }),
      },
    );
  };

  return (
    <div className="space-y-6">
      <Card className="border-border/60 shadow-sm">
        <CardHeader>
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <CardTitle className="flex items-center gap-2 text-lg">
              <CheckCircle2 className="h-5 w-5 text-primary" /> Checklist — {template.title}
            </CardTitle>
            <Badge variant="secondary">{doneCount}/{template.items.length} concluídos</Badge>
          </div>
          <CardDescription>Marque cada etapa, anexe as evidências solicitadas e registre observações.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {template.items.map((item) => {
            const progress = service.checklistData?.[item.key];
            const evidence = service.files.filter((file) => file.kind === `evidence:${item.key}`);
            return (
              <div key={item.key} className="rounded-xl border border-border/60 p-4 space-y-3">
                <div className="flex items-start gap-3">
                  <Checkbox
                    checked={Boolean(progress?.done)}
                    disabled={isLocked || update.isPending}
                    onCheckedChange={(checked) => save(item.key, { done: checked === true })}
                    aria-label={`Concluir: ${item.label}`}
                  />
                  <div className="flex-1">
                    <p className="text-sm font-medium">{item.label}</p>
                    {item.evidenceRequired && (
                      <p className="text-xs text-muted-foreground mt-1">Foto ou arquivo de evidência obrigatório.</p>
                    )}
                  </div>
                </div>
                <Textarea
                  placeholder="Observações deste item (opcional)"
                  defaultValue={progress?.notes ?? ""}
                  disabled={isLocked}
                  rows={2}
                  onBlur={(event) => {
                    if (event.target.value !== (progress?.notes ?? "")) save(item.key, { notes: event.target.value });
                  }}
                />
                <div className="flex flex-wrap items-center gap-2">
                  {evidence.map((file) => (
                    <a
                      key={file.id}
                      href={file.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                    >
                      <FileText className="h-3.5 w-3.5" /> {file.name || "Ver evidência"}
                    </a>
                  ))}
                  {!isLocked && (
                    <>
                      <input
                        ref={(node) => { fileInputs.current[item.key] = node; }}
                        type="file"
                        accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt"
                        className="hidden"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (!file) return;
                          upload.mutate(
                            { id: service.id, itemKey: item.key, file },
                            {
                              onSuccess: () => toast({ title: "Evidência anexada", description: file.name }),
                              onError: (err) => toast({ title: "Falha no envio", description: err.message, variant: "destructive" }),
                              onSettled: () => { event.target.value = ""; },
                            },
                          );
                        }}
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={upload.isPending}
                        onClick={() => fileInputs.current[item.key]?.click()}
                      >
                        {upload.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : item.evidenceRequired ? <Camera className="mr-2 h-4 w-4" /> : <Upload className="mr-2 h-4 w-4" />}
                        Anexar evidência
                      </Button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
          {pending.length > 0 && (
            <div className="flex gap-2 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-300 p-3 text-sm">
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
              <span>Faltam {pending.length} etapas/evidências para concluir o serviço.</span>
            </div>
          )}
        </CardContent>
      </Card>
      <Card className="border-border/60 shadow-sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg"><BookOpen className="h-5 w-5 text-primary" /> POP — {template.title}</CardTitle>
          <CardDescription>{template.popTitle}</CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="space-y-3 list-decimal pl-5 text-sm text-muted-foreground">
            {template.popSteps.map((step) => <li key={step} className="pl-1">{step}</li>)}
          </ol>
          {template.title === "O&M" && (
            <p className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
              Conteúdo provisório: a Solo Energia deve revisar e aprovar este procedimento antes de tratá-lo como POP oficial.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
