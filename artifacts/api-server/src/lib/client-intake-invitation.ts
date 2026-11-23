import type { SendResult } from "./messaging";

export function isAllowedClientIntakeDestination(tipo: string, kind: string): boolean {
  return (tipo === "privado" || tipo === "grupo") && kind === "cliente";
}

export async function sendClientIntakeInvitationEmails(
  recipients: string[],
  sendEmail: (recipient: string) => Promise<SendResult>,
): Promise<{ sent?: string; failed: string[] }> {
  if (recipients.length === 0) {
    return { failed: ["email: nenhum destinatário cadastrado"] };
  }

  const results = await Promise.all(recipients.map((recipient) => sendEmail(recipient)));
  const successful = results.filter((result) => result.ok).length;
  const failed = results.flatMap((result, index) =>
    result.ok ? [] : [`email ${recipients[index]}: ${result.error}`],
  );

  return {
    sent: successful ? `email (${successful}/${recipients.length})` : undefined,
    failed,
  };
}
