/**
 * Templates das mensagens automáticas da execução ao vivo (grupo da equipe).
 * Carga de fábrica: depois de semeados, o texto é editado pelo ERP na biblioteca
 * de templates (categoria "Planejamento / Execução"). Importação só de tipo para
 * não criar ciclo com whatsapp-templates.ts.
 */
import type { NotificationTemplate } from "./whatsapp-templates";

export const EXECUTION_TEMPLATE_CODES = {
  inicio: "EXE-INICIO",
  fimDia: "EXE-FIM-DIA",
  conclusao: "EXE-CONCLUIDO",
  lembrete: "EXE-LEMBRETE-RDO",
} as const;

const CATEGORIA = "Planejamento / Execução" as const;

export const EXECUTION_TEMPLATES: NotificationTemplate[] = [
  {
    code: EXECUTION_TEMPLATE_CODES.inicio,
    categoria: CATEGORIA,
    nome: "Serviço iniciado (automático)",
    quandoUsar: "Enviado ao grupo da equipe quando o técnico toca em “Iniciar serviço”",
    publico: "equipe",
    vars: [
      { key: "servico", label: "Serviço" },
      { key: "data", label: "Data" },
      { key: "hora", label: "Hora de início" },
      { key: "equipe", label: "Equipe" },
      { key: "membros", label: "Quem está no local", multiline: true },
    ],
    body: `🚀 *Serviço iniciado*

{{servico}}
📅 {{data}} • 🕒 início às {{hora}}

👷 Equipe no local: {{equipe}}
{{membros}}

📌 *Diretrizes da Solo Energia*
• Siga o projeto aprovado e os procedimentos de segurança; não improvise alterações.
• Use EPI em todas as etapas e registre as evidências (fotos) de cada item.
• Mantenha comunicação constante: avise aqui qualquer imprevisto, dúvida ou mudança de plano.

Ao final do dia, envie o RDO pelo portal da equipe. ⚡`,
  },
  {
    code: EXECUTION_TEMPLATE_CODES.fimDia,
    categoria: CATEGORIA,
    nome: "Fim do dia / serviço continua (automático)",
    quandoUsar: "Enviado ao grupo quando o técnico toca em “Encerrar o dia”",
    publico: "equipe",
    vars: [
      { key: "servico", label: "Serviço" },
      { key: "data", label: "Data" },
      { key: "inicio", label: "Início" },
      { key: "fim", label: "Fim" },
      { key: "relatorio", label: "Resumo do RDO", multiline: true },
    ],
    body: `🌙 *Dia encerrado — serviço continua*

{{servico}}
📅 {{data}} • 🕒 {{inicio}} às {{fim}}

📋 *RDO do dia*
{{relatorio}}

O serviço segue em andamento e será retomado no próximo dia de trabalho. ⚡`,
  },
  {
    code: EXECUTION_TEMPLATE_CODES.conclusao,
    categoria: CATEGORIA,
    nome: "Serviço concluído (automático)",
    quandoUsar: "Enviado ao grupo quando o técnico finaliza o serviço",
    publico: "equipe",
    vars: [
      { key: "servico", label: "Serviço" },
      { key: "data", label: "Data" },
      { key: "inicio", label: "Início" },
      { key: "fim", label: "Fim" },
      { key: "relatorio", label: "Resumo do RDO", multiline: true },
    ],
    body: `✅ *Serviço concluído*

{{servico}}
📅 {{data}} • 🕒 {{inicio}} às {{fim}}

📋 *RDO final*
{{relatorio}}

Obrigado pelo trabalho, equipe! ⚡`,
  },
  {
    code: EXECUTION_TEMPLATE_CODES.lembrete,
    categoria: CATEGORIA,
    nome: "Lembrete do RDO às 17:30 (automático)",
    quandoUsar: "Enviado ao grupo se o serviço segue aberto às 17:30 sem RDO do dia",
    publico: "equipe",
    vars: [
      { key: "servico", label: "Serviço" },
      { key: "inicio", label: "Hora de início" },
    ],
    body: `⏰ *Lembrete do RDO*

O serviço {{servico}} foi iniciado hoje às {{inicio}} e continua aberto.

Envie o relatório do dia pelo portal da equipe (Encerrar o dia ou Finalizar serviço). ⚡`,
  },
];
