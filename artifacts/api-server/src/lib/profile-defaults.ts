import { z } from "zod/v4";

const optionalText = z.string().trim().max(2000).nullish();
/** Admin-only profile fields. Empty values are valid for legacy profiles. */
export const profileDefaultsShape = {
  formaPagamento: optionalText,
  pixKey: optionalText,
  bankDetails: optionalText,
  contactEmail: z.union([z.email(), z.literal("")]).nullish(),
  whatsappGroupJid: z.union([z.string().regex(/^[0-9-]+@g\.us$/), z.literal("")]).nullish(),
  whatsappGroupName: z.string().trim().max(200).nullish(),
};

/** An explicit project override is authoritative, including an intentional blank. */
export function resolveAssignedContactPhone(projectPhone: string | null | undefined, profilePhone: string | null | undefined) {
  return projectPhone ?? profilePhone ?? null;
}

/** An explicit request value (even null/"") wins; otherwise only fill blanks. */
export function fillProfileDefaults(
  existing: Record<string, unknown>,
  requested: Record<string, unknown>,
  defaults: Record<string, unknown>,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(defaults)) {
    const current = existing[key];
    if (!(key in requested)
      && (current == null || (typeof current === "string" && !current.trim()))
      && value != null && value !== "") {
      patch[key] = value;
    }
  }
  return patch;
}
