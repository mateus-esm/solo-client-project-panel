export type PortalAuthenticationMode = "client" | "admin_view" | null;

export function portalAuthenticationMode(
  clientToken?: string,
  viewToken?: string,
): PortalAuthenticationMode {
  if (viewToken) return "admin_view";
  if (clientToken) return "client";
  return null;
}

export function clientViewSessionIsActive(
  viewExpiresAt: Date,
  adminExpiresAt: Date,
  endedAt: Date | null,
  now = new Date(),
): boolean {
  return endedAt === null && viewExpiresAt > now && adminExpiresAt > now;
}

export function portalSessionCanWrite(isReadOnlyView: boolean): boolean {
  return !isReadOnlyView;
}
