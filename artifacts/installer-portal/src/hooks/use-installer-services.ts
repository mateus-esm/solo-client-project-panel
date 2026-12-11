import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';

export interface ServiceFile {
  id: number;
  serviceId: number;
  kind: string;
  name: string | null;
  url: string;
  createdAt: string;
}

export interface ServiceChecklistProgress {
  [itemKey: string]: { done: boolean; notes?: string };
}

export interface TeamMember {
  id: number;
  accountId: number;
  name: string;
  documento: string | null;
  photoUrl: string | null;
  docUrl: string | null;
  createdAt: string;
}

export interface NotifyResult {
  status: 'enviado' | 'falhou';
  error?: string | null;
  at: string;
}

export interface DailyReport {
  id: number;
  reportDate: string;
  modulesInstalled: number | null;
  stringsDone: number | null;
  hoursWorked: number;
  headcount: number;
  progressPercent: number;
  occurrences: string | null;
  difficulties: string | null;
  weather: string;
  safety: string;
  nextSteps: string | null;
  submittedBy: string;
}

export interface WorkSession {
  id: number;
  serviceId: number;
  startedAt: string;
  startedBy: string;
  teamOnSite: string[];
  endedAt: string | null;
  endedBy: string | null;
  endKind: 'dia' | 'final' | null;
  startNotify: NotifyResult | null;
  endNotify: NotifyResult | null;
  reminderNotify: NotifyResult | null;
  report: DailyReport | null;
  photos: ServiceFile[];
}

export interface RdoInput {
  modulesInstalled?: number | null;
  stringsDone?: number | null;
  hoursWorked: number;
  headcount: number;
  progressPercent: number;
  occurrences?: string;
  difficulties?: string;
  weather: string;
  safety: string;
  nextSteps?: string;
}

export interface MaterialItem {
  id: number;
  descricao: string;
  quantidade: number;
  unidade: string;
}

export interface MaterialChain {
  executionServiceId: number | null;
  items: MaterialItem[];
  listaTravada?: boolean;
  steps: { key: string; label: string; done: boolean }[];
  liberado: boolean;
  motivo: string | null;
}

export interface Service {
  execucaoServicoId?: number | null;
  materiais?: MaterialChain | null;
  id: number;
  projectId: number | null;
  projectClientName?: string | null;
  name: string;
  tipoServico: string | null;
  status: string;
  statusPagamento: string;
  pagamentoRealizado: boolean;
  dataExecucao: string | null;
  dataInicio: string | null;
  dataTermino: string | null;
  equipeExecucao: string | null;
  endereco: string | null;
  responsavelEmail: string | null;
  observacoes: string | null;
  checklistData: ServiceChecklistProgress;
  valorFechado: number | null;
  formaPagamento: string | null;
  comprovanteUrl: string | null;
  contratoUrl: string | null;
  contratoStatus: string;
  contratoAceitoEm: string | null;
  contratoAceitoPor: string | null;
  escalacaoStatus: 'pendente' | 'aprovada' | 'recusada' | null;
  escalacaoEnviadaPor: string | null;
  escalacaoEnviadaEm: string | null;
  escalacaoDecididaPor: string | null;
  escalacaoDecididaEm: string | null;
  createdAt: string;
  updatedAt: string;
  files: ServiceFile[];
  members?: TeamMember[];
  execution?: WorkSession[];
  propostaEquipe: string | null;
  propostaStatus: 'rascunho' | 'enviada' | 'aceita' | 'ajuste_data_solicitado' | 'recusada' | 'assinada' | null;
  propostaEscopo: string | null;
  propostaValor: number | null;
  propostaFormaPagamento: string | null;
  propostaCondicoesPagamento: string | null;
  propostaDataSolicitada: string | null;
  propostaEnviadaEm: string | null;
  propostaRespondidaEm: string | null;
  propostaRespondidaPor: string | null;
  contratoTermos: string | null;
  contratoConteudo: string | null;
  contratoVersao: string | number | null;
  contratoTemplateCode: string | null;
  contratoTemplateVersao: number | null;
  contratoAssinadoEm: string | null;
  contratoAssinadoPor: string | null;
  contratoAssinadoCpf: string | null;
}

export function useInstallerServices() {
  return useQuery<Service[]>({
    queryKey: ['installer', 'services'],
    queryFn: async () => {
      const res = await fetch('/api/installer/services', {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!res.ok) throw new Error('Failed to fetch services');
      return res.json();
    },
  });
}

export function useInstallerService(id: string | number) {
  return useQuery<Service>({
    queryKey: ['installer', 'services', id],
    queryFn: async () => {
      const res = await fetch(`/api/installer/services/${id}`, {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!res.ok) throw new Error('Failed to fetch service');
      return res.json();
    },
    enabled: !!id,
  });
}

export function useUpdateServiceStatus() {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async ({ id, status, observacoes }: { id: number; status?: string; observacoes?: string }) => {
      const res = await fetch(`/api/installer/services/${id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, observacoes }),
      });
      if (!res.ok) throw new Error('Failed to update service');
      return res.json();
    },
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['installer', 'services'] });
      queryClient.invalidateQueries({ queryKey: ['installer', 'services', variables.id] });
    },
  });
}

export function useAcceptContract() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: number) => {
      const res = await fetch(`/api/installer/services/${id}/contract/accept`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message ?? 'Falha ao aceitar contrato');
      }
      return res.json();
    },
    onSuccess: (_data, id) => {
      queryClient.invalidateQueries({ queryKey: ['installer', 'services'] });
      queryClient.invalidateQueries({ queryKey: ['installer', 'services', id] });
    },
  });
}

export function useRespondToServiceProposal() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, decision, requestedDate }: {
      id: number;
      decision: 'aceitar' | 'recusar' | 'solicitar_mudanca_data';
      requestedDate?: string;
    }) => {
      const res = await fetch(`/api/installer/services/${id}/proposal/respond`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, ...(requestedDate ? { requestedDate } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message ?? 'Falha ao responder à proposta');
      return data;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['installer', 'services'] });
      queryClient.invalidateQueries({ queryKey: ['installer', 'services', variables.id] });
    },
  });
}

export function useSignServiceContract() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      fullName,
      cpf,
    }: {
      id: number;
      fullName: string;
      cpf: string;
    }) => {
      const res = await fetch(`/api/installer/services/${id}/contract/sign`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullName, cpf, confirm: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message ?? 'Falha ao assinar contrato');
      return data;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['installer', 'services'] });
      queryClient.invalidateQueries({ queryKey: ['installer', 'services', variables.id] });
    },
  });
}

export function useUploadServiceFile() {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async ({ id, file }: { id: number; file: File }) => {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch(`/api/installer/services/${id}/files`, {
        method: 'POST',
        credentials: 'include',
        body,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message ?? 'Falha ao enviar arquivo');
      }
      return res.json();
    },
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['installer', 'services', variables.id] });
    },
  });
}

export function useUpdateServiceChecklist() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      itemKey,
      done,
      notes,
    }: {
      id: number;
      itemKey: string;
      done?: boolean;
      notes?: string;
    }) => {
      const res = await fetch(`/api/installer/services/${id}/checklist`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemKey, done, notes }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message ?? "Falha ao salvar checklist");
      return data as { checklistData: ServiceChecklistProgress };
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["installer", "services", variables.id] });
    },
  });
}

export function useUploadChecklistEvidence() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      itemKey,
      file,
    }: {
      id: number;
      itemKey: string;
      file: File;
    }) => {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch(`/api/installer/services/${id}/checklist/${encodeURIComponent(itemKey)}/evidence`, {
        method: "POST",
        credentials: "include",
        body,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message ?? "Falha ao enviar evidência");
      return data as ServiceFile;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["installer", "services", variables.id] });
    },
  });
}

async function executionRequest(res: Response, fallback: string) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const pending = Array.isArray(data.pendingItems) ? ` Pendentes: ${data.pendingItems.join(', ')}.` : '';
    throw new Error((data.message ?? fallback) + pending);
  }
  return data;
}

export function useStartExecution() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) =>
      executionRequest(
        await fetch(`/api/installer/services/${id}/execution/start`, { method: 'POST', credentials: 'include' }),
        'Falha ao iniciar o serviço',
      ) as Promise<{ ok: boolean; startNotify: NotifyResult }>,
    onSuccess: (_d, id) => {
      queryClient.invalidateQueries({ queryKey: ['installer', 'services'] });
      queryClient.invalidateQueries({ queryKey: ['installer', 'services', String(id)] });
    },
  });
}

export function useUploadRdoPhoto() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, file }: { id: number; file: File }) => {
      const body = new FormData();
      body.append('file', file);
      return executionRequest(
        await fetch(`/api/installer/services/${id}/execution/photos`, { method: 'POST', credentials: 'include', body }),
        'Falha ao enviar foto',
      );
    },
    onSuccess: (_d, v) => {
      queryClient.invalidateQueries({ queryKey: ['installer', 'services', String(v.id)] });
    },
  });
}

export function useEndExecution() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, kind, rdo }: { id: number; kind: 'dia' | 'final'; rdo: RdoInput }) =>
      executionRequest(
        await fetch(`/api/installer/services/${id}/execution/end`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind, rdo }),
        }),
        'Falha ao enviar o RDO',
      ) as Promise<{ ok: boolean; kind: 'dia' | 'final'; endNotify: NotifyResult }>,
    onSuccess: (_d, v) => {
      queryClient.invalidateQueries({ queryKey: ['installer', 'services'] });
      queryClient.invalidateQueries({ queryKey: ['installer', 'services', String(v.id)] });
    },
  });
}

export function useSaveMaterials() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, items }: { id: number; items: { descricao: string; quantidade: number; unidade: string }[] }) => {
      const res = await fetch(`/api/installer/services/${id}/materials`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message ?? 'Falha ao salvar materiais');
      return data;
    },
    onSuccess: (_d, v) => {
      queryClient.invalidateQueries({ queryKey: ['installer', 'services'] });
      queryClient.invalidateQueries({ queryKey: ['installer', 'services', v.id] });
    },
  });
}

// ─── Retornos de serviço ─────────────────────────────────────────────────────

export interface ServiceReturn {
  id: number;
  serviceId: number;
  serviceName: string | null;
  tipoServico: string | null;
  endereco: string | null;
  reason: string;
  description: string | null;
  status: 'aberto' | 'agendado' | 'concluido' | 'cancelado';
  scheduledAt: string | null;
  openedBy: string;
  resolutionNote: string | null;
  closedAt: string | null;
  createdAt: string;
  photos: { id: number; name: string | null; url: string }[];
}

export function useInstallerReturns(serviceId?: number) {
  return useQuery<ServiceReturn[]>({
    queryKey: ['installer', 'returns', serviceId ?? 'all'],
    queryFn: async () => {
      const qs = serviceId !== undefined ? `?serviceId=${serviceId}` : '';
      const res = await fetch(`/api/installer/returns${qs}`, { credentials: 'include' });
      if (!res.ok) throw new Error('Falha ao carregar retornos');
      return res.json();
    },
  });
}

export function useOpenReturn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ serviceId, reason, description, files }: { serviceId: number; reason: string; description: string; files: File[] }) => {
      const created = (await executionRequest(
        await fetch(`/api/installer/services/${serviceId}/returns`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason, description: description || null }),
        }),
        'Falha ao abrir o retorno',
      )) as ServiceReturn;
      const failed: string[] = [];
      for (const file of files) {
        try {
          await executionRequest(await postReturnPhoto(created.id, file), 'Falha ao enviar foto');
        } catch {
          failed.push(file.name);
        }
      }
      return { created, failed };
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['installer', 'returns'] }),
  });
}

function postReturnPhoto(returnId: number, file: File) {
  const body = new FormData();
  body.append('file', file);
  return fetch(`/api/installer/returns/${returnId}/photos`, { method: 'POST', credentials: 'include', body });
}

export function useUploadReturnPhoto() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, file }: { id: number; file: File }) =>
      executionRequest(await postReturnPhoto(id, file), 'Falha ao enviar foto'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['installer', 'returns'] }),
  });
}

export function useCloseReturn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, resolutionNote }: { id: number; resolutionNote: string }) =>
      executionRequest(
        await fetch(`/api/installer/returns/${id}/close`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ resolutionNote }),
        }),
        'Falha ao concluir o retorno',
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['installer', 'returns'] }),
  });
}
