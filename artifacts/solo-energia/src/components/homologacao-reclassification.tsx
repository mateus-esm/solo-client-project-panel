import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, ChevronDown, RefreshCw } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/internal-api";
import {
  HOMOLOGACAO_KANBAN_LABELS,
  HOMOLOGACAO_KANBAN_STAGES,
  type HomologacaoKanbanStage,
} from "@workspace/db/homologacao-workflow";

interface ReclassificationRow {
  projectId: number;
  clientName: string;
  currentStage: HomologacaoKanbanStage;
  suggestedStage: HomologacaoKanbanStage;
  reason: string;
}

interface PreviewResponse {
  rows: ReclassificationRow[];
}

interface ApplyResponse {
  applied: { projectId: number; fromStage: HomologacaoKanbanStage; toStage: HomologacaoKanbanStage; changed: boolean }[];
  notificationsMarkedRead: number;
  remindersCleared: number;
}

const PREVIEW_KEY = ["internal-homologacao-reclassification", "preview"];

export function HomologacaoReclassification() {
  const [open, setOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [selection, setSelection] = useState<Record<number, boolean> | null>(null);
  const [overrides, setOverrides] = useState<Record<number, HomologacaoKanbanStage>>({});
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const preview = useQuery<PreviewResponse>({
    queryKey: PREVIEW_KEY,
    queryFn: () => api.get<PreviewResponse>("/internal/homologacao/reclassification/preview"),
    enabled: open,
    staleTime: 0,
  });

  const apply = useMutation({
    mutationFn: (projects: { projectId: number; stage: HomologacaoKanbanStage }[]) =>
      api.post<ApplyResponse>("/internal/homologacao/reclassification/apply", { projects }),
    onSuccess: async (result) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: PREVIEW_KEY }),
        queryClient.invalidateQueries({ queryKey: ["internal-projects", "homologacao"] }),
      ]);
      setSelection(null);
      setOverrides({});
      setConfirmOpen(false);
      toast({
        title: "Reclassificação aplicada",
        description: `${result.applied.filter((row) => row.changed).length} fase(s) alterada(s), ${result.remindersCleared} lembrete(s) cancelado(s) e ${result.notificationsMarkedRead} notificação(ões) marcada(s) como lida(s).`,
      });
    },
    onError: (error: Error) => toast({
      title: "Não foi possível reclassificar",
      description: error.message,
      variant: "destructive",
    }),
  });

  const rows = preview.data?.rows ?? [];
  const selectedRows = useMemo(
    () => rows.filter((row) => selection?.[row.projectId] ?? true),
    [rows, selection],
  );
  const targetFor = (row: ReclassificationRow) => overrides[row.projectId] ?? row.suggestedStage;

  function toggleRow(projectId: number, checked: boolean) {
    setSelection((current) => {
      const next = current ?? Object.fromEntries(rows.map((row) => [row.projectId, true]));
      return { ...next, [projectId]: checked };
    });
  }

  function toggleAll(checked: boolean) {
    setSelection(Object.fromEntries(rows.map((row) => [row.projectId, checked])));
  }

  function confirmApply() {
    apply.mutate(selectedRows.map((row) => ({
      projectId: row.projectId,
      stage: targetFor(row),
    })));
  }

  return (
    <section className="mb-5 rounded-2xl border border-amber-500/20 bg-card p-4 sm:p-5" aria-label="Reclassificar projetos de homologação">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-foreground">Reclassificar projetos</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            Revise as fases sugeridas antes de aplicar. A operação não envia mensagens, não altera as etapas do ERP e não apaga documentos.
          </p>
        </div>
        <Button
          type="button"
          variant={open ? "outline" : "default"}
          onClick={() => setOpen((value) => !value)}
          data-testid="button-toggle-homologacao-reclassification"
        >
          {open ? "Fechar prévia" : "Abrir prévia"}
          <ChevronDown className={`ml-2 h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
        </Button>
      </div>

      {open && (
        <div className="mt-5">
          <div className="mb-3 flex flex-col gap-2 text-sm sm:flex-row sm:items-center sm:justify-between">
            <p className="text-muted-foreground">
              {preview.isLoading
                ? "Calculando as fases com base nos dados e documentos atuais…"
                : `${rows.length} projeto(s) na prévia · Alcides aparece primeiro para validação.`}
            </p>
            <Button type="button" variant="outline" size="sm" onClick={() => void preview.refetch()} disabled={preview.isFetching} data-testid="button-refresh-homologacao-reclassification">
              <RefreshCw className={`mr-2 h-3.5 w-3.5 ${preview.isFetching ? "animate-spin" : ""}`} />
              Atualizar prévia
            </Button>
          </div>

          {preview.error && (
            <div role="alert" className="mb-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              Não foi possível carregar a prévia. {preview.error.message}
            </div>
          )}

          {!preview.error && !preview.isLoading && rows.length === 0 && (
            <p className="rounded-xl border border-dashed border-white/10 p-6 text-center text-sm text-muted-foreground">
              Nenhum projeto de homologação para revisar.
            </p>
          )}

          {!preview.error && rows.length > 0 && (
            <>
              <div className="max-h-[60vh] overflow-auto rounded-xl border border-white/10">
                <table className="w-full min-w-[860px] text-left text-sm">
                  <thead className="sticky top-0 z-10 bg-background">
                    <tr className="border-b border-white/10 text-xs text-muted-foreground">
                      <th className="w-10 px-3 py-3">
                        <Checkbox
                          aria-label="Selecionar todos os projetos"
                          checked={selectedRows.length === rows.length}
                          onCheckedChange={(checked) => toggleAll(checked === true)}
                          data-testid="checkbox-select-all-reclassification"
                        />
                      </th>
                      <th className="px-3 py-3 font-medium">Projeto</th>
                      <th className="px-3 py-3 font-medium">Fase atual</th>
                      <th className="px-3 py-3 font-medium">Fase sugerida</th>
                      <th className="px-3 py-3 font-medium">Motivo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      const selected = selection?.[row.projectId] ?? true;
                      const isAlcides = row.clientName.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").includes("alcides");
                      return (
                        <tr key={row.projectId} className={`border-b border-white/5 align-top last:border-0 ${selected ? "" : "opacity-50"}`} data-testid={`row-reclassification-${row.projectId}`}>
                          <td className="px-3 py-3">
                            <Checkbox
                              checked={selected}
                              onCheckedChange={(checked) => toggleRow(row.projectId, checked === true)}
                              aria-label={`Selecionar ${row.clientName}`}
                              data-testid={`checkbox-reclassification-${row.projectId}`}
                            />
                          </td>
                          <td className="px-3 py-3 font-medium text-foreground">
                            <span>{row.clientName}</span>
                            <span className="ml-2 text-xs text-muted-foreground">#{row.projectId}</span>
                            {isAlcides && <Badge className="ml-2 border-primary/30 bg-primary/10 text-primary">Validar primeiro</Badge>}
                          </td>
                          <td className="px-3 py-3">
                            <Badge variant="secondary">{HOMOLOGACAO_KANBAN_LABELS[row.currentStage]}</Badge>
                          </td>
                          <td className="min-w-56 px-3 py-3">
                            <Select
                              value={targetFor(row)}
                              onValueChange={(value) => setOverrides((current) => ({
                                ...current,
                                [row.projectId]: value as HomologacaoKanbanStage,
                              }))}
                            >
                              <SelectTrigger aria-label={`Fase sugerida para ${row.clientName}`} data-testid={`select-reclassification-stage-${row.projectId}`}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {HOMOLOGACAO_KANBAN_STAGES.map((stage) => (
                                  <SelectItem key={stage} value={stage}>{HOMOLOGACAO_KANBAN_LABELS[stage]}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </td>
                          <td className="max-w-md px-3 py-3 text-xs leading-relaxed text-muted-foreground">{row.reason}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                  Ao confirmar, lembretes agendados serão cancelados e notificações existentes serão marcadas como lidas.
                </p>
                <Button
                  type="button"
                  onClick={() => setConfirmOpen(true)}
                  disabled={selectedRows.length === 0 || apply.isPending}
                  data-testid="button-confirm-homologacao-reclassification"
                >
                  <Check className="mr-2 h-4 w-4" />
                  Aplicar {selectedRows.length} projeto(s)
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmar reclassificação?</AlertDialogTitle>
            <AlertDialogDescription>
              As fases escolhidas serão aplicadas a {selectedRows.length} projeto(s). Os lembretes pendentes serão cancelados e as notificações antigas marcadas como lidas. Nenhuma mensagem será enviada e as etapas do ERP permanecerão iguais.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={apply.isPending}>Revisar novamente</AlertDialogCancel>
            <AlertDialogAction onClick={confirmApply} disabled={apply.isPending} data-testid="button-apply-homologacao-reclassification">
              {apply.isPending ? "Aplicando…" : "Confirmar e aplicar"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
