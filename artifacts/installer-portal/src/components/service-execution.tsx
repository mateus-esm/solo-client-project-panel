import { useRef, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { AlertTriangle, Camera, CheckCircle2, ClipboardList, Loader2, Moon, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import {
  useEndExecution,
  useStartExecution,
  useUploadRdoPhoto,
  type NotifyResult,
  type RdoInput,
  type Service,
  type WorkSession,
} from '@/hooks/use-installer-services';

const fmt = (iso: string, pattern = "dd/MM/yyyy HH:mm") => {
  try {
    return format(parseISO(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`), pattern, { locale: ptBR });
  } catch {
    return iso;
  }
};

function NotifyLine({ label, result }: { label: string; result: NotifyResult | null }) {
  if (!result) return null;
  return result.status === 'enviado' ? (
    <p className="flex items-center gap-1.5 text-xs text-energy-green">
      <CheckCircle2 className="h-3.5 w-3.5" /> {label}: enviado ao grupo da equipe
    </p>
  ) : (
    <p className="flex items-start gap-1.5 text-xs text-destructive" data-testid="notify-failed">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>{label}: o aviso ao grupo não foi enviado ({result.error}). Avise a equipe da Solo manualmente.</span>
    </p>
  );
}

const num = (v: string) => (v.trim() === '' ? null : Number(v));

function RdoForm({ service, session, checklistMissing }: { service: Service; session: WorkSession; checklistMissing: number }) {
  const end = useEndExecution();
  const upload = useUploadRdoPhoto();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [f, setF] = useState({
    modulesInstalled: '', stringsDone: '', hoursWorked: '', headcount: String(session.teamOnSite.length || ''),
    progressPercent: '', weather: '', safety: '', occurrences: '', difficulties: '', nextSteps: '',
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setF((p) => ({ ...p, [k]: e.target.value }));

  const valid =
    Number(f.hoursWorked) > 0 && Number(f.headcount) >= 1 && f.progressPercent !== '' &&
    f.weather.trim() !== '' && f.safety.trim() !== '' && session.photos.length > 0;

  const submit = (kind: 'dia' | 'final') => {
    const rdo: RdoInput = {
      modulesInstalled: num(f.modulesInstalled),
      stringsDone: num(f.stringsDone),
      hoursWorked: Number(f.hoursWorked),
      headcount: Number(f.headcount),
      progressPercent: Number(f.progressPercent),
      occurrences: f.occurrences,
      difficulties: f.difficulties,
      weather: f.weather,
      safety: f.safety,
      nextSteps: f.nextSteps,
    };
    end.mutate(
      { id: service.id, kind, rdo },
      {
        onSuccess: (data) =>
          toast({
            title: kind === 'final' ? 'Serviço finalizado' : 'Dia encerrado',
            description:
              data.endNotify.status === 'enviado'
                ? 'O RDO foi enviado ao grupo da equipe.'
                : `O aviso ao grupo falhou: ${data.endNotify.error}`,
            variant: data.endNotify.status === 'enviado' ? 'default' : 'destructive',
          }),
        onError: (err: Error) => toast({ title: 'Não foi possível enviar o RDO', description: err.message, variant: 'destructive' }),
      },
    );
  };

  return (
    <div className="space-y-5 rounded-xl border border-border/70 bg-muted/15 p-4" data-testid="form-rdo">
      <div>
        <h4 className="font-semibold">RDO — Relatório Diário de Obra</h4>
        <p className="text-sm text-muted-foreground">Preencha ao final do dia. Fotos e pontos de segurança e clima são obrigatórios.</p>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="space-y-1"><Label>Módulos instalados</Label><Input data-testid="input-rdo-modules" type="number" min={0} inputMode="numeric" value={f.modulesInstalled} onChange={set('modulesInstalled')} /></div>
        <div className="space-y-1"><Label>Strings concluídas</Label><Input data-testid="input-rdo-strings" type="number" min={0} inputMode="numeric" value={f.stringsDone} onChange={set('stringsDone')} /></div>
        <div className="space-y-1"><Label>Horas trabalhadas *</Label><Input data-testid="input-rdo-hours" type="number" min={0} max={24} step="0.5" inputMode="decimal" value={f.hoursWorked} onChange={set('hoursWorked')} /></div>
        <div className="space-y-1"><Label>Pessoas no serviço *</Label><Input data-testid="input-rdo-headcount" type="number" min={1} inputMode="numeric" value={f.headcount} onChange={set('headcount')} /></div>
        <div className="space-y-1"><Label>Avanço do serviço (%) *</Label><Input data-testid="input-rdo-progress" type="number" min={0} max={100} inputMode="numeric" value={f.progressPercent} onChange={set('progressPercent')} /></div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1"><Label>Clima *</Label><Input data-testid="input-rdo-weather" placeholder="Ex.: sol, chuva à tarde" value={f.weather} onChange={set('weather')} /></div>
        <div className="space-y-1"><Label>Segurança *</Label><Input data-testid="input-rdo-safety" placeholder="Ex.: EPI em uso, sem incidentes" value={f.safety} onChange={set('safety')} /></div>
      </div>
      <div className="space-y-1"><Label>Ocorrências</Label><Textarea value={f.occurrences} onChange={set('occurrences')} rows={2} /></div>
      <div className="space-y-1"><Label>Dificuldades</Label><Textarea value={f.difficulties} onChange={set('difficulties')} rows={2} /></div>
      <div className="space-y-1"><Label>Próximos passos</Label><Textarea value={f.nextSteps} onChange={set('nextSteps')} rows={2} /></div>

      <div className="space-y-2">
        <Label>Fotos do dia * ({session.photos.length})</Label>
        <div className="flex flex-wrap gap-2">
          {session.photos.map((p) => (
            <a key={p.id} href={p.url} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline">{p.name || `Foto ${p.id}`}</a>
          ))}
        </div>
        <input
          ref={fileRef} type="file" accept="image/*" multiple className="hidden" data-testid="input-rdo-photo"
          onChange={async (e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            for (const file of files) {
              try { await upload.mutateAsync({ id: service.id, file }); }
              catch (err) { toast({ title: 'Erro ao enviar foto', description: (err as Error).message, variant: 'destructive' }); }
            }
          }}
        />
        <Button type="button" variant="outline" size="sm" disabled={upload.isPending} onClick={() => fileRef.current?.click()}>
          {upload.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Camera className="mr-2 h-4 w-4" />}
          Adicionar fotos
        </Button>
      </div>

      {checklistMissing > 0 && (
        <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">
          Para finalizar o serviço, conclua os {checklistMissing} itens/evidências pendentes no checklist abaixo. Você ainda pode encerrar o dia.
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button data-testid="button-end-day" variant="outline" className="flex-1" disabled={!valid || end.isPending} onClick={() => submit('dia')}>
          {end.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Moon className="mr-2 h-4 w-4" />}
          Encerrar o dia
        </Button>
        <Button data-testid="button-finish-service" className="flex-1 bg-green-600 text-white hover:bg-green-700" disabled={!valid || end.isPending || checklistMissing > 0} onClick={() => submit('final')}>
          <CheckCircle2 className="mr-2 h-4 w-4" />
          Finalizar serviço
        </Button>
      </div>
    </div>
  );
}

export function ServiceExecutionCard({ service, checklistMissing }: { service: Service; checklistMissing: number }) {
  const start = useStartExecution();
  const { toast } = useToast();
  const sessions = service.execution ?? [];
  const open = sessions.find((s) => !s.endedAt) ?? null;
  const finished = service.status === 'Concluído';
  const releaseBlock =
    service.execucaoServicoId == null && service.materiais && !service.materiais.liberado
      ? service.materiais.motivo
      : null;

  const handleStart = () =>
    start.mutate(service.id, {
      onSuccess: (data) =>
        toast({
          title: 'Serviço iniciado',
          description: data.startNotify.status === 'enviado' ? 'O grupo da equipe foi avisado.' : `O aviso ao grupo falhou: ${data.startNotify.error}`,
          variant: data.startNotify.status === 'enviado' ? 'default' : 'destructive',
        }),
      onError: (err: Error) => toast({ title: 'Não foi possível iniciar', description: err.message, variant: 'destructive' }),
    });

  return (
    <Card className="border-primary/20 shadow-sm" data-testid="card-execution">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg"><ClipboardList className="h-5 w-5 text-primary" /> Execução e RDO</CardTitle>
        <CardDescription>
          Inicie o serviço para avisar o grupo da equipe. Ao fim de cada dia, envie o RDO. Serviços de vários dias podem ser retomados.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!finished && !open && releaseBlock && (
          <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm" data-testid="text-release-blocked">
            Serviço ainda não liberado: {releaseBlock}
          </p>
        )}
        {!finished && !open && (
          <Button size="lg" data-testid="button-start-service" disabled={start.isPending || Boolean(releaseBlock)} onClick={handleStart}>
            {start.isPending ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <Play className="mr-2 h-5 w-5" />}
            {sessions.length ? 'Retomar serviço (novo dia)' : 'Iniciar serviço'}
          </Button>
        )}
        {open && (
          <>
            <div className="rounded-lg bg-primary/10 px-4 py-3 text-sm">
              <p className="font-medium">Em andamento desde {fmt(open.startedAt, 'HH:mm')} ({fmt(open.startedAt, 'dd/MM')})</p>
              <NotifyLine label="Início" result={open.startNotify} />
              <NotifyLine label="Lembrete das 17:30" result={open.reminderNotify} />
            </div>
            <RdoForm key={open.id} service={service} session={open} checklistMissing={checklistMissing} />
          </>
        )}
        {finished && <p className="text-sm text-energy-green">Serviço concluído.</p>}

        {sessions.some((s) => s.endedAt) && (
          <div className="space-y-3" data-testid="list-execution-history">
            <h4 className="text-sm font-semibold">Histórico de dias</h4>
            {sessions.filter((s) => s.endedAt).map((s) => (
              <div key={s.id} className="rounded-lg border border-border/60 p-3 text-sm space-y-1">
                <p className="font-medium">
                  {fmt(s.startedAt, 'dd/MM/yyyy')} • {fmt(s.startedAt, 'HH:mm')} – {fmt(s.endedAt!, 'HH:mm')}
                  {s.endKind === 'final' ? ' • serviço concluído' : ' • dia encerrado'}
                </p>
                {s.report && (
                  <p className="text-muted-foreground">
                    {s.report.modulesInstalled != null && `${s.report.modulesInstalled} módulos • `}
                    {s.report.stringsDone != null && `${s.report.stringsDone} strings • `}
                    {s.report.hoursWorked}h • {s.report.headcount} pessoas • {s.report.progressPercent}%
                    {s.report.occurrences ? ` • Ocorrências: ${s.report.occurrences}` : ''}
                    {s.report.difficulties ? ` • Dificuldades: ${s.report.difficulties}` : ''}
                    {s.report.nextSteps ? ` • Próximos: ${s.report.nextSteps}` : ''}
                  </p>
                )}
                {s.photos.length > 0 && <p className="text-xs text-muted-foreground">{s.photos.length} foto(s) anexadas</p>}
                <NotifyLine label="Encerramento" result={s.endNotify} />
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
