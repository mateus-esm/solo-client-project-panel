import { useParams, Link } from 'wouter';
import { useInstallerService, useUpdateServiceStatus, useUploadServiceFile, useRespondToServiceProposal, useSignServiceContract, useAcceptContract, type Service } from '@/hooks/use-installer-services';
import { useTeamMembers, useProposeServiceMembers } from '@/hooks/use-installer-team';
import { InstallerLayout } from '@/components/installer-layout';
import { useState, useEffect, useRef, useCallback } from 'react';
import { format, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { 
  MapPin, Wrench, CalendarClock, User, CheckCircle2, 
  Activity, Clock, Camera, FileText, Send, Loader2, ArrowRight, Users, XCircle, ShieldAlert
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Separator } from '@/components/ui/separator';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { ServiceExecutionCard } from '@/components/service-execution';
import { ReturnsCard } from '@/components/service-returns';
import { ServiceMaterialsCard } from '@/components/service-materials';
import { ServiceChecklist, serviceChecklistMissingItems } from '@/components/service-checklist';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter
} from "@/components/ui/dialog";

// Escalação: pick which team members go to this service and submit for admin approval.
function ServiceTeamCard({ service }: { service: Service }) {
  const { data: members, isLoading } = useTeamMembers();
  const propose = useProposeServiceMembers();
  const { toast } = useToast();
  const assigned = (service.members ?? []).map((m) => m.id);
  const [selected, setSelected] = useState<number[]>(assigned);
  const initRef = useRef<number | null>(null);

  useEffect(() => {
    if (initRef.current !== service.id) {
      initRef.current = service.id;
      setSelected((service.members ?? []).map((m) => m.id));
    }
  }, [service]);

  const toggle = (id: number) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const status = service.escalacaoStatus;
  const statusBadge =
    status === 'pendente' ? (
      <Badge className="bg-chart-3/10 text-chart-3 border-chart-3/30 border shadow-none">
        <Clock className="w-3 h-3 mr-1" /> Aguardando aprovação
      </Badge>
    ) : status === 'aprovada' ? (
      <Badge className="bg-energy-green/10 text-energy-green border-energy-green/30 border shadow-none">
        <CheckCircle2 className="w-3 h-3 mr-1" /> Aprovada
      </Badge>
    ) : status === 'recusada' ? (
      <Badge className="bg-destructive/10 text-destructive border-destructive/30 border shadow-none">
        <XCircle className="w-3 h-3 mr-1" /> Recusada
      </Badge>
    ) : null;

  const dirty =
    selected.length !== assigned.length || selected.some((id) => !assigned.includes(id));

  return (
    <Card className="border-border/60 shadow-sm">
      <CardHeader>
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Users className="w-5 h-5 text-primary" />
            Equipe do Serviço
          </CardTitle>
          {statusBadge}
        </div>
        <CardDescription>
          Selecione os membros que vão ao serviço e envie para aprovação da Solo Energia.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {status === 'recusada' && (
          <p className="text-sm text-destructive bg-destructive/10 rounded-xl px-4 py-3">
            A escalação anterior foi recusada. Monte uma nova equipe e envie novamente.
          </p>
        )}
        {isLoading ? (
          <div className="flex items-center justify-center h-20">
            <Loader2 className="w-5 h-5 animate-spin text-primary" />
          </div>
        ) : !members || members.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Você ainda não cadastrou membros.{' '}
            <Link href="/team" className="text-primary hover:underline">
              Cadastrar na Minha Equipe
            </Link>
            .
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {members.map((m) => {
              const active = selected.includes(m.id);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => toggle(m.id)}
                  className={cn(
                    'px-3 py-1.5 rounded-full text-sm border transition-colors',
                    active
                      ? 'bg-primary/15 text-primary border-primary/30'
                      : 'text-muted-foreground border-border/60 hover:bg-muted/50'
                  )}
                >
                  {m.name}
                </button>
              );
            })}
          </div>
        )}
        {members && members.length > 0 && (
          <Button
            disabled={selected.length === 0 || propose.isPending || (!dirty && status === 'pendente')}
            onClick={() =>
              propose.mutate(
                { serviceId: service.id, memberIds: selected },
                {
                  onSuccess: () =>
                    toast({ title: 'Escalação enviada', description: 'Aguardando aprovação da Solo Energia.' }),
                  onError: (err: Error) =>
                    toast({ title: 'Erro ao enviar escalação', description: err.message, variant: 'destructive' }),
                }
              )
            }
          >
            {propose.isPending ? (
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            ) : (
              <Send className="w-4 h-4 mr-2" />
            )}
            Enviar para aprovação
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function ProposalContractCard({ service }: { service: Service }) {
  const respond = useRespondToServiceProposal();
  const sign = useSignServiceContract();
  const { toast } = useToast();
  const [fullName, setFullName] = useState('');
  const [cpf, setCpf] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [signError, setSignError] = useState('');
  const [requestingDateChange, setRequestingDateChange] = useState(false);
  const [requestedDate, setRequestedDate] = useState('');
  const digitsCpf = cpf.replace(/\D/g, '').slice(0, 11);
  const status = service.propostaStatus;
  const hasProposal = Boolean(
    (status && status !== 'rascunho') || service.propostaEscopo || service.propostaValor != null ||
    service.propostaFormaPagamento || service.propostaCondicoesPagamento
  );
  const showOfferDetails = status === 'enviada' || status === 'aceita' || status === 'ajuste_data_solicitado' || status === 'recusada' || status === 'assinada';

  const formatCpf = (value: string | null | undefined) => {
    const digits = (value ?? '').replace(/\D/g, '').slice(0, 11);
    if (digits.length !== 11) return value || 'Não informado';
    return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  };
  const maskCpfInput = (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 11);
    if (digits.length > 9) return digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{1,2}).*/, '$1.$2.$3-$4');
    if (digits.length > 6) return digits.replace(/^(\d{3})(\d{3})(\d{1,3}).*/, '$1.$2.$3');
    if (digits.length > 3) return digits.replace(/^(\d{3})(\d{1,3}).*/, '$1.$2');
    return digits;
  };
  const statusConfig = {
    enviada: { label: 'Aguardando decisão', className: 'bg-chart-3/10 text-chart-3 border-chart-3/30', icon: Clock },
    aceita: { label: 'Proposta aceita', className: 'bg-energy-green/10 text-energy-green border-energy-green/30', icon: CheckCircle2 },
    ajuste_data_solicitado: { label: 'Mudança de data solicitada', className: 'bg-chart-3/10 text-chart-3 border-chart-3/30', icon: CalendarClock },
    recusada: { label: 'Proposta recusada', className: 'bg-destructive/10 text-destructive border-destructive/30', icon: XCircle },
    assinada: { label: 'Contrato assinado', className: 'bg-energy-green/10 text-energy-green border-energy-green/30', icon: CheckCircle2 },
    rascunho: { label: 'Em preparação', className: 'bg-muted text-muted-foreground border-border', icon: FileText },
  } as const;
  const config = status ? statusConfig[status] : null;
  const StatusIcon = config?.icon;
  const contractText = service.contratoConteudo;
  const formatMoney = (value: number) =>
    value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const formatSignatureDate = (dateString: string) => {
    try {
      return format(parseISO(dateString), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR });
    } catch {
      return dateString;
    }
  };
  const formatScheduledDate = (dateString: string | null) => {
    if (!dateString) return "Não definida";
    try {
      return format(parseISO(dateString), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR });
    } catch {
      return dateString;
    }
  };

  if (!hasProposal) return null;

  const handleDecision = (
    decision: 'aceitar' | 'recusar' | 'solicitar_mudanca_data',
    date?: string,
  ) => {
    respond.mutate(
      { id: service.id, decision, requestedDate: date },
      {
        onSuccess: (result) => {
          const title = decision === 'aceitar'
            ? 'Proposta aceita'
            : decision === 'recusar'
              ? 'Proposta recusada'
              : 'Pedido de nova data enviado';
          const description = result.managerNotificationSent === false
            ? 'Sua resposta foi registrada, mas o aviso ao gestor do CRM não foi enviado.'
            : decision === 'aceitar'
              ? 'O gestor do CRM foi avisado. O contrato está disponível abaixo para assinatura.'
              : decision === 'recusar'
                ? 'Sua decisão foi registrada e o gestor do CRM foi avisado.'
                : 'Você aceitou os termos e sugeriu outra data. O gestor do CRM foi avisado para ajustar o agendamento.';
          toast({ title, description });
          setRequestingDateChange(false);
          setRequestedDate('');
        },
        onError: (error: Error) => toast({
          title: 'Não foi possível responder à proposta',
          description: error.message,
          variant: 'destructive',
        }),
      },
    );
  };

  const handleSign = (event: React.FormEvent) => {
    event.preventDefault();
    sign.mutate(
      { id: service.id, fullName: fullName.trim(), cpf: digitsCpf },
      {
        onSuccess: () => {
          setSignError('');
          toast({ title: 'Contrato assinado', description: 'A assinatura foi registrada para este serviço.' });
          setConfirmed(false);
        },
        onError: (error: Error) => {
          setSignError(error.message);
          toast({
            title: 'Não foi possível assinar o contrato',
            description: error.message,
            variant: 'destructive',
          });
        },
      },
    );
  };

  return (
    <Card className="overflow-hidden border-primary/20 shadow-sm" data-testid="card-proposal-contract">
      <CardHeader className="bg-primary/[0.035]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg">
              <FileText className="h-5 w-5 text-primary" />
              Proposta e contrato
            </CardTitle>
            <CardDescription className="mt-1">
              Revise as condições enviadas para a equipe e acompanhe a formalização.
            </CardDescription>
          </div>
          {config && StatusIcon && (
            <Badge
              className={cn('flex items-center gap-1.5 border shadow-none', config.className)}
              data-testid="status-proposal"
              aria-label={`Status da proposta: ${config.label}`}
            >
              <StatusIcon className="h-3.5 w-3.5" />
              {config.label}
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-5 pt-5">
        {showOfferDetails && <div className="grid gap-3 sm:grid-cols-2" data-testid="content-proposal-details">
          {service.propostaValor != null && (
            <div className="rounded-xl border border-border/70 bg-muted/25 p-4 sm:col-span-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Valor da proposta</p>
              <p className="mt-1 text-2xl font-display font-bold text-foreground" data-testid="text-proposal-value">{formatMoney(service.propostaValor)}</p>
            </div>
          )}
          {service.propostaFormaPagamento && (
            <div className="rounded-lg bg-muted/30 p-3">
              <p className="text-xs font-medium text-muted-foreground">Forma de pagamento</p>
              <p className="mt-1 text-sm font-medium" data-testid="text-proposal-payment-method">{service.propostaFormaPagamento}</p>
            </div>
          )}
          {service.propostaCondicoesPagamento && (
            <div className="rounded-lg bg-muted/30 p-3">
              <p className="text-xs font-medium text-muted-foreground">Condições de pagamento</p>
              <p className="mt-1 text-sm leading-relaxed" data-testid="text-proposal-payment-terms">{service.propostaCondicoesPagamento}</p>
            </div>
          )}
          {service.propostaEscopo && (
            <div className="rounded-lg bg-muted/30 p-3 sm:col-span-2">
              <p className="text-xs font-medium text-muted-foreground">Escopo proposto</p>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed" data-testid="text-proposal-scope">{service.propostaEscopo}</p>
            </div>
          )}
        </div>}

        {status === 'enviada' && (
          <div className="space-y-3 border-t border-border/60 pt-4">
            <p className="text-sm text-muted-foreground" data-testid="text-proposal-pending">
              Confirme se a equipe aceita o serviço na data abaixo, peça uma nova data ou recuse a proposta.
            </p>
            <p className="rounded-lg bg-muted/30 px-3 py-2 text-sm" data-testid="text-proposal-scheduled-date">
              Data prevista: <span className="font-semibold">{formatScheduledDate(service.dataExecucao)}</span>
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                data-testid="button-accept-proposal"
                className="flex-1"
                disabled={respond.isPending}
                onClick={() => handleDecision('aceitar')}
              >
                {respond.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                Aceitar data prevista
              </Button>
              <Button
                data-testid="button-request-proposal-date-change"
                className="flex-1"
                variant="outline"
                disabled={respond.isPending}
                onClick={() => setRequestingDateChange((open) => !open)}
              >
                <CalendarClock className="h-4 w-4" />
                Pedir nova data
              </Button>
              <Button
                data-testid="button-decline-proposal"
                className="flex-1"
                variant="outline"
                disabled={respond.isPending}
                onClick={() => handleDecision('recusar')}
              >
                <XCircle className="h-4 w-4" />
                Recusar proposta
              </Button>
            </div>
            {requestingDateChange && (
              <div className="space-y-3 rounded-xl border border-border/70 bg-muted/20 p-4" data-testid="form-proposal-date-change">
                <p className="text-sm text-muted-foreground">
                  Ao enviar, a equipe aceita os termos da proposta e solicita que o gestor confirme outra data.
                </p>
                <div className="space-y-2">
                  <Label htmlFor="proposal-requested-date">Nova data sugerida</Label>
                  <Input
                    id="proposal-requested-date"
                    data-testid="input-proposal-requested-date"
                    type="date"
                    min={new Intl.DateTimeFormat('en-CA', {
                      timeZone: 'America/Fortaleza',
                      year: 'numeric',
                      month: '2-digit',
                      day: '2-digit',
                    }).format(new Date())}
                    value={requestedDate}
                    onChange={(event) => setRequestedDate(event.target.value)}
                    required
                  />
                </div>
                <Button
                  type="button"
                  className="w-full"
                  data-testid="button-submit-proposal-date-change"
                  disabled={!requestedDate || respond.isPending}
                  onClick={() => handleDecision('solicitar_mudanca_data', requestedDate)}
                >
                  {respond.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                  Aceitar e pedir esta data
                </Button>
              </div>
            )}
          </div>
        )}
        {status === 'ajuste_data_solicitado' && (
          <p className="rounded-lg border border-chart-3/25 bg-chart-3/5 px-4 py-3 text-sm text-muted-foreground" data-testid="text-proposal-date-change-requested">
            A equipe aceitou os termos e pediu uma nova data
            {service.propostaDataSolicitada
              ? ` (${new Date(`${service.propostaDataSolicitada}T12:00:00`).toLocaleDateString('pt-BR')})`
              : ''}. O gestor do CRM recebeu o aviso e poderá ajustar o agendamento e enviar a proposta novamente.
          </p>
        )}
        {status === 'recusada' && (
          <p className="rounded-lg bg-destructive/5 px-4 py-3 text-sm text-muted-foreground" data-testid="text-proposal-declined">
            Esta proposta foi recusada. Não há assinatura disponível para este envio.
          </p>
        )}

        {(status === 'aceita' || status === 'assinada') && (
          <section className="space-y-4 border-t border-border/60 pt-5" aria-labelledby="contract-heading">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 id="contract-heading" className="font-display text-base font-semibold">Contrato personalizado</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  {service.contratoVersao != null
                    ? `Contrato ${service.contratoVersao} · Modelo ${service.contratoTemplateVersao ?? 'anterior'}`
                    : 'Texto salvo para esta proposta'}
                </p>
              </div>
              {status === 'assinada' && (
                <Badge className="border border-energy-green/30 bg-energy-green/10 text-energy-green shadow-none" data-testid="status-contract-signed">
                  Assinado
                </Badge>
              )}
            </div>
            <div
              className="max-h-[28rem] overflow-y-auto rounded-xl border border-border/70 bg-background px-4 py-4 text-sm leading-7 text-foreground"
              data-testid="content-contract-snapshot"
              aria-label="Texto exato do contrato personalizado"
            >
              {contractText ? (
                <div className="whitespace-pre-wrap">{contractText}</div>
              ) : (
                <p className="text-muted-foreground" data-testid="text-contract-unavailable">
                  O texto do contrato ainda não está disponível. Atualize a página ou entre em contato com o suporte antes de assinar.
                </p>
              )}
            </div>
            <div className="flex gap-3 rounded-lg border border-amber-500/25 bg-amber-500/8 p-3 text-sm text-foreground">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <p data-testid="notice-contract-legal-review">
                Este é um rascunho operacional inicial e requer revisão jurídica. Sua disponibilização não representa uma afirmação de suficiência legal.
              </p>
            </div>

            {status === 'assinada' ? (
              <div className="grid gap-3 rounded-xl bg-energy-green/5 p-4 sm:grid-cols-2" data-testid="content-contract-signature">
                <div>
                  <p className="text-xs font-medium text-muted-foreground">Responsável pela assinatura</p>
                  <p className="mt-1 text-sm font-semibold" data-testid="text-signature-name">{service.contratoAssinadoPor || 'Não informado'}</p>
                </div>
                <div>
                  <p className="text-xs font-medium text-muted-foreground">CPF</p>
                  <p className="mt-1 text-sm font-semibold" data-testid="text-signature-cpf">{formatCpf(service.contratoAssinadoCpf)}</p>
                </div>
                <div>
                  <p className="text-xs font-medium text-muted-foreground">Data e hora</p>
                  <p className="mt-1 text-sm font-semibold" data-testid="text-signature-timestamp">
                    {service.contratoAssinadoEm ? formatSignatureDate(service.contratoAssinadoEm) : 'Não informada'}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-muted-foreground">Versão assinada</p>
                  <p className="mt-1 text-sm font-semibold" data-testid="text-signature-version">
                    {service.contratoVersao ?? 'Não informada'}
                  </p>
                </div>
              </div>
            ) : (
              <form className="space-y-4 rounded-xl border border-border/70 bg-muted/15 p-4" onSubmit={handleSign} data-testid="form-contract-sign">
                <div>
                  <h4 className="font-semibold">Assinatura do responsável</h4>
                  <p className="mt-1 text-sm text-muted-foreground">Confira o resumo e o documento. Informe os dados de quem representa a equipe.</p>
                  <div className="mt-3 grid gap-2 rounded-lg bg-background/70 p-3 text-xs sm:grid-cols-2" data-testid="content-signing-summary">
                    <p><span className="text-muted-foreground">Serviço: </span>{service.name} · {service.tipoServico || 'Serviço'}</p>
                    <p><span className="text-muted-foreground">Cliente/projeto: </span>{service.projectId ? `${service.projectClientName || 'Cliente'} · Projeto #${service.projectId}` : 'Não vinculado'}</p>
                    <p><span className="text-muted-foreground">Equipe: </span>{service.propostaEquipe || '—'}</p>
                    <p><span className="text-muted-foreground">Valor acordado: </span>{service.propostaValor != null ? formatMoney(service.propostaValor) : '—'}</p>
                    <p><span className="text-muted-foreground">Forma de pagamento: </span>{service.propostaFormaPagamento || '—'}</p>
                    <p className="sm:col-span-2"><span className="text-muted-foreground">Condições: </span>{service.propostaCondicoesPagamento || '—'}</p>
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="contractSignerName">Nome completo do responsável</Label>
                    <Input
                      id="contractSignerName"
                      data-testid="input-contract-signer-name"
                      autoComplete="name"
                      value={fullName}
                      onChange={(event) => setFullName(event.target.value)}
                      required
                      maxLength={160}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="contractSignerCpf">CPF do responsável</Label>
                    <Input
                      id="contractSignerCpf"
                      data-testid="input-contract-signer-cpf"
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="000.000.000-00"
                      value={cpf}
                      onChange={(event) => setCpf(maskCpfInput(event.target.value))}
                      required
                      aria-describedby="contract-cpf-help"
                    />
                    <p id="contract-cpf-help" className="text-xs text-muted-foreground">Digite os 11 números do CPF.</p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <Checkbox
                    id="contractConfirm"
                    data-testid="checkbox-contract-confirm"
                    checked={confirmed}
                    onCheckedChange={(checked) => setConfirmed(checked === true)}
                    aria-label="Confirmo que li o contrato e autorizo o registro da assinatura"
                  />
                  <Label htmlFor="contractConfirm" className="cursor-pointer text-sm font-normal leading-relaxed">
                    Confirmo que revisei o texto acima e autorizo o registro da assinatura em nome da equipe.
                  </Label>
                </div>
                {signError && (
                  <p role="alert" data-testid="text-contract-sign-error" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                    {signError}
                  </p>
                )}
                <Button
                  type="submit"
                  data-testid="button-sign-contract"
                  disabled={!contractText || !fullName.trim() || digitsCpf.length !== 11 || !confirmed || sign.isPending}
                  className="w-full sm:w-auto"
                >
                  {sign.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  Assinar contrato
                </Button>
              </form>
            )}
          </section>
        )}
      </CardContent>
    </Card>
  );
}

export default function ServiceDetail() {
  const params = useParams();
  const id = params.id as string;
  const { data: service, isLoading } = useInstallerService(id);
  const updateStatus = useUpdateServiceStatus();
  const uploadFile = useUploadServiceFile();
  const acceptContract = useAcceptContract();
  const { toast } = useToast();

  const [notes, setNotes] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isPhotoDialogOpen, setIsPhotoDialogOpen] = useState(false);

  const initRef = useRef<number | null>(null);

  useEffect(() => {
    if (service && initRef.current !== service.id) {
      initRef.current = service.id;
      setNotes(service.observacoes || '');
    }
  }, [service]);

  if (isLoading || !service) {
    return (
      <InstallerLayout showBack>
        <div className="flex items-center justify-center h-64">
          <Loader2 className="w-8 h-8 animate-spin text-primary" />
        </div>
      </InstallerLayout>
    );
  }

  const getStatusConfig = (status: string) => {
    switch(status) {
      case 'Agendado': return { color: 'bg-chart-3/10 text-chart-3 border-chart-3/30', icon: CalendarClock, label: 'Agendado', next: 'Em Execução', nextLabel: 'Iniciar Serviço' };
      case 'Em Execução': return { color: 'bg-primary/15 text-primary border-primary/30', icon: Activity, label: 'Em Execução', next: 'Concluído', nextLabel: 'Finalizar Serviço' };
      case 'Concluído': return { color: 'bg-energy-green/10 text-energy-green border-energy-green/30', icon: CheckCircle2, label: 'Concluído', next: null, nextLabel: null };
      default: return { color: 'bg-muted text-muted-foreground border-white/10', icon: Clock, label: status, next: null, nextLabel: null };
    }
  };

  const statusConfig = getStatusConfig(service.status);
  const StatusIcon = statusConfig.icon;
  const checklistMissing = serviceChecklistMissingItems(service);
  const hasConfirmedAssignment = Boolean(service.equipeExecucao);

  const handleSaveNotes = () => {
    updateStatus.mutate(
      { id: service.id, observacoes: notes },
      {
        onSuccess: () => toast({ title: 'Observações salvas' }),
        onError: (err) => toast({ title: 'Erro ao salvar', description: err.message, variant: 'destructive' })
      }
    );
  };

  const handleUploadFile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) return;
    
    uploadFile.mutate(
      { id: service.id, file: selectedFile },
      {
        onSuccess: () => {
          toast({ title: 'Arquivo salvo com sucesso' });
          setSelectedFile(null);
          setIsPhotoDialogOpen(false);
        },
        onError: (err) => {
          toast({ title: 'Erro ao enviar arquivo', description: err.message, variant: 'destructive' });
        }
      }
    );
  };

  const formatDate = (dateString: string | null) => {
    if (!dateString) return 'Não definida';
    try {
      return format(parseISO(dateString), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR });
    } catch {
      return dateString;
    }
  };

  return (
    <InstallerLayout showBack title={`Serviço #${service.id}`}>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pb-20">
        
        {/* Main Info Column */}
        <div className="lg:col-span-2 space-y-6">
          <Card className="overflow-hidden border-border/60 shadow-sm">
            <div className="bg-secondary p-6 text-secondary-foreground flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-3 mb-2">
                  <Badge variant="outline" className="text-secondary-foreground/70 border-secondary-foreground/20 font-mono">
                    #{service.id}
                  </Badge>
                  <Badge className={cn("font-medium border shadow-none flex items-center gap-1.5", statusConfig.color)}>
                    <StatusIcon className="w-3.5 h-3.5" />
                    {statusConfig.label}
                  </Badge>
                </div>
                <h2 className="text-2xl font-display font-bold leading-tight">
                  {service.name}
                </h2>
              </div>
              
            </div>
            <CardContent className="p-0">
              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-border/40">
                <div className="p-6 space-y-6">
                  <div className="flex gap-4">
                    <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                      <Wrench className="w-5 h-5 text-primary" />
                    </div>
                    <div>
                      <p className="text-sm text-muted-foreground font-medium mb-1">Tipo de Serviço</p>
                      <p className="font-semibold text-foreground">{service.tipoServico || 'Padrão'}</p>
                    </div>
                  </div>

                  <div className="flex gap-4">
                    <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                      <CalendarClock className="w-5 h-5 text-primary" />
                    </div>
                    <div>
                      <p className="text-sm text-muted-foreground font-medium mb-1">Agendamento</p>
                      <p className="font-semibold text-foreground">{formatDate(service.dataExecucao)}</p>
                    </div>
                  </div>
                </div>

                <div className="p-6 space-y-6">
                  <div className="flex gap-4">
                    <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                      <MapPin className="w-5 h-5 text-primary" />
                    </div>
                    <div>
                      <p className="text-sm text-muted-foreground font-medium mb-1">Localização</p>
                      <p className="font-semibold text-foreground text-sm leading-relaxed">
                        {service.endereco || 'Endereço não informado'}
                      </p>
                    </div>
                  </div>

                  <div className="flex gap-4">
                    <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                      <User className="w-5 h-5 text-primary" />
                    </div>
                    <div>
                      <p className="text-sm text-muted-foreground font-medium mb-1">Contato</p>
                      <p className="font-semibold text-foreground">{service.responsavelEmail || 'Não informado'}</p>
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {service.propostaStatus === 'rascunho' && (service.contratoUrl || service.valorFechado != null) && (
            <Card className="border-border/60 shadow-sm" data-testid="card-legacy-contract">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <FileText className="h-5 w-5 text-primary" />
                  Contrato e pagamento
                </CardTitle>
                <CardDescription>Informações do serviço existente.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {service.valorFechado != null && (
                  <div className="flex items-center justify-between rounded-xl bg-muted/30 px-4 py-3">
                    <span className="text-sm text-muted-foreground">Valor acordado</span>
                    <span className="font-semibold text-foreground">
                      {service.valorFechado.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                    </span>
                  </div>
                )}
                {service.formaPagamento && (
                  <div className="flex items-center justify-between px-1">
                    <span className="text-sm text-muted-foreground">Forma de pagamento</span>
                    <span className="text-sm text-foreground">{service.formaPagamento}</span>
                  </div>
                )}
                {service.contratoUrl && (
                  <div className="space-y-3">
                    <a href={service.contratoUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 text-sm text-primary hover:underline">
                      <FileText className="h-4 w-4" /> Ver contrato
                    </a>
                    {service.contratoStatus === 'aceito' ? (
                      <div className="flex items-center gap-2 rounded-xl bg-energy-green/10 px-4 py-3 text-sm text-energy-green">
                        <CheckCircle2 className="h-4 w-4" />
                        Contrato aceito
                        {service.contratoAceitoEm
                          ? ` em ${format(parseISO(service.contratoAceitoEm), 'dd/MM/yyyy', { locale: ptBR })}`
                          : ''}
                      </div>
                    ) : (
                      <Button
                        className="w-full"
                        data-testid="button-accept-legacy-contract"
                        disabled={acceptContract.isPending}
                        onClick={() => acceptContract.mutate(service.id, {
                          onSuccess: () => toast({ title: 'Contrato aceito', description: 'O aceite foi registrado.' }),
                          onError: (error: Error) => toast({ title: 'Erro', description: error.message, variant: 'destructive' }),
                        })}
                      >
                        {acceptContract.isPending
                          ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          : <CheckCircle2 className="mr-2 h-4 w-4" />}
                        Aceitar contrato
                      </Button>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          <ProposalContractCard service={service} />

          {!hasConfirmedAssignment && service.propostaStatus !== 'rascunho' && service.propostaStatus !== 'assinada' && (
            <p className="rounded-lg border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-muted-foreground" data-testid="text-assignment-pending">
              As ferramentas de execução serão liberadas quando o contrato for assinado e a atribuição da equipe for confirmada.
            </p>
          )}

          {hasConfirmedAssignment && (
            <>
              {/* Team escalation */}
              <ServiceTeamCard service={service} />
              <ServiceMaterialsCard service={service} />
              {(service.propostaStatus === 'rascunho' || service.propostaStatus === 'assinada') && (
                <ServiceExecutionCard service={service} checklistMissing={checklistMissing.length} />
              )}
              <ServiceChecklist service={service} />
              <ReturnsCard
                serviceId={service.id}
                canOpen={service.propostaStatus === 'rascunho' || service.propostaStatus === 'assinada'}
              />
            </>
          )}

          {/* Notes Section */}
          {hasConfirmedAssignment && <Card className="border-border/60 shadow-sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <FileText className="w-5 h-5 text-primary" />
                Anotações de Campo
              </CardTitle>
              <CardDescription>
                Registre detalhes importantes, intercorrências ou observações sobre a execução.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <Textarea
                  placeholder="Ex: Cliente solicitou mudança de local do inversor..."
                  className="min-h-[150px] resize-y bg-muted/30"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  disabled={service.status === 'Concluído'}
                />
                {service.status !== 'Concluído' && (
                  <Button 
                    variant="secondary" 
                    onClick={handleSaveNotes}
                    disabled={updateStatus.isPending || notes === service.observacoes}
                  >
                    {updateStatus.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Send className="w-4 h-4 mr-2" />}
                    Salvar Observações
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>}
        </div>

        {/* Sidebar Column */}
        <div className="space-y-6">
          {hasConfirmedAssignment && <Card className="border-border/60 shadow-sm flex flex-col h-full">
            <CardHeader className="pb-4">
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Camera className="w-5 h-5 text-primary" />
                  Relatório Fotográfico
                </CardTitle>
                <Badge variant="secondary" className="font-mono">
                  {service.files.length} fotos
                </Badge>
              </div>
              <CardDescription>
                Anexe fotos do local e comprovações do serviço.
              </CardDescription>
            </CardHeader>
            
            <CardContent className="flex-1 flex flex-col">
              <div className="flex-1 space-y-3 mb-6">
                {service.files.length === 0 ? (
                  <div className="flex flex-col items-center justify-center text-center p-6 border-2 border-dashed border-border/50 rounded-lg h-32 bg-muted/20">
                    <Camera className="w-8 h-8 text-muted-foreground/40 mb-2" />
                    <p className="text-sm text-muted-foreground font-medium">Nenhuma foto anexada</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    {service.files.map(file => {
                      const isImage = /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(file.name || '');
                      return (
                      <a 
                        key={file.id} 
                        href={file.url} 
                        target="_blank" 
                        rel="noreferrer"
                        className="group relative block aspect-square rounded-lg border border-border/60 overflow-hidden bg-muted hover:border-primary transition-colors"
                      >
                        {isImage ? (
                          <img
                            src={file.url}
                            alt={file.name || 'Foto'}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-muted/40 p-3">
                            <FileText className="w-8 h-8 text-primary" />
                            <span className="text-xs text-center text-foreground line-clamp-2">{file.name || 'Arquivo'}</span>
                          </div>
                        )}
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-2 opacity-0 group-hover:opacity-100 transition-opacity">
                          <p className="text-xs text-white truncate font-medium">{file.name || 'Foto'}</p>
                        </div>
                      </a>
                      );
                    })}
                  </div>
                )}
              </div>

              {service.status !== 'Concluído' && hasConfirmedAssignment && (
                <Dialog open={isPhotoDialogOpen} onOpenChange={setIsPhotoDialogOpen}>
                  <DialogTrigger asChild>
                    <Button className="w-full mt-auto" variant="outline">
                      <Camera className="w-4 h-4 mr-2" />
                      Adicionar foto ou arquivo
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                      <DialogTitle>Adicionar foto ou arquivo</DialogTitle>
                      <DialogDescription>
                        Selecione uma foto da galeria ou um arquivo do dispositivo.
                      </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleUploadFile} className="space-y-4 py-4">
                      <div className="space-y-2">
                        <Label htmlFor="serviceFile">Foto ou arquivo *</Label>
                        <Input
                          id="serviceFile"
                          type="file"
                          accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt"
                          required
                          onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                        />
                        <p className="text-xs text-muted-foreground">Até 10 MB. Imagens, PDF, Word, Excel ou TXT.</p>
                      </div>
                      {selectedFile && (
                        <p className="text-sm text-foreground truncate rounded-lg bg-muted/40 px-3 py-2">
                          Selecionado: {selectedFile.name}
                        </p>
                      )}
                      <DialogFooter>
                        <Button type="button" variant="ghost" onClick={() => setIsPhotoDialogOpen(false)}>
                          Cancelar
                        </Button>
                        <Button type="submit" disabled={!selectedFile || uploadFile.isPending}>
                          {uploadFile.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                          Enviar arquivo
                        </Button>
                      </DialogFooter>
                    </form>
                  </DialogContent>
                </Dialog>
              )}
            </CardContent>
          </Card>}
        </div>
        
      </div>
    </InstallerLayout>
  );
}
