export interface WhatsAppConfig {
  base: string;
  key: string;
  instance: string;
}

const DEFAULT_INSTANCE = "se-939d7dd8-solobusiness";
const SEND_TEXT_ROUTE = /\/v1\/message\/sendText\/([^/]+)$/;

/** Accept either the API base URL or the complete sendText URL. */
export function resolveWhatsAppConfig(
  apiUrl: string | undefined,
  key: string | undefined,
  configuredInstance?: string,
): WhatsAppConfig | null {
  if (!apiUrl || !key) return null;

  try {
    const parsed = new URL(apiUrl);
    const isLoopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
      return null;
    }

    let pathname = parsed.pathname.replace(/\/+$/, "");
    const fullSendTextRoute = SEND_TEXT_ROUTE.exec(pathname);
    const urlInstance = fullSendTextRoute?.[1];

    if (fullSendTextRoute?.index !== undefined) {
      pathname = pathname.slice(0, fullSendTextRoute.index);
    } else if (pathname.endsWith("/v1")) {
      pathname = pathname.slice(0, -3);
    }

    return {
      base: `${parsed.origin}${pathname}`.replace(/\/+$/, ""),
      key,
      instance: configuredInstance?.trim() || urlInstance || DEFAULT_INSTANCE,
    };
  } catch {
    return null;
  }
}

export function getWhatsAppConfig(): WhatsAppConfig | null {
  return resolveWhatsAppConfig(
    process.env.WHATSAPP_API_URL,
    process.env.WHATSAPP_API_KEY,
    process.env.WHATSAPP_INSTANCE,
  );
}

export function whatsAppEndpoint(config: WhatsAppConfig, route: string): string {
  return `${config.base}/v1${route.replace("{instance}", config.instance)}`;
}
