import { useRef, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { CheckCircle2, Loader2, Paperclip, Plus, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import {
  useCloseReturn,
  useInstallerReturns,
  useOpenReturn,
  useUploadReturnPhoto,
  type ServiceReturn,
} from '@/hooks/use-installer-services';

const fmt = (iso: string) => {
  try {
    return format(parseISO(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`), "dd/MM/yyyy HH:mm", { locale: ptBR });
  } catch {
    return iso;
  }
};

const STATUS_LABEL: Record<ServiceReturn['status'], string> = {
  aberto: 'Aberto',
  agendado: 'Agendado',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
};

function ReturnItem({ item, showService }: { item: ServiceReturn; showService: boolean }) {
  const close = useCloseReturn();
  const upload = useUploadReturnPhoto();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [closing, setClosing] = useState(false);
  const [note, setNote] = useState('');
  const open = item.status === 'aberto' || item.status === 'agendado';
  const onError = (e: Error) => toast({ title: 'Erro', description: e.message, variant: 'destructive' });

  return (
    <div className="space-y-2 rounded-xl border border-border/60 bg-muted/20 p-4" data-testid={`return-${item.id}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-semibold">{item.reason}</p>
          <p className="text-xs text-muted-foreground">
            {showService ? `${item.serviceName ?? `Serviço #${item.serviceId}`} · ` : ''}
            Aberto por {item.openedBy} em {fmt(item.createdAt)}
          </p>
          {showService && item.endereco && <p className="text-xs text-muted-foreground">{item.endereco}</p>}
          {item.scheduledAt && <p className="text-xs font-medium text-primary">Agendado para {fmt(item.scheduledAt)}</p>}
        </div>
        <Badge variant="outline" className="shrink-0">{STATUS_LABEL[item.status]}</Badge>
      </div>
      {item.description && <p className="whitespace-pre-wrap text-sm">{item.description}</p>}
      {item.photos.length > 0 && (
        <div className="flex flex-wrap gap-3">
          {item.photos.map((p) => (
            <a key={p.id} href={p.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
              <Paperclip className="h-3 w-3" /> {p.name ?? 'Foto'}
            </a>
          ))}
        </div>
      )}
      {item.resolutionNote && <p className="rounded-lg bg-background p-2 text-xs"><span className="font-medium">Resolução:</span> {item.resolutionNote}</p>}
      {open && (
        closing ? (
          <div className="space-y-2">
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="Descreva como o retorno foi resolvido" />
            <div className="flex gap-2">
              <Button
                size="sm"
                disabled={note.trim().length < 3 || close.isPending}
                onClick={() => close.mutate({ id: item.id, resolutionNote: note }, {
                  onSuccess: () => { toast({ title: 'Retorno concluído' }); setClosing(false); setNote(''); },
                  onError,
                })}
              >
                {close.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1 h-4 w-4" />} Confirmar
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setClosing(false)}>Voltar</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <input ref={fileRef} type="file" accept="image/*" className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) upload.mutate({ id: item.id, file }, { onError });
                e.target.value = '';
              }} />
            <Button size="sm" variant="outline" disabled={upload.isPending} onClick={() => fileRef.current?.click()}>
              <Paperclip className="mr-1 h-4 w-4" /> Anexar foto
            </Button>
            <Button size="sm" onClick={() => setClosing(true)}><CheckCircle2 className="mr-1 h-4 w-4" /> Concluir retorno</Button>
          </div>
        )
      )}
    </div>
  );
}

function OpenReturnForm({ serviceId, onDone }: { serviceId: number; onDone: () => void }) {
  const open = useOpenReturn();
  const { toast } = useToast();
  const [reason, setReason] = useState('');
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  return (
    <div className="space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-4">
      <div className="space-y-1.5">
        <Label htmlFor={`return-reason-${serviceId}`}>Motivo do retorno</Label>
        <Input id={`return-reason-${serviceId}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="Ex.: Equipamento com defeito" />
      </div>
      <div className="space-y-1.5">
        <Label>Descrição</Label>
        <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />
      </div>
      <div className="space-y-1.5">
        <Label>Fotos</Label>
        <Input type="file" accept="image/*" multiple onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
      </div>
      <div className="flex gap-2">
        <Button
          disabled={reason.trim().length < 3 || open.isPending}
          onClick={() => open.mutate({ serviceId, reason, description, files }, {
            onSuccess: ({ failed }) => {
              toast(failed.length
                ? { title: 'Retorno aberto', description: `Não foi possível enviar: ${failed.join(', ')}. Anexe novamente.`, variant: 'destructive' }
                : { title: 'Retorno aberto', description: 'A Solo Energia foi informada.' });
              onDone();
            },
            onError: (e: Error) => toast({ title: 'Erro', description: e.message, variant: 'destructive' }),
          })}
        >
          {open.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Abrir retorno
        </Button>
        <Button variant="ghost" onClick={onDone}>Cancelar</Button>
      </div>
    </div>
  );
}

/** Retornos atribuídos à equipe. Com `serviceId`, mostra os deste serviço e permite abrir novos. */
export function ReturnsCard({ serviceId, canOpen = false }: { serviceId?: number; canOpen?: boolean }) {
  const { data, isLoading } = useInstallerReturns(serviceId);
  const [opening, setOpening] = useState(false);
  const items = (data ?? []);
  if (serviceId === undefined && !isLoading && items.length === 0) return null;
  if (serviceId !== undefined && !canOpen && !isLoading && items.length === 0) return null;
  return (
    <Card className="border-border/60 shadow-sm" data-testid="card-returns">
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2 text-lg">
            <RotateCcw className="h-5 w-5 text-primary" /> {serviceId === undefined ? 'Retornos atribuídos' : 'Retornos'}
          </CardTitle>
          {canOpen && serviceId !== undefined && !opening && (
            <Button size="sm" variant="outline" onClick={() => setOpening(true)}><Plus className="mr-1 h-4 w-4" /> Abrir retorno</Button>
          )}
        </div>
        <CardDescription>Novas idas ao local por pendências, defeitos ou ajustes.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {opening && serviceId !== undefined && <OpenReturnForm serviceId={serviceId} onDone={() => setOpening(false)} />}
        {isLoading ? <Loader2 className="h-5 w-5 animate-spin text-primary" /> : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum retorno neste serviço.</p>
        ) : items.map((r) => <ReturnItem key={r.id} item={r} showService={serviceId === undefined} />)}
      </CardContent>
    </Card>
  );
}
