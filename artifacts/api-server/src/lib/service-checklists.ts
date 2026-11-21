export interface ServiceChecklistItem {
  key: string;
  label: string;
  evidenceRequired?: boolean;
}

export interface ServiceChecklistTemplate {
  title: string;
  popTitle: string;
  popSteps: string[];
  items: ServiceChecklistItem[];
}

export const SERVICE_CHECKLISTS: Record<string, ServiceChecklistTemplate> = {
  visita_tecnica: {
    title: "Visita Técnica",
    popTitle: "POP inicial — validar com a equipe técnica",
    popSteps: [
      "Confirmar acesso, endereço e condições de segurança antes de iniciar a vistoria.",
      "Registrar fotos dos locais e medidas observadas; anotar impedimentos e dúvidas para validação.",
      "Consolidar estrutura, distâncias, proteção elétrica e materiais necessários para orçamento/planejamento.",
      "Não executar intervenção elétrica durante a visita sem autorização e profissional habilitado.",
    ],
    items: [
      { key: "foto_local_inversor", label: "Fotografar o local previsto para o inversor", evidenceRequired: true },
      { key: "estrutura_telhado", label: "Verificar e fotografar as condições da estrutura do telhado", evidenceRequired: true },
      { key: "distancia_enel", label: "Registrar a distância entre inversor e padrão da Enel" },
      { key: "disjuntor", label: "Registrar o disjuntor existente e suas identificações", evidenceRequired: true },
      { key: "local_quadro", label: "Registrar o local previsto para quadro e disjuntores", evidenceRequired: true },
      { key: "materiais_ca", label: "Listar materiais necessários no lado CA e quantidades" },
      { key: "acesso_seguranca", label: "Registrar acesso, riscos observados e condições de segurança" },
      { key: "resumo_visita", label: "Salvar resumo da vistoria e pendências para o cliente/equipe" },
    ],
  },
  instalacao_usina: {
    title: "Instalação Usina",
    popTitle: "POP inicial — validar com a equipe técnica",
    popSteps: [
      "Antes de iniciar, conferir o escopo, o projeto disponível, materiais e condições de segurança do local.",
      "Executar a montagem conforme projeto aprovado e procedimentos da equipe responsável; não improvisar alterações.",
      "Registrar evidências legíveis de módulos, inversor, datalogger, strings, aterramento e proteções.",
      "Ao final, revisar o serviço, documentar pendências e orientar o responsável sobre o acompanhamento da usina.",
    ],
    items: [
      { key: "conferencia_materiais", label: "Conferir materiais e equipamentos recebidos" },
      { key: "projeto_luminotecnico", label: "Consultar o projeto luminotécnico anexado pela administração" },
      { key: "estrutura_fixacao", label: "Registrar estrutura e fixação antes da montagem", evidenceRequired: true },
      { key: "modulos_instalados", label: "Fotografar os módulos instalados", evidenceRequired: true },
      { key: "mapa_strings", label: "Anexar ou fotografar o mapa de strings executado", evidenceRequired: true },
      { key: "inversor_instalado", label: "Fotografar inversor instalado e identificação", evidenceRequired: true },
      { key: "datalogger", label: "Fotografar datalogger e registrar identificação", evidenceRequired: true },
      { key: "aterramento", label: "Fotografar os pontos de aterramento executados", evidenceRequired: true },
      { key: "disjuntores_padrao", label: "Fotografar disjuntores e conexões no padrão", evidenceRequired: true },
      { key: "quadro_eletrico", label: "Fotografar quadro elétrico identificado e fechado", evidenceRequired: true },
      { key: "comissionamento", label: "Registrar testes e comissionamento feitos por profissional habilitado" },
      { key: "limpeza_entrega", label: "Registrar limpeza, entrega e pendências da instalação" },
    ],
  },
  om: {
    title: "O&M",
    popTitle: "POP inicial — requer revisão técnica da Solo Energia antes da publicação",
    popSteps: [
      "Registrar a solicitação, sintomas informados e histórico disponível antes da inspeção.",
      "Inspecionar visualmente a usina e documentar anomalias com fotos, sem abrir equipamentos energizados.",
      "Qualquer medição, manobra ou intervenção deve ser feita somente por profissional habilitado, com autorização e procedimento de segurança aplicável.",
      "Registrar ações executadas, peças/insumos, resultados observados e recomendações para o próximo atendimento.",
    ],
    items: [
      { key: "relato_cliente", label: "Registrar relato do cliente e sintomas observados" },
      { key: "identificacao_usina", label: "Confirmar identificação da usina e equipamentos" },
      { key: "inspecao_visual", label: "Registrar inspeção visual de módulos, estrutura e cabeamento", evidenceRequired: true },
      { key: "inversor_alertas", label: "Fotografar inversor, tela/indicadores e alertas visíveis", evidenceRequired: true },
      { key: "monitoramento", label: "Registrar situação do monitoramento e datalogger", evidenceRequired: true },
      { key: "anomalias", label: "Fotografar e descrever anomalias ou danos encontrados", evidenceRequired: true },
      { key: "servico_realizado", label: "Descrever serviço realizado e materiais utilizados" },
      { key: "relatorio_recomendacoes", label: "Salvar relatório, recomendações e pendências" },
    ],
  },
};

export function serviceChecklistKey(tipoServico: string | null | undefined): string | null {
  const normalized = (tipoServico ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();

  if (normalized === "visita tecnica") return "visita_tecnica";
  if (["instalacao", "instalacao usina", "instalacao de usina"].includes(normalized)) {
    return "instalacao_usina";
  }
  if (["o&m", "om", "manutencao", "operacao e manutencao"].includes(normalized)) return "om";
  return null;
}
