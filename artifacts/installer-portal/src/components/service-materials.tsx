import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Circle, Loader2, PackageSearch, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useSaveMaterials, type Service } from '@/hooks/use-installer-services';

interface Row {
  descricao: string;
  quantidade: string;
  unidade: string;
}

/**
 * Levantamento de materiais (visita técnica) e andamento até a liberação do
 * serviço de execução. A equipe vê só etapas e itens — nunca compras ou valores.
 */
export function ServiceMaterialsCard({ service }: { service: Service }) {
  const chain = service.materiais;
  const isVisit = service.execucaoServicoId != null;
  const save = useSaveMaterials();
  const { toast } = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const initRef = useRef<string>('');

  const itemsKey = JSON.stringify(chain?.items ?? []);
  useEffect(() => {
    const key = `${service.id}:${itemsKey}`;
    if (initRef.current === key) return;
    initRef.current = key;
    setRows((chain?.items ?? []).map((i) => ({ descricao: i.descricao, quantidade: String(i.quantidade), unidade: i.unidade })));
  }, [service.id, itemsKey, chain]);

  if (!chain && !isVisit) return null;
  const editable = isVisit && service.status !== 'Concluído' && !chain?.listaTravada;
  const valid = rows.every((r) => r.descricao.trim() && Number(r.quantidade) > 0);

  const update = (idx: number, patch: Partial<Row>) =>
    setRows((cur) => cur.map((r, i) => (i === idx ? { ...r, ...patch } : r)));

  const handleSave = () =>
    save.mutate(
      {
        id: service.id,
        items: rows.map((r) => ({ descricao: r.descricao.trim(), quantidade: Number(r.quantidade), unidade: r.unidade.trim() || 'un' })),
      },
      {
        onSuccess: () => toast({ title: 'Lista de materiais salva' }),
        onError: (err: Error) => toast({ title: 'Erro ao salvar', description: err.message, variant: 'destructive' }),
      },
    );

  return (
    <Card className="border-border/60 shadow-sm" data-testid="card-materials">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <PackageSearch className="h-5 w-5 text-primary" /> {isVisit ? 'Levantamento de materiais' : 'Materiais da execução'}
        </CardTitle>
        <CardDescription>
          {isVisit
            ? 'Liste os materiais e quantidades vistos na visita. A Solo Energia cota e compra com base nesta lista.'
            : 'Acompanhe a chegada dos materiais. O serviço é liberado quando tudo estiver no local.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {chain && (
          <ol className="space-y-1.5" data-testid="list-material-steps">
            {chain.steps.map((s) => (
              <li key={s.key} className={cn('flex items-center gap-2 text-sm', s.done ? 'text-energy-green' : 'text-muted-foreground')}>
                {s.done ? <CheckCircle2 className="h-4 w-4" /> : <Circle className="h-4 w-4" />} {s.label}
              </li>
            ))}
          </ol>
        )}
        {chain && !chain.liberado && chain.motivo && !isVisit && (
          <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm" data-testid="text-chain-blocked">{chain.motivo}</p>
        )}

        {isVisit && chain?.listaTravada && (
          <p className="text-xs text-muted-foreground">A lista já foi enviada para cotação e não pode mais ser alterada.</p>
        )}
        {editable ? (
          <div className="space-y-2">
            {rows.map((r, idx) => (
              <div key={idx} className="flex gap-2">
                <Input className="flex-1" placeholder="Material" value={r.descricao} onChange={(e) => update(idx, { descricao: e.target.value })} />
                <Input className="w-20" type="number" min="0" step="any" placeholder="Qtd" value={r.quantidade} onChange={(e) => update(idx, { quantidade: e.target.value })} />
                <Input className="w-16" placeholder="un" value={r.unidade} onChange={(e) => update(idx, { unidade: e.target.value })} />
                <Button type="button" variant="ghost" size="icon" aria-label="Remover material" onClick={() => setRows((cur) => cur.filter((_, i) => i !== idx))}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setRows((cur) => [...cur, { descricao: '', quantidade: '1', unidade: 'un' }])}>
                <Plus className="mr-1 h-4 w-4" /> Adicionar material
              </Button>
              <Button type="button" size="sm" disabled={!valid || save.isPending} onClick={handleSave} data-testid="button-save-materials">
                {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Salvar lista
              </Button>
            </div>
          </div>
        ) : chain && chain.items.length > 0 ? (
          <ul className="space-y-1 text-sm">
            {chain.items.map((i) => (
              <li key={i.id}>{i.quantidade} {i.unidade} — {i.descricao}</li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhum material registrado.</p>
        )}
      </CardContent>
    </Card>
  );
}
