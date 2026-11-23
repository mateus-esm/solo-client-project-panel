import type { SendResult } from "./messaging";

export interface ClientIntakeInvitationDelivery {
  recipient: string;
  ok: boolean;
  error?: string;
}

export interface ClientIntakeInvitationAttempt {
  id: number;
  recipient: string;
  status: string;
}

export function isAllowedClientIntakeDestination(tipo: string, kind: string): boolean {
  return (tipo === "privado" || tipo === "grupo") && kind === "cliente";
}

export async function sendClientIntakeInvitationEmails(
  recipients: string[],
  sendEmail: (recipient: string) => Promise<SendResult>,
): Promise<{
  sent?: string;
  failed: string[];
  deliveries: ClientIntakeInvitationDelivery[];
}> {
  if (recipients.length === 0) {
    return { failed: ["email: nenhum destinatário cadastrado"], deliveries: [] };
  }

  const results = await Promise.all(recipients.map((recipient) => sendEmail(recipient)));
  const successful = results.filter((result) => result.ok).length;
  const deliveries = results.map((result, index): ClientIntakeInvitationDelivery => ({
    recipient: recipients[index],
    ok: result.ok,
    ...(!result.ok ? { error: result.error } : {}),
  }));
  const failed = deliveries.flatMap((delivery) =>
    delivery.ok ? [] : [`email ${delivery.recipient}: ${delivery.error}`],
  );

  return {
    sent: successful ? `email (${successful}/${recipients.length})` : undefined,
    failed,
    deliveries,
  };
}

/**
 * Select only currently authorized recipients whose most recent attempt failed.
 * Attempts must be supplied newest-first (createdAt, then id descending).
 */
export function getRetryableClientIntakeRecipients(
  authorizedRecipients: string[],
  attempts: ClientIntakeInvitationAttempt[],
): string[] {
  const latestStatus = new Map<string, string>();
  for (const attempt of attempts) {
    if (!latestStatus.has(attempt.recipient)) {
      latestStatus.set(attempt.recipient, attempt.status);
    }
  }
  return authorizedRecipients.filter(
    (recipient) => latestStatus.get(recipient) === "failed",
  );
}
