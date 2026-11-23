export interface SupplierQuotePlant {
  name?: string | null;
  tipoUsina?: string | null;
  status?: string | null;
  potenciaInstaladaKwp?: number | null;
  concessionaria?: string | null;
  enderecoInstalacao?: string | null;
  city?: string | null;
  state?: string | null;
  areaConstruidaM2?: number | null;
  geracaoEstimadaKwh?: number | null;
  consumoMedioMensal?: number | null;
  moduloFabricante?: string | null;
  moduloPotenciaW?: number | null;
  moduloQuantidade?: number | null;
  inversorFabricante?: string | null;
  inversorPotenciaKw?: number | null;
  inversorQuantidade?: number | null;
  tipoEstrutura?: string | null;
  tipoMonitoramento?: string | null;
}

function numberLabel(value: number | null | undefined, suffix: string): string | null {
  if (value == null || !Number.isFinite(value)) return null;
  return `${value.toLocaleString("pt-BR")} ${suffix}`;
}

function nonEmpty(value: string | null | undefined): string | null {
  return value?.trim() || null;
}

/** Uses only the saved plant sheet; CRM roof-type fields are not a substitute for structure. */
export function supplierQuotePlantLines(plant: SupplierQuotePlant | null | undefined): string[] {
  if (!plant) return ["*Ficha da usina:* Não cadastrada"];

  const cityState = [nonEmpty(plant.city), nonEmpty(plant.state)].filter(Boolean).join(" - ");
  const modules = [
    plant.moduloQuantidade ? `${plant.moduloQuantidade}×` : null,
    nonEmpty(plant.moduloFabricante),
    numberLabel(plant.moduloPotenciaW, "W"),
  ].filter(Boolean).join(" ");
  const inverters = [
    plant.inversorQuantidade ? `${plant.inversorQuantidade}×` : null,
    nonEmpty(plant.inversorFabricante),
    numberLabel(plant.inversorPotenciaKw, "kW"),
  ].filter(Boolean).join(" ");

  const rows: Array<[string, string | null]> = [
    ["Usina", nonEmpty(plant.name)],
    ["Tipo", nonEmpty(plant.tipoUsina)],
    ["Status", nonEmpty(plant.status)],
    ["Potência instalada", numberLabel(plant.potenciaInstaladaKwp, "kWp")],
    ["Concessionária", nonEmpty(plant.concessionaria)],
    ["Endereço", [nonEmpty(plant.enderecoInstalacao), cityState].filter(Boolean).join(", ") || null],
    ["Área construída", numberLabel(plant.areaConstruidaM2, "m²")],
    ["Geração estimada", numberLabel(plant.geracaoEstimadaKwh, "kWh/mês")],
    ["Consumo médio", numberLabel(plant.consumoMedioMensal, "kWh/mês")],
    ["Módulos", modules || null],
    ["Inversores", inverters || null],
    ["Estrutura", nonEmpty(plant.tipoEstrutura) ?? "Não informada na ficha da usina"],
    ["Monitoramento", nonEmpty(plant.tipoMonitoramento)],
  ];

  return [
    "*Ficha da usina:*",
    ...rows.filter(([, value]) => value).map(([label, value]) => `• ${label}: ${value}`),
  ];
}
