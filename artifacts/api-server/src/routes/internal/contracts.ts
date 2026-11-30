import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { contractTemplatesTable } from "@workspace/db/schema";
import { eq, sql } from "drizzle-orm";
import { z } from "zod/v4";
import { listContractTemplates } from "../../lib/contract-template-store";
import {
  CONTRACT_TEMPLATE_DEFINITIONS,
  renderContractTemplate,
  validateContractTemplateBody,
} from "../../lib/service-proposal";

const router: IRouter = Router();
const exampleValues: Record<string, Record<string, string>> = {
  service_installation: {
    contract_version: "1 (modelo 1)",
    service_name: "Instalação residencial",
    service_type: "INSTALAÇÃO DE USINA",
    project_summary: "Ana Souza · Projeto #204",
    team_name: "Equipe Solar",
    address: "Rua das Palmeiras, 10 — Fortaleza/CE",
    scope: "Instalação e comissionamento do sistema fotovoltaico.",
    agreed_value: "R$ 8.200,00",
    payment_method: "PIX",
    payment_conditions: "Pagamento após conclusão e envio das evidências.",
    obligations: "- Executar conforme o escopo aprovado.\n- Registrar a execução no portal.",
    specific_terms: "Utilizar o portal e registrar todas as evidências do serviço.",
    acceptance: "Ao assinar, a equipe confirma que leu e aceita este texto.",
  },
  service_general: {
    contract_version: "1 (modelo 1)",
    service_name: "Manutenção preventiva",
    service_type: "MANUTENÇÃO",
    project_summary: "Ana Souza · Projeto #204",
    team_name: "Equipe Solar",
    address: "Rua das Palmeiras, 10 — Fortaleza/CE",
    scope: "Inspeção e manutenção preventiva dos equipamentos descritos.",
    agreed_value: "R$ 1.200,00",
    payment_method: "PIX",
    payment_conditions: "Pagamento após a entrega do relatório.",
    obligations: "- Executar conforme o escopo aprovado.\n- Registrar a execução no portal.",
    specific_terms: "Comunicar qualquer item que exija serviço adicional.",
    acceptance: "Ao assinar, a equipe confirma que leu e aceita este texto.",
  },
  homologation: {
    contract_version: "1 (modelo 1)",
    project_summary: "Ana Souza · Projeto #204",
    technician_name: "Técnico Exemplo",
    location: "Fortaleza/CE",
    agreed_value: "R$ 750,00",
    payment_method: "PIX",
    pix_details: "Chave cadastrada pela administração",
    service_description: "Acompanhar as etapas de homologação junto à concessionária e registrar atualizações no portal.",
    portal_terms: "Acessar com conta própria, manter os dados atualizados e usar os arquivos somente para este serviço.",
    acceptance: "Ao assinar, o técnico confirma que leu e aceita este termo para o projeto identificado.",
  },
};

router.get("/contracts/templates", async (req, res) => {
  try {
    res.json({ templates: await listContractTemplates() });
  } catch (err) {
    req.log.error({ err }, "Failed to list contract templates");
    res.status(500).json({ message: "Não foi possível carregar os modelos de contrato." });
  }
});

router.put("/contracts/templates/:code", async (req, res) => {
  try {
    const code = String(req.params.code);
    const definition = CONTRACT_TEMPLATE_DEFINITIONS.find((item) => item.code === code);
    const parsed = z.object({ body: z.string().min(1).max(30000) }).safeParse(req.body);
    if (!definition || !parsed.success) {
      res.status(400).json({ message: "Modelo ou texto inválido." });
      return;
    }
    const errors = validateContractTemplateBody(code, parsed.data.body);
    if (errors.length) {
      res.status(400).json({ message: errors.join(" ") });
      return;
    }
    const [template] = await db
      .update(contractTemplatesTable)
      .set({
        body: parsed.data.body,
        version: sql`${contractTemplatesTable.version} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(contractTemplatesTable.code, code))
      .returning();
    if (!template) {
      res.status(404).json({ message: "Modelo de contrato não encontrado." });
      return;
    }
    res.json(template);
  } catch (err) {
    req.log.error({ err }, "Failed to save contract template");
    res.status(500).json({ message: "Não foi possível salvar o modelo de contrato." });
  }
});

router.post("/contracts/templates/:code/preview", async (req, res) => {
  try {
    const code = String(req.params.code);
    const definition = CONTRACT_TEMPLATE_DEFINITIONS.find((item) => item.code === code);
    const parsed = z.object({ body: z.string().max(30000).optional() }).safeParse(req.body);
    if (!definition || !parsed.success) {
      res.status(400).json({ message: "Modelo ou texto inválido." });
      return;
    }
    const body = parsed.data.body ?? definition.body;
    const errors = validateContractTemplateBody(code, body);
    if (errors.length) {
      res.status(400).json({ message: errors.join(" ") });
      return;
    }
    res.json({ preview: renderContractTemplate(code, body, exampleValues[code]) });
  } catch (err) {
    req.log.error({ err }, "Failed to preview contract template");
    res.status(400).json({ message: err instanceof Error ? err.message : "Não foi possível gerar a prévia." });
  }
});

export default router;
