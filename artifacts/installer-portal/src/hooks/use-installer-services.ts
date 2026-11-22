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

export interface Service {
  id: number;
  projectId: number | null;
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
  propostaEquipe: string | null;
  propostaStatus: 'rascunho' | 'enviada' | 'aceita' | 'recusada' | 'assinada' | null;
  propostaEscopo: string | null;
  propostaValor: number | null;
  propostaFormaPagamento: string | null;
  propostaCondicoesPagamento: string | null;
  propostaEnviadaEm: string | null;
  propostaRespondidaEm: string | null;
  propostaRespondidaPor: string | null;
  contratoTermos: string | null;
  contratoConteudo: string | null;
  contratoVersao: string | number | null;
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
    mutationFn: async ({ id, decision }: { id: number; decision: 'aceitar' | 'recusar' }) => {
      const res = await fetch(`/api/installer/services/${id}/proposal/respond`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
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
