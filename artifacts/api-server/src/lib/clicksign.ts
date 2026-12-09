import { ObjectStorageService } from "./objectStorage";
import {
  getClicksignConfig,
  getClicksignEnvironment,
  getClicksignSignedFileUrl,
  type ClicksignEnvironment,
} from "./clicksign-config";

const storage = new ObjectStorageService();

type ClicksignResponse = {
  data?: {
    id?: string;
    links?: { files?: { original?: string; signed?: string } };
    attributes?: Record<string, unknown>;
  };
  errors?: Array<{ detail?: string; title?: string }>;
};

export type SignatureParty = {
  name: string;
  email: string;
  phone: string;
  document: string;
};

export type HomologacaoSignatureDeliveryMode = "portal" | "whatsapp";

export function getClicksignWidgetEndpoint(environment: ClicksignEnvironment) {
  return getClicksignConfig(environment).widgetEndpoint;
}

async function callClicksign(
  path: string,
  method: string,
  body?: unknown,
  environment: ClicksignEnvironment = getClicksignEnvironment(),
): Promise<ClicksignResponse> {
  const config = getClicksignConfig(environment);
  if (!config.apiKey) {
    const keyName = environment === "sandbox"
      ? "CLICKSIGN_SANDBOX_API_KEY"
      : "CLICKSIGN_PRODUCTION_API_KEY";
    throw new Error(`${keyName} não configurada.`);
  }
  const response = await fetch(`${config.apiRoot}${path}`, {
    method,
    headers: {
      Authorization: config.apiKey,
      Accept: "application/vnd.api+json",
      "Content-Type": "application/vnd.api+json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(45_000),
  });
  const responseBody = await response.json().catch(() => ({})) as ClicksignResponse;
  if (!response.ok) {
    const detail = responseBody.errors?.[0]?.detail ?? responseBody.errors?.[0]?.title;
    throw new Error(detail ? `Clicksign: ${detail}` : `Clicksign respondeu HTTP ${response.status}.`);
  }
  return responseBody;
}

function normalizePhone(value: string): string {
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("55") && (digits.length === 12 || digits.length === 13)) digits = digits.slice(2);
  if (digits.length < 10 || digits.length > 11) throw new Error("Telefone do signatário inválido para WhatsApp.");
  return digits;
}

function formatDocumentation(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.length === 11) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  if (digits.length === 14) return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
  throw new Error("CPF/CNPJ do cliente inválido para assinatura.");
}

function requireFullName(value: string, label: string): string {
  const name = value.trim().replace(/\s+/g, " ");
  if (name.split(" ").length < 2) throw new Error(`Informe nome e sobrenome para ${label}.`);
  return name;
}

async function getSourcePdf(objectPath: string): Promise<Buffer> {
  const file = await storage.getObjectEntityFile(objectPath);
  const [buffer] = await file.download();
  if (buffer.byteLength > 10 * 1024 * 1024) throw new Error("O arquivo excede o limite de 10 MB da Clicksign.");
  return buffer;
}

export async function createHomologacaoEnvelope(input: {
  projectId: number;
  documentName: string;
  objectPath: string;
  client: SignatureParty;
  deliveryMode?: HomologacaoSignatureDeliveryMode;
}) {
  const environment = getClicksignEnvironment();
  const deliveryMode = input.deliveryMode ?? "portal";
  const usesWhatsappSigning = deliveryMode === "whatsapp";
  const client = {
    name: requireFullName(input.client.name, "o cliente"),
    email: input.client.email.trim(),
    phone: normalizePhone(input.client.phone),
    document: formatDocumentation(input.client.document),
  };
  const pdf = await getSourcePdf(input.objectPath);
  const envelope = await callClicksign("/envelopes", "POST", {
    data: {
      type: "envelopes",
      attributes: {
        name: `${input.documentName} — Projeto ${input.projectId}`,
        locale: "pt-BR",
        auto_close: true,
      },
    },
  }, environment);
  const envelopeId = envelope.data?.id;
  if (!envelopeId) throw new Error("A Clicksign não retornou o identificador do envelope.");

  const uploaded = await callClicksign(`/envelopes/${encodeURIComponent(envelopeId)}/documents`, "POST", {
    data: {
      type: "documents",
      attributes: {
        filename: `${input.documentName.replace(/[^\p{L}\p{N}._ -]/gu, "").trim() || "documento"}.pdf`,
        content_base64: `data:application/pdf;base64,${pdf.toString("base64")}`,
        metadata: { projectId: input.projectId },
      },
    },
  }, environment);
  const documentId = uploaded.data?.id;
  if (!documentId) throw new Error("A Clicksign não retornou o identificador do documento.");

  // Signatário fixo da contratada, mantido conforme o fluxo operacional existente.
  const parties = [
    {
      name: client.name,
      email: client.email,
      phone_number: client.phone,
      documentation: client.document,
      has_documentation: true,
      refusable: true,
      communicate_events: {
        signature_request: usesWhatsappSigning ? "whatsapp" : "none",
        document_signed: "whatsapp",
      },
    },
    {
      name: "Mateus Sombra Maia",
      email: "mateus@soloenergia.com.br",
      phone_number: "85996487923",
      has_documentation: false,
      communicate_events: { signature_request: "whatsapp", document_signed: "whatsapp" },
    },
  ];
  const signerIds: string[] = [];
  let clientSignerId: string | undefined;
  for (const [index, attributes] of parties.entries()) {
    const signer = await callClicksign(`/envelopes/${encodeURIComponent(envelopeId)}/signers`, "POST", {
      data: { type: "signers", attributes },
    }, environment);
    const signerId = signer.data?.id;
    if (!signerId) throw new Error("A Clicksign não retornou o identificador do signatário.");
    signerIds.push(signerId);
    if (index === 0) clientSignerId = signerId;
  }

  for (const [index, signerId] of signerIds.entries()) {
    for (const attributes of [
      { action: "agree", role: "sign" },
      {
        action: "provide_evidence",
        auth: index === 0
          ? (usesWhatsappSigning ? "whatsapp" : "embedded_signature")
          : "whatsapp",
      },
    ]) {
      await callClicksign(`/envelopes/${encodeURIComponent(envelopeId)}/requirements`, "POST", {
        data: {
          type: "requirements",
          attributes,
          relationships: {
            document: { data: { type: "documents", id: documentId } },
            signer: { data: { type: "signers", id: signerId } },
          },
        },
      }, environment);
    }
  }

  await callClicksign(`/envelopes/${encodeURIComponent(envelopeId)}`, "PATCH", {
    data: { id: envelopeId, type: "envelopes", attributes: { status: "running" } },
  }, environment);

  if (!clientSignerId) throw new Error("A Clicksign não retornou a chave do signatário cliente.");
  return { envelopeId, documentId, clientSignerId, environment };
}

export async function getHomologacaoEnvelopeState(
  envelopeId: string,
  documentId: string,
  environment: ClicksignEnvironment = getClicksignEnvironment(),
) {
  const [envelope, document] = await Promise.all([
    callClicksign(`/envelopes/${encodeURIComponent(envelopeId)}`, "GET", undefined, environment),
    callClicksign(
      `/envelopes/${encodeURIComponent(envelopeId)}/documents/${encodeURIComponent(documentId)}`,
      "GET",
      undefined,
      environment,
    ),
  ]);
  const envelopeStatus = envelope.data?.attributes?.status;
  const documentStatus = document.data?.attributes?.status;
  return {
    envelopeStatus: typeof envelopeStatus === "string" ? envelopeStatus : "unknown",
    documentStatus: typeof documentStatus === "string" ? documentStatus : "unknown",
  };
}

export async function cancelHomologacaoEnvelopeDocument(
  envelopeId: string,
  documentId: string,
  environment: ClicksignEnvironment = getClicksignEnvironment(),
) {
  await callClicksign(
    `/envelopes/${encodeURIComponent(envelopeId)}/documents/${encodeURIComponent(documentId)}`,
    "PATCH",
    {
      data: {
        id: documentId,
        type: "documents",
        attributes: { status: "canceled" },
      },
    },
    environment,
  );
}

export async function notifyHomologacaoSignerViaWhatsapp(
  envelopeId: string,
  signerId: string,
  environment: ClicksignEnvironment = getClicksignEnvironment(),
) {
  await callClicksign(
    `/envelopes/${encodeURIComponent(envelopeId)}/signers/${encodeURIComponent(signerId)}/notifications`,
    "POST",
    {
      data: {
        type: "notifications",
        attributes: { message: null },
      },
    },
    environment,
  );
}

export async function downloadSignedDocument(
  envelopeId: string,
  documentId: string,
  environment: ClicksignEnvironment = getClicksignEnvironment(),
): Promise<Buffer> {
  const details = await callClicksign(
    `/envelopes/${encodeURIComponent(envelopeId)}/documents/${encodeURIComponent(documentId)}`,
    "GET",
    undefined,
    environment,
  );
  const rawUrl = details.data?.links?.files?.signed;
  if (!rawUrl) throw new Error("A Clicksign ainda não disponibilizou o PDF final assinado.");
  const signedUrl = getClicksignSignedFileUrl(rawUrl, environment);
  const response = await fetch(signedUrl, { signal: AbortSignal.timeout(45_000) });
  if (!response.ok) throw new Error(`Não foi possível baixar o PDF assinado (HTTP ${response.status}).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > 10 * 1024 * 1024) {
    throw new Error("O PDF assinado está vazio ou excede 10 MB.");
  }
  return bytes;
}
