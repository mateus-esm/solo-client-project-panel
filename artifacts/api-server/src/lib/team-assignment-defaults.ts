import { db } from "@workspace/db";
import {
  homologacaoTechniciansTable, installerAccountsTable, whatsappGroupsTable,
} from "@workspace/db/schema";
import { eq } from "drizzle-orm";
import { fillProfileDefaults } from "./profile-defaults";

export async function technicianDefaults(id: number, existing: Record<string, unknown>, requested: Record<string, unknown>) {
  const [profile] = await db.select().from(homologacaoTechniciansTable)
    .where(eq(homologacaoTechniciansTable.id, id));
  if (!profile) throw new Error("Técnico não encontrado");
  return {
    profile,
    patch: fillProfileDefaults(existing, requested, {
      homologacaoFormaPagamento: profile.formaPagamento,
      homologacaoPix: profile.pixKey,
      homologacaoBankDetails: profile.bankDetails,
      homologacaoContactEmail: profile.contactEmail || profile.email,
      homologacaoPhone: profile.phone,
    }),
  };
}

export async function installerDefaults(team: string, existing: Record<string, unknown>, requested: Record<string, unknown>) {
  const [profile] = await db.select().from(installerAccountsTable)
    .where(eq(installerAccountsTable.teamName, team)).limit(1);
  return {
    profile,
    patch: profile ? fillProfileDefaults(existing, requested, {
      formaPagamento: profile.formaPagamento,
      pixConta: profile.pixKey,
      bankDetails: profile.bankDetails,
      contactEmail: profile.contactEmail || profile.email,
      contactPhone: profile.responsavelTelefone,
    }) : {},
  };
}

/** Snapshot only an absent project association. Never mutate or message WhatsApp. */
export async function applyProfileGroup(
  projectId: number | null | undefined,
  kind: "homologacao" | "instalacao",
  profile: { whatsappGroupJid: string | null; whatsappGroupName: string | null } | undefined,
) {
  if (projectId == null || !profile?.whatsappGroupJid) return;
  await db.insert(whatsappGroupsTable).values({
    projectId, kind, jid: profile.whatsappGroupJid,
    subject: profile.whatsappGroupName || profile.whatsappGroupJid,
    participants: [],
  }).onConflictDoNothing({ target: [whatsappGroupsTable.projectId, whatsappGroupsTable.kind] });
}
