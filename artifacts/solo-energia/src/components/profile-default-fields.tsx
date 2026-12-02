import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/internal-api";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";

export interface ProfileDefaultsForm {
  formaPagamento: string;
  pixKey: string;
  bankDetails: string;
  contactEmail: string;
  whatsappGroupJid: string;
  whatsappGroupName: string;
}

export const emptyProfileDefaults: ProfileDefaultsForm = {
  formaPagamento: "", pixKey: "", bankDetails: "", contactEmail: "",
  whatsappGroupJid: "", whatsappGroupName: "",
};

export function profileDefaultsForm(profile: Partial<Record<keyof ProfileDefaultsForm, string | null>>): ProfileDefaultsForm {
  return Object.fromEntries(Object.keys(emptyProfileDefaults).map((key) =>
    [key, profile[key as keyof ProfileDefaultsForm] ?? ""])) as unknown as ProfileDefaultsForm;
}

/** Shared by create/edit forms for installers and homologation technicians. */
export function ProfileDefaultFields({ value, onChange }: {
  value: ProfileDefaultsForm;
  onChange: (patch: Partial<ProfileDefaultsForm>) => void;
}) {
  const [loadGroups, setLoadGroups] = useState(false);
  const groups = useQuery({
    queryKey: ["profile-whatsapp-groups"],
    queryFn: () => api.get<{ grupos: { jid: string; subject: string }[] }>("/internal/whatsapp/grupos-disponiveis"),
    enabled: loadGroups,
  });
  return (
    <div className="space-y-3 border-t border-white/5 pt-3">
      <p className="text-xs text-muted-foreground">Padrões para novas atribuições. Dados já preenchidos no projeto serão mantidos.</p>
      <div className="grid grid-cols-2 gap-3">
        {([
          ["contactEmail", "E-mail de contato"],
          ["formaPagamento", "Forma de pagamento"],
          ["pixKey", "Chave PIX"],
          ["bankDetails", "Banco, agência, conta e titular"],
        ] as const).map(([key, label]) => (
          <label key={key} className="space-y-1">
            <span className="text-sm">{label}</span>
            <Input type={key === "contactEmail" ? "email" : "text"} value={value[key]}
              onChange={(e) => onChange({ [key]: e.target.value })} />
          </label>
        ))}
      </div>
      <div className="space-y-2">
        <Label>Grupo de WhatsApp padrão (opcional)</Label>
        <p className="text-xs break-all">{value.whatsappGroupJid
          ? `${value.whatsappGroupName || "Grupo selecionado"} · ${value.whatsappGroupJid}`
          : "Nenhum grupo associado"}</p>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={() => { setLoadGroups(true); if (loadGroups) void groups.refetch(); }}>
            {groups.isFetching ? "Carregando..." : "Consultar grupos"}
          </Button>
          {value.whatsappGroupJid && <Button type="button" size="sm" variant="ghost"
            onClick={() => onChange({ whatsappGroupJid: "", whatsappGroupName: "" })}>Remover associação</Button>}
        </div>
        {groups.isError && <p role="alert" className="text-xs text-destructive">{groups.error.message}</p>}
        {groups.data && <select aria-label="Grupo de WhatsApp padrão" value={value.whatsappGroupJid}
          className="w-full h-10 rounded-md border bg-background px-3 text-sm"
          onChange={(e) => {
            const group = groups.data.grupos.find((g) => g.jid === e.target.value);
            onChange({ whatsappGroupJid: group?.jid ?? "", whatsappGroupName: group?.subject ?? "" });
          }}>
          <option value="">Sem grupo padrão</option>
          {value.whatsappGroupJid && !groups.data.grupos.some((g) => g.jid === value.whatsappGroupJid)
            && <option value={value.whatsappGroupJid}>{value.whatsappGroupName || value.whatsappGroupJid} (salvo)</option>}
          {groups.data.grupos.map((g) => <option key={g.jid} value={g.jid}>{g.subject} · {g.jid}</option>)}
        </select>}
        <p className="text-xs text-muted-foreground">Preenche somente o vínculo ausente no projeto. Você ainda pode criar, trocar ou desvincular grupos em cada projeto.</p>
      </div>
    </div>
  );
}
