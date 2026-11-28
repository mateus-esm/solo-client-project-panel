import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import {
  suppliersTable,
  projectPurchasesTable,
  documentsTable,
  projectsTable,
  insertSupplierSchema,
  insertPurchaseSchema,
  clientsTable,
  plantsTable,
  servicesTable,
} from "@workspace/db/schema";
import { eq, and, asc, ne } from "drizzle-orm";
import { z } from "zod/v4";
import { sendWhatsApp } from "../../lib/messaging";
import { loadMaterialChain, formatMaterialList } from "../../lib/service-materials";
import { supplierQuotePlantLines } from "../../lib/supplier-quote";
import { ObjectStorageService, ObjectNotFoundError } from "../../lib/objectStorage";

const router: IRouter = Router();
const objectStorage = new ObjectStorageService();
const INVOICE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/jpg"] as const;

function asObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function firstText(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

async function supplierOrderContext(purchaseId: number) {
  const [purchase] = await db
    .select({ purchase: projectPurchasesTable, supplier: suppliersTable, project: projectsTable, client: clientsTable })
    .from(projectPurchasesTable)
    .innerJoin(suppliersTable, eq(projectPurchasesTable.supplierId, suppliersTable.id))
    .innerJoin(projectsTable, eq(projectPurchasesTable.projectId, projectsTable.id))
    .leftJoin(clientsTable, eq(projectsTable.clientId, clientsTable.id))
    .where(eq(projectPurchasesTable.id, purchaseId))
    .limit(1);
  if (!purchase) return null;

  const [plant] = await db.select().from(plantsTable)
    .where(eq(plantsTable.projectId, purchase.project.id)).limit(1);
  const salesPayload = asObject(purchase.project.salesPayload);
  const data = asObject(salesPayload.data);
  const contract = asObject(data.contract);
  const contractFields = asObject(contract.campos);
  const client = purchase.client;

  const address = firstText(
    plant?.enderecoInstalacao,
    contractFields.endereco_instalacao,
    [contractFields.endereco, contractFields.bairro].filter((v) => typeof v === "string" && v.trim()).join(", "),
    client?.address,
  );
  const cityState = [
    firstText(plant?.city, client?.city, purchase.project.city, contractFields.cidade),
    firstText(plant?.state, client?.state, purchase.project.state, contractFields.uf),
  ].filter(Boolean).join(" - ");
  const messageDetails = [
    `*Cliente:* ${purchase.project.clientName}`,
    `*Telefone do cliente:* ${firstText(contractFields.telefone_contrato, client?.phone, purchase.project.clientPhone) ?? "Não informado"}`,
    `*CPF/CNPJ:* ${firstText(contractFields.cpf_cnpj, client?.cpfCnpj) ?? "Não informado"}`,
    `*Endereço de entrega:* ${[address, cityState].filter(Boolean).join(", ") || "Não informado"}`,
    `*Material:* ${purchase.purchase.descricao}`,
    `*Forma de pagamento:* ${firstText(purchase.purchase.formaPagamento, contractFields.forma_pagamento, purchase.project.formaDePagamento) ?? "Não informada"}`,
  ];
  const message = [
    `*Pedido de compra — Solo Energia*`,
    `*Projeto:* ${purchase.project.clientName} (#${purchase.project.id})`,
    `*Fornecedor:* ${purchase.supplier.name}`,
    ...messageDetails,
    `*Valor da compra:* ${purchase.purchase.valor != null ? purchase.purchase.valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "Não informado"}`,
  ].join("\n");
  const quoteValue = purchase.purchase.valorCotacao;
  const quoteMessage = [
    `*Solicitação de cotação — Solo Energia*`,
    `*Projeto:* ${purchase.project.clientName} (#${purchase.project.id})`,
    `*Fornecedor:* ${purchase.supplier.name}`,
    ...messageDetails,
    ...supplierQuotePlantLines(plant),
    quoteValue != null
      ? `*Cotação anterior registrada:* ${quoteValue.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}\nEsse valor ainda está válido? Por favor, confirme ou envie uma cotação atualizada.`
      : `Por favor, envie uma nova cotação para os materiais acima.`,
  ].join("\n");

  return { ...purchase, message, quoteMessage };
}

// ─── Agregação: compras → capex / custo de materiais do projeto ──────────────
// Semântica: um valor manual do projeto (capex/custo de materiais digitado pelo
// admin) é preservado até existir compra efetivada (status != cotacao) na
// categoria. A partir daí a categoria passa a ser dirigida pelas compras: soma
// das efetivadas; se a última efetivada for removida/revertida, volta a null
// (o valor manual anterior já foi sobrescrito e não é recuperável).

async function getEffectivePurchases(projectId: number) {
  return db
    .select({
      categoria: projectPurchasesTable.categoria,
      valor: projectPurchasesTable.valor,
    })
    .from(projectPurchasesTable)
    .where(
      and(
        eq(projectPurchasesTable.projectId, projectId),
        ne(projectPurchasesTable.status, "cotacao"),
      ),
    );
}

/** Tira um snapshot (antes da mutação) de quais categorias têm compras efetivadas. */
export async function snapshotEffectiveCategories(projectId: number): Promise<Set<string>> {
  const rows = await getEffectivePurchases(projectId);
  return new Set(rows.map((r) => r.categoria));
}

export async function recomputeProjectCosts(
  projectId: number,
  affected: string[],
  effectiveBefore: Set<string>,
): Promise<void> {
  if (affected.length === 0) return;
  const purchases = await getEffectivePurchases(projectId);

  const patch: Record<string, number | null> = {};
  for (const cat of affected) {
    const rows = purchases.filter((p) => p.categoria === cat);
    const key = cat === "equipamentos" ? "capex" : cat === "materiais" ? "custoMateriais" : null;
    if (!key) continue;
    if (rows.length > 0) {
      patch[key] = rows.reduce((acc, p) => acc + (p.valor ?? 0), 0);
    } else if (effectiveBefore.has(cat)) {
      // A categoria era dirigida por compras e deixou de ter compras efetivadas.
      patch[key] = null;
    }
    // Sem compras efetivadas antes e depois → valor manual do projeto preservado.
  }
  if (Object.keys(patch).length > 0) {
    await db.update(projectsTable).set(patch).where(eq(projectsTable.id, projectId));
  }
}

// ─── Máquina de estados da compra ─────────────────────────────────────────────
const STATUS_ORDER = ["cotacao", "comprada", "logistica_programada", "recebida"] as const;

/**
 * Valida a transição de status e os campos obrigatórios do novo status.
 * Retorna uma mensagem de erro ou null se ok. `merged` é o registro já com o
 * patch aplicado (campos podem vir do body ou já existirem no registro).
 */
function validateStatusTransition(
  from: string,
  to: string,
  merged: {
    valor: number | null;
    transportadora: string | null;
    dataRecebimento: string | null;
    entregaTipo: string;
  },
): string | null {
  if (from === to) return null;
  const fromIdx = STATUS_ORDER.indexOf(from as (typeof STATUS_ORDER)[number]);
  const toIdx = STATUS_ORDER.indexOf(to as (typeof STATUS_ORDER)[number]);
  if (toIdx === -1) return "Status inválido.";
  // Avanço apenas um passo por vez; retrocesso livre para correções.
  if (toIdx > fromIdx + 1) {
    return `Transição inválida: registre primeiro "${STATUS_ORDER[fromIdx + 1]}".`;
  }
  if (toIdx >= 1 && merged.valor == null) {
    return "Informe o valor da compra para registrá-la.";
  }
  if (toIdx >= 2 && merged.entregaTipo !== "retirada" && !merged.transportadora) {
    return "Informe a transportadora para programar a logística.";
  }
  if (toIdx >= 3 && !merged.dataRecebimento) {
    return "Informe a data de recebimento para confirmar.";
  }
  return null;
}

// ─── Fornecedores ─────────────────────────────────────────────────────────────

router.get("/suppliers", async (req, res) => {
  try {
    const rows = await db.select().from(suppliersTable).orderBy(asc(suppliersTable.name));
    res.json(rows);
  } catch (err) {
    req.log.error({ err }, "Failed to list suppliers");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/suppliers", async (req, res) => {
  try {
    const parsed = insertSupplierSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const [row] = await db.insert(suppliersTable).values(parsed.data).returning();
    res.status(201).json(row);
  } catch (err) {
    req.log.error({ err }, "Failed to create supplier");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.patch("/suppliers/:id", async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const parsed = insertSupplierSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const [row] = await db
      .update(suppliersTable)
      .set(parsed.data)
      .where(eq(suppliersTable.id, id))
      .returning();
    if (!row) {
      res.status(404).json({ message: "Fornecedor não encontrado" });
      return;
    }
    res.json(row);
  } catch (err) {
    req.log.error({ err }, "Failed to update supplier");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.delete("/suppliers/:id", async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const [used] = await db
      .select({ id: projectPurchasesTable.id })
      .from(projectPurchasesTable)
      .where(eq(projectPurchasesTable.supplierId, id))
      .limit(1);
    if (used) {
      res.status(409).json({
        message: "Este fornecedor tem compras registradas e não pode ser removido.",
      });
      return;
    }
    await db.delete(suppliersTable).where(eq(suppliersTable.id, id));
    res.status(204).end();
  } catch (err) {
    req.log.error({ err }, "Failed to delete supplier");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Compras por projeto ──────────────────────────────────────────────────────

router.get("/projects/:id/purchases", async (req, res) => {
  try {
    const projectId = parseInt(String(req.params.id), 10);
    const rows = await db
      .select({
        purchase: projectPurchasesTable,
        supplierName: suppliersTable.name,
        invoice: {
          id: documentsTable.id,
          name: documentsTable.name,
          fileUrl: documentsTable.fileUrl,
          uploadedAt: documentsTable.uploadedAt,
        },
      })
      .from(projectPurchasesTable)
      .leftJoin(suppliersTable, eq(projectPurchasesTable.supplierId, suppliersTable.id))
      .innerJoin(projectsTable, eq(projectPurchasesTable.projectId, projectsTable.id))
      .leftJoin(documentsTable, eq(documentsTable.purchaseId, projectPurchasesTable.id))
      .where(eq(projectPurchasesTable.projectId, projectId))
      .orderBy(asc(projectPurchasesTable.id));
    res.json(rows.map((r) => ({
      ...r.purchase,
      supplierName: r.supplierName ?? "(removido)",
      invoiceDocument: r.invoice?.id ? r.invoice : null,
    })));
  } catch (err) {
    req.log.error({ err }, "Failed to list purchases");
    res.status(500).json({ message: "Internal server error" });
  }
});

const invoiceUploadUrlSchema = z.object({
  name: z.string().trim().min(1).max(240),
  contentType: z.enum(INVOICE_TYPES),
  size: z.number().int().positive().max(10 * 1024 * 1024),
});

router.post("/purchases/:id/invoice/upload-url", async (req, res) => {
  try {
    const id = Number(req.params.id);
    const parsed = invoiceUploadUrlSchema.safeParse(req.body);
    if (!Number.isInteger(id) || id < 1 || !parsed.success) {
      res.status(400).json({ message: "Arquivo de NF inválido. Envie PDF, JPG ou PNG de até 10 MB." });
      return;
    }
    const [purchase] = await db
      .select({ id: projectPurchasesTable.id })
      .from(projectPurchasesTable)
      .where(eq(projectPurchasesTable.id, id))
      .limit(1);
    if (!purchase) {
      res.status(404).json({ message: "Compra não encontrada" });
      return;
    }
    const uploadURL = await objectStorage.getObjectEntityUploadURL();
    const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
    res.json({ uploadURL, objectPath });
  } catch (err) {
    req.log.error({ err }, "Failed to create purchase invoice upload URL");
    res.status(500).json({ message: "Não foi possível preparar o envio da NF" });
  }
});

router.post("/purchases/:id/invoice", async (req, res) => {
  try {
    const id = Number(req.params.id);
    const parsed = z.object({
      objectPath: z.string().regex(/^\/objects\/uploads\/[a-f0-9-]+$/i),
      name: z.string().trim().min(1).max(180),
    }).safeParse(req.body);
    if (!Number.isInteger(id) || id < 1 || !parsed.success) {
      res.status(400).json({ message: "Dados do arquivo inválidos" });
      return;
    }
    const [purchase] = await db
      .select()
      .from(projectPurchasesTable)
      .where(eq(projectPurchasesTable.id, id))
      .limit(1);
    if (!purchase) {
      res.status(404).json({ message: "Compra não encontrada" });
      return;
    }

    try {
      await objectStorage.getObjectEntityFile(parsed.data.objectPath);
    } catch (err) {
      if (err instanceof ObjectNotFoundError) {
        res.status(400).json({ message: "O arquivo ainda não chegou ao armazenamento. Tente enviar novamente." });
        return;
      }
      throw err;
    }

    const [existing] = await db
      .select()
      .from(documentsTable)
      .where(eq(documentsTable.purchaseId, id))
      .limit(1);
    const values = {
      projectId: purchase.projectId,
      purchaseId: id,
      name: "Nota Fiscal do Produto",
      type: "available_download",
      category: "intra_projeto",
      displayCategory: "fiscal",
      required: false,
      description: `Nota fiscal dos equipamentos — compra: ${purchase.descricao} — arquivo: ${parsed.data.name}`,
      fileUrl: `/api/storage${parsed.data.objectPath}`,
      objectPath: parsed.data.objectPath,
      uploadedAt: new Date(),
    };
    const [document] = existing
      ? await db.update(documentsTable).set({ ...values, createdAt: existing.createdAt }).where(eq(documentsTable.id, existing.id)).returning()
      : await db.insert(documentsTable).values(values).returning();

    if (existing?.objectPath && existing.objectPath !== parsed.data.objectPath) {
      try {
        const oldFile = await objectStorage.getObjectEntityFile(existing.objectPath);
        await oldFile.delete();
      } catch (err) {
        req.log.warn({ err, documentId: existing.id }, "Could not remove replaced purchase invoice object");
      }
    }
    res.status(existing ? 200 : 201).json({
      id: document.id,
      name: document.name,
      fileUrl: document.fileUrl,
      uploadedAt: document.uploadedAt?.toISOString() ?? null,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to link purchase invoice to client documents");
    res.status(500).json({ message: "Não foi possível vincular a NF à compra" });
  }
});

router.post("/projects/:id/purchases", async (req, res) => {
  try {
    const projectId = parseInt(String(req.params.id), 10);
    const [project] = await db
      .select({ id: projectsTable.id })
      .from(projectsTable)
      .where(eq(projectsTable.id, projectId));
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }
    const parsed = insertPurchaseSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const [supplier] = await db
      .select()
      .from(suppliersTable)
      .where(eq(suppliersTable.id, parsed.data.supplierId));
    if (!supplier) {
      res.status(400).json({ message: "Fornecedor não encontrado" });
      return;
    }
    const effectiveBefore = await snapshotEffectiveCategories(projectId);
    // Toda compra nasce como cotação; avanços passam pela máquina de estados no PATCH.
    const [row] = await db
      .insert(projectPurchasesTable)
      .values({ ...parsed.data, valorCotacao: parsed.data.valorCotacao ?? null, status: "cotacao", projectId, categoria: supplier.tipo })
      .returning();
    await recomputeProjectCosts(projectId, [supplier.tipo], effectiveBefore);
    res.status(201).json({ ...row, supplierName: supplier.name });
  } catch (err) {
    req.log.error({ err }, "Failed to create purchase");
    res.status(500).json({ message: "Internal server error" });
  }
});

const purchasePatchSchema = insertPurchaseSchema.partial().extend({
  supplierId: z.number().optional(),
});

router.patch("/purchases/:id", async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const parsed = purchasePatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const [current] = await db
      .select()
      .from(projectPurchasesTable)
      .where(eq(projectPurchasesTable.id, id));
    if (!current) {
      res.status(404).json({ message: "Compra não encontrada" });
      return;
    }
    const patch: Record<string, unknown> = { ...parsed.data };
    if (parsed.data.supplierId !== undefined && parsed.data.supplierId !== current.supplierId) {
      const [supplier] = await db
        .select()
        .from(suppliersTable)
        .where(eq(suppliersTable.id, parsed.data.supplierId));
      if (!supplier) {
        res.status(400).json({ message: "Fornecedor não encontrado" });
        return;
      }
      patch.categoria = supplier.tipo;
    }
    if (parsed.data.status !== undefined) {
      const merged = {
        valor: parsed.data.valor !== undefined ? parsed.data.valor : current.valor,
        transportadora:
          parsed.data.transportadora !== undefined
            ? parsed.data.transportadora
            : current.transportadora,
        dataRecebimento:
          parsed.data.dataRecebimento !== undefined
            ? parsed.data.dataRecebimento
            : current.dataRecebimento,
        entregaTipo: parsed.data.entregaTipo ?? current.entregaTipo,
      };
      const transitionError = validateStatusTransition(current.status, parsed.data.status, merged);
      if (transitionError) {
        res.status(409).json({ message: transitionError });
        return;
      }
    }
    const effectiveBefore = await snapshotEffectiveCategories(current.projectId);
    const [row] = await db
      .update(projectPurchasesTable)
      .set(patch)
      .where(eq(projectPurchasesTable.id, id))
      .returning();
    const affected = [current.categoria];
    if (patch.categoria && patch.categoria !== current.categoria) {
      affected.push(patch.categoria as string);
    }
    await recomputeProjectCosts(current.projectId, affected, effectiveBefore);
    res.json(row);
  } catch (err) {
    req.log.error({ err }, "Failed to update purchase");
    res.status(500).json({ message: "Internal server error" });
  }
});

// Cria a cotação a partir da lista de materiais da Visita Técnica ligada ao
// serviço de execução (aceita o id da visita ou o do serviço de execução).
const quotationFromVisitSchema = z.object({
  supplierId: z.number().int(),
  valorCotacao: z.number().nonnegative().nullish(),
  entregaTipo: z.enum(["entrega", "retirada"]).optional(),
});

router.post("/services/:id/materials/quotation", async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const parsed = quotationFromVisitSchema.safeParse(req.body);
    if (isNaN(id) || !parsed.success) {
      res.status(400).json({ message: "Dados inválidos" });
      return;
    }
    const chain = await loadMaterialChain(id);
    if (!chain || !chain.executionServiceId) {
      res.status(404).json({ message: "Este serviço não tem visita técnica vinculada" });
      return;
    }
    if (!chain.steps[0].done) {
      res.status(409).json({ message: "Conclua a visita técnica antes de cotar os materiais." });
      return;
    }
    if (chain.items.length === 0) {
      res.status(409).json({ message: "A visita não registrou a lista de materiais." });
      return;
    }
    if (chain.purchases.length > 0) {
      res.status(409).json({ message: "A lista de materiais já virou cotação." });
      return;
    }
    const [exec] = await db
      .select({ projectId: servicesTable.projectId })
      .from(servicesTable)
      .where(eq(servicesTable.id, chain.executionServiceId));
    if (!exec?.projectId) {
      res.status(409).json({ message: "O serviço de execução não tem projeto vinculado." });
      return;
    }
    const [supplier] = await db.select().from(suppliersTable).where(eq(suppliersTable.id, parsed.data.supplierId));
    if (!supplier) {
      res.status(400).json({ message: "Fornecedor não encontrado" });
      return;
    }
    const effectiveBefore = await snapshotEffectiveCategories(exec.projectId);
    const [row] = await db
      .insert(projectPurchasesTable)
      .values({
        projectId: exec.projectId,
        supplierId: supplier.id,
        categoria: supplier.tipo,
        descricao: `Materiais da visita técnica: ${formatMaterialList(chain.items)}`.slice(0, 2000),
        status: "cotacao",
        valorCotacao: parsed.data.valorCotacao ?? null,
        serviceId: chain.executionServiceId,
        entregaTipo: parsed.data.entregaTipo ?? "entrega",
      })
      .returning();
    await recomputeProjectCosts(exec.projectId, [supplier.tipo], effectiveBefore);
    res.status(201).json({ ...row, supplierName: supplier.name });
  } catch (err) {
    req.log.error({ err }, "Failed to create quotation from visit materials");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/purchases/:id/supplier-order-preview", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      res.status(400).json({ message: "ID da compra inválido" });
      return;
    }
    const context = await supplierOrderContext(id);
    if (!context) {
      res.status(404).json({ message: "Compra não encontrada" });
      return;
    }
    const mode = req.query.mode === "quote" ? "quote" : "order";
    res.json({
      mode,
      supplierName: context.supplier.name,
      supplierPhone: context.supplier.telefone,
      message: mode === "quote" ? context.quoteMessage : context.message,
      notifiedAt: context.purchase.supplierNotifiedAt,
      quoteRequestedAt: context.purchase.supplierQuoteRequestedAt,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to build supplier purchase preview");
    res.status(500).json({ message: "Não foi possível preparar a mensagem ao fornecedor" });
  }
});

router.post("/purchases/:id/notify-supplier", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      res.status(400).json({ message: "ID da compra inválido" });
      return;
    }
    const context = await supplierOrderContext(id);
    if (!context) {
      res.status(404).json({ message: "Compra não encontrada" });
      return;
    }
    const request = z.object({
      mode: z.enum(["quote", "order"]).optional(),
      message: z.string().trim().min(1).max(8000).optional(),
    }).safeParse(req.body);
    if (!request.success) {
      res.status(400).json({ message: "Mensagem inválida" });
      return;
    }
    const mode = request.data.mode ?? "order";
    if (mode === "quote" && context.purchase.status !== "cotacao") {
      res.status(409).json({ message: "A solicitação de cotação só pode ser enviada enquanto estiver em cotação" });
      return;
    }
    if (mode === "order" && context.purchase.status !== "comprada") {
      res.status(409).json({ message: "Registre a compra antes de avisar o fornecedor" });
      return;
    }
    if (mode === "order" && context.purchase.supplierNotifiedAt) {
      res.json({ sent: true, alreadySent: true, notifiedAt: context.purchase.supplierNotifiedAt });
      return;
    }
    if (!context.supplier.telefone?.trim()) {
      res.status(400).json({ message: "Cadastre o telefone/WhatsApp do fornecedor primeiro" });
      return;
    }
    const message = mode === "quote"
      ? request.data.message ?? context.quoteMessage
      : context.message;
    const result = await sendWhatsApp(context.supplier.telefone, message);
    if (!result.ok) {
      res.status(502).json({ message: `WhatsApp não confirmou o envio: ${result.error}` });
      return;
    }
    const sentAt = new Date();
    const [updated] = await db.update(projectPurchasesTable)
      .set(mode === "quote" ? { supplierQuoteRequestedAt: sentAt } : { supplierNotifiedAt: sentAt })
      .where(eq(projectPurchasesTable.id, id))
      .returning({
        supplierNotifiedAt: projectPurchasesTable.supplierNotifiedAt,
        supplierQuoteRequestedAt: projectPurchasesTable.supplierQuoteRequestedAt,
      });
    res.json({
      sent: true,
      alreadySent: false,
      notifiedAt: updated.supplierNotifiedAt,
      quoteRequestedAt: updated.supplierQuoteRequestedAt,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to notify supplier about purchase");
    res.status(500).json({ message: "Falha ao avisar o fornecedor" });
  }
});

router.delete("/purchases/:id", async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const [current] = await db
      .select()
      .from(projectPurchasesTable)
      .where(eq(projectPurchasesTable.id, id));
    if (!current) {
      res.status(404).json({ message: "Compra não encontrada" });
      return;
    }
    const effectiveBefore = await snapshotEffectiveCategories(current.projectId);
    await db.transaction(async (tx) => {
      // Keep the NF visible in the client portal even if an admin removes its
      // purchase record; only clear the optional purchase association.
      await tx.update(documentsTable)
        .set({ purchaseId: null })
        .where(eq(documentsTable.purchaseId, id));
      await tx.delete(projectPurchasesTable).where(eq(projectPurchasesTable.id, id));
    });
    await recomputeProjectCosts(current.projectId, [current.categoria], effectiveBefore);
    res.status(204).end();
  } catch (err) {
    req.log.error({ err }, "Failed to delete purchase");
    res.status(500).json({ message: "Internal server error" });
  }
});

export default router;
