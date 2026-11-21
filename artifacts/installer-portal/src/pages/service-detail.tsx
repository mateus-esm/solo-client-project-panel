import { useParams, Link } from 'wouter';
import { useInstallerService, useUpdateServiceStatus, useUploadServiceFile, useAcceptContract, type Service } from '@/hooks/use-installer-services';
import { useTeamMembers, useProposeServiceMembers } from '@/hooks/use-installer-team';
import { InstallerLayout } from '@/components/installer-layout';
import { useState, useEffect, useRef, useCallback } from 'react';
import { format, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { 
  MapPin, Wrench, CalendarClock, User, CheckCircle2, 
  Activity, Clock, Camera, FileText, Send, Loader2, ArrowRight, Users, XCircle
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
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

  const handleUpdateStatus = () => {
    if (!statusConfig.next) return;
    updateStatus.mutate(
      { id: service.id, status: statusConfig.next, observacoes: notes },
      {
        onSuccess: () => {
          toast({ title: 'Status atualizado com sucesso' });
        },
        onError: (err) => {
          toast({ title: 'Erro ao atualizar status', description: err.message, variant: 'destructive' });
        }
      }
    );
  };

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
              
              {statusConfig.next && (
                <Button 
                  size="lg"
                  className={cn(
                    "whitespace-nowrap shadow-md",
                    statusConfig.next === 'Concluído' ? 'bg-green-600 hover:bg-green-700 text-white' : ''
                  )}
                  onClick={handleUpdateStatus}
                  disabled={updateStatus.isPending || (statusConfig.next === 'Concluído' && checklistMissing.length > 0)}
                >
                  {updateStatus.isPending ? (
                    <Loader2 className="w-5 h-5 animate-spin mr-2" />
                  ) : statusConfig.next === 'Concluído' ? (
                    <CheckCircle2 className="w-5 h-5 mr-2" />
                  ) : (
                    <ArrowRight className="w-5 h-5 mr-2" />
                  )}
                  {statusConfig.nextLabel}
                </Button>
              )}
            </div>
            {statusConfig.next === 'Concluído' && checklistMissing.length > 0 && (
              <p className="px-6 py-3 text-sm text-amber-700 dark:text-amber-300 bg-amber-500/10">
                Para finalizar, conclua os {checklistMissing.length} itens/evidências pendentes no checklist abaixo.
              </p>
            )}
            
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

          {/* Contract + Financial Section */}
          {(service.contratoUrl || service.valorFechado != null) && (
            <Card className="border-border/60 shadow-sm">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <FileText className="w-5 h-5 text-primary" />
                  Contrato e Pagamento
                </CardTitle>
                <CardDescription>
                  Valor acordado e contrato de prestação de serviço.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {service.valorFechado != null && (
                  <div className="flex items-center justify-between bg-muted/30 rounded-xl px-4 py-3">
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
                    <a href={service.contratoUrl} target="_blank" rel="noreferrer"
                      className="inline-flex items-center gap-2 text-primary hover:underline text-sm">
                      <FileText className="w-4 h-4" /> Ver contrato
                    </a>
                    {service.contratoStatus === 'aceito' ? (
                      <div className="flex items-center gap-2 text-energy-green text-sm bg-energy-green/10 rounded-xl px-4 py-3">
                        <CheckCircle2 className="w-4 h-4" />
                        Contrato aceito
                        {service.contratoAceitoEm ? ` em ${format(parseISO(service.contratoAceitoEm), "dd/MM/yyyy", { locale: ptBR })}` : ''}
                      </div>
                    ) : (
                      <Button
                        className="w-full"
                        disabled={acceptContract.isPending}
                        onClick={() => acceptContract.mutate(service.id, {
                          onSuccess: () => toast({ title: 'Contrato aceito', description: 'Obrigado! O aceite foi registrado.' }),
                          onError: (e: Error) => toast({ title: 'Erro', description: e.message, variant: 'destructive' }),
                        })}
                      >
                        {acceptContract.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <CheckCircle2 className="w-4 h-4 mr-2" />}
                        Aceitar contrato
                      </Button>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Team escalation */}
          <ServiceTeamCard service={service} />

          <ServiceChecklist service={service} />

          {/* Notes Section */}
          <Card className="border-border/60 shadow-sm">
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
          </Card>
        </div>

        {/* Sidebar Column */}
        <div className="space-y-6">
          <Card className="border-border/60 shadow-sm flex flex-col h-full">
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

              {service.status !== 'Concluído' && (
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
          </Card>
        </div>
        
      </div>
    </InstallerLayout>
  );
}
