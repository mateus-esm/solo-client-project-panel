import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, RefreshCw, KeyRound, Check, X, UserX } from "lucide-react";
import { InternalLayout } from "@/components/internal-layout";
import { SendToSoloAppButton } from "@/components/send-to-soloapp";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { api, type MatchStatus, type MigracaoData, type MigracaoPlant, type ProviderPlantMatch } from "@/lib/internal-api";

const STATUS_LABEL: Record<MatchStatus, string> = { sugerido: "Sugerido", confirmado: "Confirmado", sem_cliente: "Sem cliente", ignorado: "Ignorado" };

export default function MigracaoPage() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery<MigracaoData>({ queryKey: ["migracao"], queryFn: () => api.get<MigracaoData>("/internal/migracao") });

  const inventario = useMutation({
    mutationFn: () => api.post<{ total: number; errors: { provider: string; message: string }[] }>("/internal/migracao/inventario", { force: true }),
    onSuccess: (r) => {
      toast({
        title: `${r.total} usinas lidas das contas de monitoramento`,
        description: r.errors.length ? `Falharam: ${r.errors.map((e) => e.provider).join(", ")}` : undefined,
        variant: r.errors.length ? "destructive" : undefined,
      });
      qc.invalidateQueries({ queryKey: ["migracao"] });
    },
    onError: (e: Error) => toast({ title: "Inventário falhou", description: e.message, variant: "destructive" }),
  });

  const pendentesDecisao = (data?.matches ?? []).filter((m) => m.status === "sugerido").length;
  const prontasList = (data?.plants ?? []).filter((p) => p.inverters > 0 && !p.bloqueantes.length && !p.plant.soloappPlantId);
  const prontas = prontasList.length;
  const [progresso, setProgresso] = useState<string | null>(null);

  // Lote: uma usina por vez, ~2,5 s entre envios (limite do Solo App: 30/min). Falha numa não para o resto.
  const lote = useMutation({
    mutationFn: async () => {
      const falhas: string[] = [];
      for (const [i, p] of prontasList.entries()) {
        setProgresso(`${i + 1}/${prontasList.length} · ${p.client.name}`);
        try {
          await api.post("/internal/migracao/enviar", { plantId: p.plant.id });
        } catch (e) {
          falhas.push(`${p.client.name}: ${e instanceof Error ? e.message : "erro"}`);
        }
        if (i < prontasList.length - 1) await new Promise((r) => setTimeout(r, 2500));
      }
      return { total: prontasList.length, falhas };
    },
    onSuccess: ({ total, falhas }) => {
      toast({
        title: `${total - falhas.length} de ${total} enviadas`,
        description: falhas.length ? falhas.slice(0, 5).join(" · ") : undefined,
        variant: falhas.length ? "destructive" : undefined,
      });
    },
    onSettled: () => {
      setProgresso(null);
      qc.invalidateQueries({ queryKey: ["migracao"] });
    },
  });

  return (
    <InternalLayout>
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-display text-foreground flex items-center gap-2">
            <ArrowRightLeft className="w-5 h-5 text-primary" /> Migração para o Solo App
          </h1>
          <p className="text-sm text-muted-foreground">
            {data?.matches.length ?? 0} usinas nas contas · {pendentesDecisao} para decidir · {prontas} prontas para enviar
          </p>
        </div>
        <div className="flex gap-2">
        <Button variant="outline" onClick={() => lote.mutate()} disabled={!prontas || lote.isPending}>
          {lote.isPending ? `Enviando ${progresso ?? ""}` : `Enviar prontas (${prontas})`}
        </Button>
        <Button onClick={() => inventario.mutate()} disabled={inventario.isPending}>
          <RefreshCw className={`w-4 h-4 mr-2 ${inventario.isPending ? "animate-spin" : ""}`} />
          {inventario.isPending ? "Lendo contas…" : "Atualizar inventário"}
        </Button>
        </div>
      </div>

      {isLoading ? (
        <p className="text-muted-foreground">Carregando…</p>
      ) : (
        <Tabs defaultValue="inversores">
          <TabsList>
            <TabsTrigger value="inversores">1. Inversores ↔ usinas</TabsTrigger>
            <TabsTrigger value="envio">2. Completar e enviar</TabsTrigger>
          </TabsList>
          <TabsContent value="inversores">
            <MatchesTable matches={data?.matches ?? []} plants={data?.plants ?? []} />
          </TabsContent>
          <TabsContent value="envio">
            <EnvioTable plants={data?.plants ?? []} />
          </TabsContent>
        </Tabs>
      )}
    </InternalLayout>
  );
}

function MatchesTable({ matches, plants }: { matches: ProviderPlantMatch[]; plants: MigracaoPlant[] }) {
  const [filtro, setFiltro] = useState<MatchStatus | "todos">("sugerido");
  const [q, setQ] = useState("");
  const byId = useMemo(() => new Map(plants.map((p) => [p.plant.id, p])), [plants]);
  const rows = matches.filter((m) => (filtro === "todos" || m.status === filtro) && (!q || (m.providerName ?? "").toLowerCase().includes(q.toLowerCase())));

  return (
    <div className="space-y-3 mt-4">
      <div className="flex flex-wrap gap-2 items-center">
        {(["sugerido", "confirmado", "sem_cliente", "ignorado", "todos"] as const).map((s) => (
          <Button key={s} size="sm" variant={filtro === s ? "default" : "outline"} onClick={() => setFiltro(s)}>
            {s === "todos" ? "Todos" : STATUS_LABEL[s]} ({s === "todos" ? matches.length : matches.filter((m) => m.status === s).length})
          </Button>
        ))}
        <Input className="max-w-xs ml-auto" placeholder="Buscar nome no provedor…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="rounded-xl border border-white/10 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-white/5 text-left text-xs text-muted-foreground">
              <th className="px-4 py-3">Provedor</th>
              <th className="px-4 py-3">Nome no provedor</th>
              <th className="px-4 py-3 text-right">kWp</th>
              <th className="px-4 py-3">Usina no Pro</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => <MatchRow key={m.id} match={m} plants={plants} byId={byId} />)}
            {!rows.length && (
              <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">Nada aqui. Use “Atualizar inventário” para ler as contas.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function MatchRow({ match: m, plants, byId }: { match: ProviderPlantMatch; plants: MigracaoPlant[]; byId: Map<number, MigracaoPlant> }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [choice, setChoice] = useState<number | "">(m.plantId ?? m.suggestedPlantId ?? "");
  const decide = useMutation({
    mutationFn: (body: { status: MatchStatus; plantId?: number }) => api.patch(`/internal/migracao/${m.id}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["migracao"] }),
    onError: (e: Error) => toast({ title: "Não salvo", description: e.message, variant: "destructive" }),
  });
  const suggested = m.suggestedPlantId ? byId.get(m.suggestedPlantId) : undefined;

  return (
    <tr className="border-b border-white/5 last:border-0 align-top">
      <td className="px-4 py-3 text-muted-foreground">{m.provider}</td>
      <td className="px-4 py-3 text-foreground">
        {m.providerName ?? m.providerPlantId}
        {m.soloappLinkedClientId && <Badge variant="secondary" className="ml-2">já no Solo App</Badge>}
      </td>
      <td className="px-4 py-3 text-right">{m.kwp?.toFixed(1) ?? "—"}</td>
      <td className="px-4 py-3 min-w-72">
        <select
          className="w-full rounded-md bg-background border border-white/10 px-2 py-1.5 text-sm"
          value={choice}
          onChange={(e) => setChoice(e.target.value ? Number(e.target.value) : "")}
          disabled={m.status !== "sugerido"}
        >
          <option value="">— escolher usina —</option>
          {plants.map((p) => (
            <option key={p.plant.id} value={p.plant.id}>
              {p.client.name} · {p.plant.name ?? "sem nome"}{p.plant.potenciaInstaladaKwp ? ` · ${p.plant.potenciaInstaladaKwp} kWp` : ""}
            </option>
          ))}
        </select>
        {m.status === "sugerido" && suggested && (
          <p className="text-xs text-muted-foreground mt-1">Sugestão {m.suggestionScore}% — {m.suggestionReason}</p>
        )}
      </td>
      <td className="px-4 py-3"><Badge variant={m.status === "confirmado" ? "default" : "outline"}>{STATUS_LABEL[m.status]}</Badge></td>
      <td className="px-4 py-3 whitespace-nowrap text-right space-x-1">
        {m.status === "sugerido" ? (
          <>
            <Button size="sm" disabled={!choice || decide.isPending} onClick={() => decide.mutate({ status: "confirmado", plantId: Number(choice) })}>
              <Check className="w-3.5 h-3.5 mr-1" /> Confirmar
            </Button>
            <Button size="sm" variant="ghost" title="Usina sem cliente no Pro ainda" onClick={() => decide.mutate({ status: "sem_cliente" })}>
              <UserX className="w-3.5 h-3.5" />
            </Button>
            <Button size="sm" variant="ghost" title="Ignorar (teste, duplicada, desativada)" onClick={() => decide.mutate({ status: "ignorado" })}>
              <X className="w-3.5 h-3.5" />
            </Button>
          </>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => decide.mutate({ status: "sugerido" })}>Desfazer</Button>
        )}
      </td>
    </tr>
  );
}

function EnvioTable({ plants }: { plants: MigracaoPlant[] }) {
  const [soComInversor, setSoComInversor] = useState(true);
  const [enelFor, setEnelFor] = useState<MigracaoPlant | null>(null);
  const rows = plants.filter((p) => !soComInversor || p.inverters > 0);

  return (
    <div className="space-y-3 mt-4">
      <label className="flex items-center gap-2 text-sm text-muted-foreground">
        <input type="checkbox" checked={soComInversor} onChange={(e) => setSoComInversor(e.target.checked)} />
        Só usinas com inversor confirmado
      </label>
      <div className="rounded-xl border border-white/10 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-white/5 text-left text-xs text-muted-foreground">
              <th className="px-4 py-3">Cliente / usina</th>
              <th className="px-4 py-3 text-right">Inversores</th>
              <th className="px-4 py-3">Falta</th>
              <th className="px-4 py-3">Solo App</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.plant.id} className="border-b border-white/5 last:border-0 align-top">
                <td className="px-4 py-3">
                  <Link href={`/interno/clientes/${p.client.id}`} className="text-foreground hover:text-primary">{p.client.name}</Link>
                  <p className="text-xs text-muted-foreground">{p.plant.name ?? "—"}</p>
                </td>
                <td className="px-4 py-3 text-right">{p.inverters}</td>
                <td className="px-4 py-3 space-x-1 space-y-1">
                  {p.bloqueantes.map((b) => <Badge key={b} variant="destructive">{b}</Badge>)}
                  {p.pendentes.map((b) => <Badge key={b} variant="outline">{b}</Badge>)}
                  {!p.bloqueantes.length && !p.pendentes.length && <span className="text-xs text-muted-foreground">nada</span>}
                </td>
                <td className="px-4 py-3 text-xs">
                  {p.plant.soloappSyncedAt ? (
                    <span className="text-foreground">enviado {new Date(p.plant.soloappSyncedAt).toLocaleDateString("pt-BR")}</span>
                  ) : (
                    <span className="text-muted-foreground">não enviado</span>
                  )}
                  {p.plant.soloappSyncError && <p className="text-destructive mt-1">{p.plant.soloappSyncError}</p>}
                </td>
                <td className="px-4 py-3 whitespace-nowrap text-right space-x-1">
                  <Button size="sm" variant="ghost" onClick={() => setEnelFor(p)}>
                    <KeyRound className="w-3.5 h-3.5 mr-1" /> Enel
                  </Button>
                  <SendToSoloAppButton
                    plantId={p.plant.id}
                    disabled={p.bloqueantes.length > 0}
                    title={p.bloqueantes.length ? `Falta: ${p.bloqueantes.join(", ")}` : undefined}
                  />
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr><td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">Confirme inversores na aba 1 primeiro.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {enelFor && <EnelDialog item={enelFor} onClose={() => setEnelFor(null)} />}
    </div>
  );
}

function EnelDialog({ item, onClose }: { item: MigracaoPlant; onClose: () => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [login, setLogin] = useState(item.plant.enelLogin ?? item.client.email ?? "");
  const [senha, setSenha] = useState("");
  const [instalacao, setInstalacao] = useState(item.plant.enelInstallationNumber ?? "");
  const save = useMutation({
    mutationFn: () =>
      api.patch(`/internal/plants/${item.plant.id}/enel`, {
        enelLogin: login,
        enelInstallationNumber: instalacao,
        ...(senha ? { enelPassword: senha } : {}),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["migracao"] });
      toast({ title: "Credenciais Enel salvas" });
      onClose();
    },
    onError: (e: Error) => toast({ title: "Não salvo", description: e.message, variant: "destructive" }),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Enel — {item.client.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <label className="block text-sm">Login (e-mail ou CPF do portal Enel)
            <Input value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="off" />
          </label>
          <label className="block text-sm">Senha {item.plant.enelPasswordSet && <span className="text-xs text-muted-foreground">(já guardada — deixe vazio para manter)</span>}
            <Input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="new-password" />
          </label>
          <label className="block text-sm">Nº da instalação (UC)
            <Input value={instalacao} onChange={(e) => setInstalacao(e.target.value)} />
          </label>
          <p className="text-xs text-muted-foreground">A senha fica cifrada aqui só até o envio conectar a Enel no Solo App; depois é apagada do Pro.</p>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending}>Salvar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
