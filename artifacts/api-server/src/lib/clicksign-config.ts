export type ClicksignEnvironment = "sandbox" | "production";

const CONFIG = {
  sandbox: {
    apiRoot: "https://sandbox.clicksign.com/api/v3",
    widgetEndpoint: "https://sandbox.clicksign.com",
    apiKeyName: "CLICKSIGN_SANDBOX_API_KEY",
    webhookSecretName: "CLICKSIGN_SANDBOX_WEBHOOK_SECRET",
  },
  production: {
    apiRoot: "https://app.clicksign.com/api/v3",
    widgetEndpoint: "https://app.clicksign.com",
    apiKeyName: "CLICKSIGN_PRODUCTION_API_KEY",
    webhookSecretName: "CLICKSIGN_PRODUCTION_WEBHOOK_SECRET",
  },
} satisfies Record<ClicksignEnvironment, {
  apiRoot: string;
  widgetEndpoint: string;
  apiKeyName: string;
  webhookSecretName: string;
}>;

export function getClicksignEnvironment(
  value: string | undefined = process.env.CLICKSIGN_ENVIRONMENT,
): ClicksignEnvironment {
  const environment = value?.trim().toLowerCase() || "sandbox";
  if (environment === "sandbox" || environment === "production") return environment;
  throw new Error("CLICKSIGN_ENVIRONMENT deve ser 'sandbox' ou 'production'.");
}

export function getClicksignConfig(environment: ClicksignEnvironment = getClicksignEnvironment()) {
  const config = CONFIG[environment];
  return {
    environment,
    apiRoot: config.apiRoot,
    widgetEndpoint: config.widgetEndpoint,
    apiKey: process.env[config.apiKeyName]?.trim(),
    webhookSecret: process.env[config.webhookSecretName]?.trim(),
  };
}

export function getClicksignSignedFileUrl(
  rawUrl: string,
  environment: ClicksignEnvironment,
): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("A Clicksign retornou um endereço inválido para o PDF assinado.");
  }

  const host = url.hostname.toLowerCase();
  const sandboxHost = "clicksign-sandbox-content.s3.amazonaws.com";
  const allowed = url.protocol === "https:"
    && !url.username
    && !url.password
    && (environment === "sandbox"
      ? host === sandboxHost
      : host !== sandboxHost
        && /^clicksign[a-z0-9.-]*\.s3(?:[.-][a-z0-9-]+)*\.amazonaws\.com$/.test(host));
  if (!allowed) {
    throw new Error(`A Clicksign retornou um endereço fora do ambiente ${environment}.`);
  }
  return url;
}
