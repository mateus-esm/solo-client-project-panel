import { useState, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Users, Plus, Trash2, Upload, IdCard, Building2, UserPlus, FileCheck2, Pencil, KeyRound } from "lucide-react";
import { InternalLayout } from "@/components/internal-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useToast } from "@/hooks/use-toast";
import { ReturnsPanel } from "@/components/service-returns";
import { QualificationsSection, ScorecardBlock, GuidanceNote, PERIODS, useScorecards } from "@/components/team-qualifications";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, type TeamScorecard, type InstallerAccount, type TeamMember, type Technician } from "@/lib/internal-api";
import { ProfileDefaultFields, emptyProfileDefaults, profileDefaultsForm } from "@/components/profile-default-fields";

const QK = ["internal-installers"];

function NewTeamDialog() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    name: "",
    email: "",
    teamName: "",
    password: "",
    razaoSocial: "",
    cnpj: "",
    responsavelNome: "",
    responsavelTelefone: "",
    ...emptyProfileDefaults,
  });

  const create = useMutation({
    mutationFn: () => api.post<InstallerAccount>("/internal/installers", form),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK });
      setOpen(false);
      setForm({ name: "", email: "", teamName: "", password: "", razaoSocial: "", cnpj: "", responsavelNome: "", responsavelTelefone: "", ...emptyProfileDefaults });
      toast({ title: "Equipe cadastrada" });
    },
    onError: (e: Error) => toast({ title: "Erro", description: e.message, variant: "destructive" }),
  });

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button><Plus className="w-4 h-4 mr-2" /> Nova equipe</Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Cadastrar equipe (empresa)</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Nome de exibição *</Label><Input value={form.name} onChange={set("name")} /></div>
            <div><Label>Nome da equipe *</Label><Input value={form.teamName} onChange={set("teamName")} placeholder="ex: Equipe SP" /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>E-mail de acesso *</Label><Input type="email" value={form.email} onChange={set("email")} /></div>
            <div><Label>Senha *</Label><Input type="password" value={form.password} onChange={set("password")} placeholder="mín. 8 caracteres" /></div>
          </div>
          <div className="border-t border-white/5 pt-3 grid grid-cols-2 gap-3">
            <div><Label>Razão social</Label><Input value={form.razaoSocial} onChange={set("razaoSocial")} /></div>
            <div><Label>CNPJ</Label><Input value={form.cnpj} onChange={set("cnpj")} /></div>
            <div><Label>Responsável</Label><Input value={form.responsavelNome} onChange={set("responsavelNome")} /></div>
            <div><Label>Telefone do responsável</Label><Input value={form.responsavelTelefone} onChange={set("responsavelTelefone")} /></div>
          </div>
          <ProfileDefaultFields value={form} onChange={(patch) => setForm((f) => ({ ...f, ...patch }))} />
        </div>
        <DialogFooter>
          <Button
            onClick={() => create.mutate()}
            disabled={create.isPending || !form.name || !form.email || !form.teamName || form.password.length < 8}
          >
            {create.isPending ? "Salvando..." : "Cadastrar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Testa o login (e-mail + senha) contra o hash salvo, sem criar sessão. */
function TestAccessSection({ endpoint, email }: { endpoint: string; email: string }) {
  const [password, setPassword] = useState("");
  const [result, setResult] = useState<null | boolean>(null);

  const test = useMutation({
    mutationFn: () => api.post<{ ok: boolean }>(endpoint, { password }),
    onSuccess: (r) => setResult(r.ok),
    onError: () => setResult(false),
  });

  return (
    <div className="border-t border-white/5 pt-3 space-y-2">
      <Label className="flex items-center gap-1.5"><KeyRound className="w-3.5 h-3.5" /> Testar acesso ({email})</Label>
      <div className="flex items-center gap-2">
        <Input
          type="password"
          placeholder="Senha para testar o login"
          value={password}
          onChange={(e) => { setPassword(e.target.value); setResult(null); }}
        />
        <Button variant="secondary" disabled={!password || test.isPending} onClick={() => test.mutate()}>
          {test.isPending ? "Testando..." : "Testar"}
        </Button>
      </div>
      {result !== null && (
        <p className={`text-xs ${result ? "text-green-400" : "text-destructive"}`}>
          {result ? "✓ Login funcionando — e-mail e senha conferem." : "✗ Senha não confere com a cadastrada."}
        </p>
      )}
    </div>
  );
}

function EditTeamDialog({ account }: { account: InstallerAccount }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const fromAccount = () => ({
    name: account.name,
    teamName: account.teamName,
    email: account.email,
    password: "",
    razaoSocial: account.razaoSocial ?? "",
    cnpj: account.cnpj ?? "",
    responsavelNome: account.responsavelNome ?? "",
    responsavelTelefone: account.responsavelTelefone ?? "",
    ...profileDefaultsForm(account),
  });
  const [form, setForm] = useState(fromAccount);
  // Ao abrir, ressincroniza com o dado atual (evita sobrescrever edições salvas antes).
  const handleOpenChange = (o: boolean) => {
    if (o) setForm(fromAccount());
    setOpen(o);
  };

  const save = useMutation({
    mutationFn: () => {
      const { password, ...rest } = form;
      return api.patch<InstallerAccount>(`/internal/installers/${account.id}`, {
        ...rest,
        ...(password ? { password } : {}),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK });
      setForm((f) => ({ ...f, password: "" }));
      setOpen(false);
      toast({ title: "Equipe atualizada" });
    },
    onError: (e: Error) => toast({ title: "Erro", description: e.message, variant: "destructive" }),
  });

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" title="Editar equipe"><Pencil className="w-4 h-4" /></Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Editar equipe</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Nome de exibição *</Label><Input value={form.name} onChange={set("name")} /></div>
            <div><Label>Nome da equipe *</Label><Input value={form.teamName} onChange={set("teamName")} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>E-mail de acesso *</Label><Input type="email" value={form.email} onChange={set("email")} /></div>
            <div><Label>Nova senha</Label><Input type="password" value={form.password} onChange={set("password")} placeholder="deixe em branco p/ manter" /></div>
          </div>
          <div className="border-t border-white/5 pt-3 grid grid-cols-2 gap-3">
            <div><Label>Razão social</Label><Input value={form.razaoSocial} onChange={set("razaoSocial")} /></div>
            <div><Label>CNPJ</Label><Input value={form.cnpj} onChange={set("cnpj")} /></div>
            <div><Label>Responsável</Label><Input value={form.responsavelNome} onChange={set("responsavelNome")} /></div>
            <div><Label>Telefone do responsável</Label><Input value={form.responsavelTelefone} onChange={set("responsavelTelefone")} /></div>
          </div>
          <ProfileDefaultFields value={form} onChange={(patch) => setForm((f) => ({ ...f, ...patch }))} />
          <TestAccessSection endpoint={`/internal/installers/${account.id}/validate-auth`} email={account.email} />
        </div>
        <DialogFooter>
          <Button
            onClick={() => save.mutate()}
            disabled={save.isPending || !form.name || !form.email || !form.teamName || (form.password.length > 0 && form.password.length < 8)}
          >
            {save.isPending ? "Salvando..." : "Salvar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MemberRow({ member }: { member: TeamMember }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const photoRef = useRef<HTMLInputElement>(null);
  const docRef = useRef<HTMLInputElement>(null);

  const upload = useMutation({
    mutationFn: async ({ file, kind }: { file: File; kind: "photo" | "doc" }) => {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`/api/internal/installers/members/${member.id}/upload?kind=${kind}`, {
        method: "POST",
        credentials: "include",
        body: fd,
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message ?? "Falha no upload");
      return res.json();
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: QK }); toast({ title: "Arquivo enviado" }); },
    onError: (e: Error) => toast({ title: "Erro", description: e.message, variant: "destructive" }),
  });

  const del = useMutation({
    mutationFn: () => api.del(`/internal/installers/members/${member.id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: QK }),
  });

  return (
    <div className="flex items-center gap-3 py-2">
      <Avatar className="w-10 h-10">
        {member.photoUrl ? <AvatarImage src={member.photoUrl} /> : null}
        <AvatarFallback className="bg-muted text-xs">{member.name.slice(0, 2).toUpperCase()}</AvatarFallback>
      </Avatar>
      <div className="flex-1 min-w-0">
        <p className="text-sm text-foreground truncate">{member.name}</p>
        <p className="text-xs text-muted-foreground">{member.documento || "sem documento"}</p>
      </div>
      <input ref={photoRef} type="file" accept="image/*" className="hidden"
        onChange={(e) => e.target.files?.[0] && upload.mutate({ file: e.target.files[0], kind: "photo" })} />
      <input ref={docRef} type="file" accept="image/*,application/pdf" className="hidden"
        onChange={(e) => e.target.files?.[0] && upload.mutate({ file: e.target.files[0], kind: "doc" })} />
      <Button size="sm" variant="ghost" onClick={() => photoRef.current?.click()} title="Foto">
        <Upload className="w-4 h-4" />
      </Button>
      <Button size="sm" variant={member.docUrl ? "secondary" : "ghost"} onClick={() => docRef.current?.click()} title="Documento de identidade">
        <IdCard className="w-4 h-4" />
      </Button>
      <Button size="sm" variant="ghost" onClick={() => del.mutate()} className="text-destructive">
        <Trash2 className="w-4 h-4" />
      </Button>
    </div>
  );
}

function TeamCard({ account, card }: { account: InstallerAccount; card?: TeamScorecard }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [newMember, setNewMember] = useState("");
  const [newDoc, setNewDoc] = useState("");

  const addMember = useMutation({
    mutationFn: () => api.post(`/internal/installers/${account.id}/members`, { name: newMember, documento: newDoc || undefined }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: QK }); setNewMember(""); setNewDoc(""); },
    onError: (e: Error) => toast({ title: "Erro", description: e.message, variant: "destructive" }),
  });

  const delTeam = useMutation({
    mutationFn: () => api.del(`/internal/installers/${account.id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: QK }); toast({ title: "Equipe removida" }); },
  });

  return (
    <div className="bg-card border border-white/5 rounded-2xl p-5">
      <div className="flex items-start justify-between mb-3">
        <div>
          <h3 className="text-foreground font-medium flex items-center gap-2">
            <Building2 className="w-4 h-4 text-primary" /> {account.name}
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            {account.teamName} · {account.email}
          </p>
          {account.razaoSocial && (
            <p className="text-xs text-muted-foreground">{account.razaoSocial}{account.cnpj ? ` · ${account.cnpj}` : ""}</p>
          )}
          {account.responsavelNome && (
            <p className="text-xs text-muted-foreground">Resp.: {account.responsavelNome}{account.responsavelTelefone ? ` · ${account.responsavelTelefone}` : ""}</p>
          )}
          {account.pixKey && <p className="text-xs text-muted-foreground">PIX: {account.pixKey}</p>}
          {account.whatsappGroupJid && <p className="text-xs text-muted-foreground break-all">WhatsApp: {account.whatsappGroupName || account.whatsappGroupJid}</p>}
        </div>
        <div className="flex items-center">
          <EditTeamDialog account={account} />
          <Button size="sm" variant="ghost" className="text-destructive" onClick={() => delTeam.mutate()}>
            <Trash2 className="w-4 h-4" />
          </Button>
        </div>
      </div>

      <ScorecardBlock card={card} />

      <div className="border-t border-white/5 pt-2">
        <p className="text-xs uppercase tracking-wider text-muted-foreground mb-1">Membros</p>
        {account.members.length === 0 && <p className="text-xs text-muted-foreground py-2">Nenhum membro cadastrado.</p>}
        {account.members.map((m) => <MemberRow key={m.id} member={m} />)}
        <div className="flex items-center gap-2 mt-2">
          <Input placeholder="Nome do membro" value={newMember} onChange={(e) => setNewMember(e.target.value)} className="h-9" />
          <Input placeholder="RG/CPF" value={newDoc} onChange={(e) => setNewDoc(e.target.value)} className="h-9 w-32" />
          <Button size="sm" disabled={!newMember || addMember.isPending} onClick={() => addMember.mutate()}>
            <UserPlus className="w-4 h-4" />
          </Button>
        </div>
      </div>
      <QualificationsSection account={account} />
      <div className="mt-3"><ReturnsPanel accountId={account.id} title="Retornos atribuídos à equipe" /></div>
    </div>
  );
}

const QK_TECH = ["internal-technicians"];

function NewTechnicianDialog() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "", phone: "", ...emptyProfileDefaults });

  const create = useMutation({
    mutationFn: () => api.post<Technician>("/internal/technicians", form),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK_TECH });
      setOpen(false);
      setForm({ name: "", email: "", password: "", phone: "", ...emptyProfileDefaults });
      toast({ title: "Técnico cadastrado" });
    },
    onError: (e: Error) => toast({ title: "Erro", description: e.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="secondary"><Plus className="w-4 h-4 mr-2" /> Novo técnico</Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Cadastrar técnico de homologação</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Nome *</Label><Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></div>
          <div><Label>E-mail de acesso *</Label><Input type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} /></div>
          <div><Label>Senha *</Label><Input type="password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} placeholder="mín. 8 caracteres" /></div>
          <div><Label>Telefone (WhatsApp)</Label><Input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} /></div>
          <ProfileDefaultFields value={form} onChange={(patch) => setForm((f) => ({ ...f, ...patch }))} />
        </div>
        <DialogFooter>
          <Button
            onClick={() => create.mutate()}
            disabled={create.isPending || !form.name || !form.email || form.password.length < 8}
          >
            {create.isPending ? "Salvando..." : "Cadastrar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditTechnicianDialog({ tech }: { tech: Technician }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const fromTech = () => ({
    name: tech.name,
    email: tech.email,
    phone: tech.phone ?? "",
    password: "",
    ...profileDefaultsForm(tech),
  });
  const [form, setForm] = useState(fromTech);
  const handleOpenChange = (o: boolean) => {
    if (o) setForm(fromTech());
    setOpen(o);
  };

  const save = useMutation({
    mutationFn: () =>
      api.patch<Technician>(`/internal/technicians/${tech.id}`, {
        name: form.name,
        email: form.email,
        phone: form.phone || null,
        ...profileDefaultsForm(form),
        ...(form.password ? { password: form.password } : {}),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK_TECH });
      setForm((f) => ({ ...f, password: "" }));
      setOpen(false);
      toast({ title: "Técnico atualizado" });
    },
    onError: (e: Error) => toast({ title: "Erro", description: e.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" title="Editar técnico"><Pencil className="w-4 h-4" /></Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Editar técnico</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Nome *</Label><Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></div>
          <div><Label>E-mail de acesso *</Label><Input type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} /></div>
          <div><Label>Telefone (WhatsApp)</Label><Input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} placeholder="ex: 5585999990000" /></div>
          <div><Label>Nova senha</Label><Input type="password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} placeholder="deixe em branco p/ manter" /></div>
          <ProfileDefaultFields value={form} onChange={(patch) => setForm((f) => ({ ...f, ...patch }))} />
          <TestAccessSection endpoint={`/internal/technicians/${tech.id}/validate-auth`} email={tech.email} />
        </div>
        <DialogFooter>
          <Button
            onClick={() => save.mutate()}
            disabled={save.isPending || !form.name || !form.email || (form.password.length > 0 && form.password.length < 8)}
          >
            {save.isPending ? "Salvando..." : "Salvar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TechniciansSection() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: techs, isLoading } = useQuery<Technician[]>({
    queryKey: QK_TECH,
    queryFn: () => api.get<Technician[]>("/internal/technicians"),
  });

  const del = useMutation({
    mutationFn: (id: number) => api.del(`/internal/technicians/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: QK_TECH }); toast({ title: "Técnico removido" }); },
    onError: (e: Error) => toast({ title: "Erro", description: e.message, variant: "destructive" }),
  });

  return (
    <div className="mt-10">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-xl font-display text-foreground flex items-center gap-2">
            <FileCheck2 className="w-5 h-5 text-primary" /> Técnicos de Homologação
          </h2>
          <p className="text-sm text-muted-foreground">Cada técnico acessa o portal de homologação com o próprio login</p>
        </div>
        <NewTechnicianDialog />
      </div>
      {isLoading ? (
        <div className="h-24 bg-card rounded-2xl border border-white/5 animate-pulse" />
      ) : (techs ?? []).length === 0 ? (
        <div className="border border-dashed border-white/10 rounded-3xl p-8 text-center">
          <p className="text-muted-foreground">Nenhum técnico cadastrado.</p>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-3">
          {techs!.map((t) => (
            <div key={t.id} className="bg-card border border-white/5 rounded-2xl p-4 flex items-center gap-3">
              <Avatar className="w-10 h-10">
                <AvatarFallback className="bg-muted text-xs">{t.name.slice(0, 2).toUpperCase()}</AvatarFallback>
              </Avatar>
              <div className="flex-1 min-w-0">
                <p className="text-sm text-foreground truncate">{t.name}</p>
                <p className="text-xs text-muted-foreground truncate">{t.email}</p>
                {t.whatsappGroupJid && <p className="text-xs text-muted-foreground break-all">WhatsApp: {t.whatsappGroupName || t.whatsappGroupJid}</p>}
              </div>
              <EditTechnicianDialog tech={t} />
              <Button size="sm" variant="ghost" className="text-destructive" onClick={() => del.mutate(t.id)}>
                <Trash2 className="w-4 h-4" />
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function EquipesPage() {
  const [period, setPeriod] = useState("all");
  const { data: scorecards } = useScorecards(period);
  const { data: accounts, isLoading } = useQuery<InstallerAccount[]>({
    queryKey: QK,
    queryFn: () => api.get<InstallerAccount[]>("/internal/installers"),
  });

  return (
    <InternalLayout>
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-display text-foreground flex items-center gap-2">
            <Users className="w-5 h-5 text-primary" /> Equipes de Execução
          </h1>
          <p className="text-sm text-muted-foreground">Empresas parceiras, membros e dados de pagamento</p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={period} onValueChange={setPeriod}>
            <SelectTrigger className="w-44" data-testid="select-scorecard-period"><SelectValue /></SelectTrigger>
            <SelectContent>
              {PERIODS.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <NewTeamDialog />
        </div>
      </div>
      <div className="mb-4"><GuidanceNote /></div>

      {isLoading ? (
        <div className="space-y-3">{[1, 2].map((i) => <div key={i} className="h-40 bg-card rounded-2xl border border-white/5 animate-pulse" />)}</div>
      ) : (accounts ?? []).length === 0 ? (
        <div className="border border-dashed border-white/10 rounded-3xl p-12 text-center">
          <p className="text-muted-foreground">Nenhuma equipe cadastrada.</p>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {accounts!.map((a) => <TeamCard key={a.id} account={a} card={scorecards?.find((c) => c.accountId === a.id)} />)}
        </div>
      )}

      <TechniciansSection />
    </InternalLayout>
  );
}
