export type RateioUnit = {
  id: string;
  numero: string;
  senha: string;
  trocaTitularidade: "" | "sim" | "nao";
  dataTrocaTitularidade: string;
};

export const MAX_RATEIO_UNITS = 20;
export const RATEIO_DOCUMENT_PREFIX = "Conta de energia — unidade de rateio";

export function createRateioUnit(): RateioUnit {
  return {
    id: crypto.randomUUID(),
    numero: "",
    senha: "",
    trocaTitularidade: "",
    dataTrocaTitularidade: "",
  };
}

function readString(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

export function parseRateioUnits(data: Record<string, unknown>): RateioUnit[] {
  if (Array.isArray(data.unidadesRateio)) {
    return data.unidadesRateio.slice(0, MAX_RATEIO_UNITS).map((value, index) => {
      const row = value && typeof value === "object" ? value as Record<string, unknown> : {};
      const status = row.trocaTitularidade === "sim" || row.trocaTitularidade === "nao"
        ? row.trocaTitularidade
        : "";
      return {
        id: readString(row.id) || `rateio-${index + 1}`,
        numero: readString(row.numero),
        senha: readString(row.senha),
        trocaTitularidade: status,
        dataTrocaTitularidade: readString(row.dataTrocaTitularidade),
      };
    });
  }

  const oldNumber = readString(data.numeroUnidadeConsumidoraRateio ?? data.numeroUnidadeRateio);
  const oldPassword = readString(data.senhaUnidadeConsumidoraRateio);
  if (!oldNumber && !oldPassword) return [];
  return [{
    id: "rateio-legado-1",
    numero: oldNumber,
    senha: oldPassword,
    trocaTitularidade: "",
    dataTrocaTitularidade: "",
  }];
}

export function rateioDocumentName(index: number): string {
  return index === 0
    ? RATEIO_DOCUMENT_PREFIX
    : `${RATEIO_DOCUMENT_PREFIX} #${index + 1}`;
}

export function isRateioDocumentName(name: string): boolean {
  return name === RATEIO_DOCUMENT_PREFIX || name.startsWith(`${RATEIO_DOCUMENT_PREFIX} #`);
}
