/**
 * Opt-in real database/HTTP regression test. Uses only synthetic fixtures, never
 * sends messages, and removes its records. Run after applying migrations:
 * RUN_PROFILE_DEFAULTS_DB_TESTS=1 pnpm --filter @workspace/api-server test -- src/lib/__tests__/profile-defaults.integration.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "@workspace/db";
import {
  installerAccountsTable, installerSessionsTable, homologacaoTechniciansTable,
  homologacaoSessionsTable, projectsTable, servicesTable, whatsappGroupsTable,
  homologacaoProcessosTable, projectChecklistItemsTable, documentsTable,
  notificationsTable, homologacaoProjectContractsTable, whatsappSendsTable,
} from "@workspace/db/schema";
import { eq, inArray } from "drizzle-orm";
import express from "express";
import cookieParser from "cookie-parser";
import internalRouter from "../../routes/internal";
import homologacaoRouter from "../../routes/homologacao";
import installerRouter from "../../routes/installer";
import { createAdminSession, deleteAdminSession } from "../adminAuth";
import { createHomologacaoSession } from "../homologacaoAuth";
import { createInstallerSession } from "../installerAuth";
import { logger } from "../logger";

const whatsapp = vi.hoisted(() => ({
  sendText: vi.fn(async (..._args: unknown[]) => ({ ok: true, data: {} })),
  sendMedia: vi.fn(async (..._args: unknown[]) => ({ ok: true, data: {} })),
  sendButtons: vi.fn(async (..._args: unknown[]) => ({ ok: true, data: {} })),
}));
vi.mock("../whatsmiau", async (importOriginal) => ({
  ...await importOriginal<typeof import("../whatsmiau")>(),
  isWhatsAppConfigured: () => true,
  ...whatsapp,
}));

describe.skipIf(process.env.RUN_PROFILE_DEFAULTS_DB_TESTS !== "1")("saved profile defaults through authenticated HTTP and PostgreSQL", () => {
  const app = express();
  let server: ReturnType<typeof app.listen>;
  let base: string;
  let adminToken: string;
  const suffix = randomUUID();
  const installers: number[] = [];
  const technicians: number[] = [];
  const projects: number[] = [];
  const services: number[] = [];
  let lastError = "";
  let errorSpy: ReturnType<typeof vi.spyOn>;
  const defaults = {
    formaPagamento: "PIX mensal", pixKey: "synthetic-payment-key", bankDetails: "Synthetic bank account",
    contactEmail: `contact-${suffix}@example.test`,
    whatsappGroupJid: "100000000000001@g.us", whatsappGroupName: "Synthetic team group",
  };

  async function request(path: string, method = "GET", body?: unknown, cookie?: string) {
    return fetch(`${base}${path}`, {
      method,
      headers: { "Content-Type": "application/json", Cookie: cookie ?? `solo_admin_session=${adminToken}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }
  async function ok(path: string, method = "GET", body?: unknown, cookie?: string): Promise<any> {
    const response = await request(path, method, body, cookie);
    const data = await response.json();
    expect(response.status, `${path}: ${JSON.stringify(data)} ${lastError}`).toBeLessThan(300);
    return data;
  }

  beforeAll(async () => {
    errorSpy = vi.spyOn(logger, "error").mockImplementation((...args: unknown[]) => {
      const error = (args[0] as { err?: { message?: string; cause?: { message?: string } } })?.err;
      lastError = error?.cause?.message ?? error?.message ?? "Unknown request error";
    });
    app.use(express.json(), cookieParser(), (req, _res, next) => {
      req.log = logger;
      next();
    });
    app.use("/api/internal", internalRouter);
    app.use("/api", homologacaoRouter, installerRouter);
    adminToken = await createAdminSession();
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No test port");
    base = `http://127.0.0.1:${address.port}/api`;
  });

  afterAll(async () => {
    // Never touch records not created by this suite.
    const savedProjects = await db.select({ id: projectsTable.id }).from(projectsTable)
      .where(eq(projectsTable.clientEmail, `client-${suffix}@example.test`));
    for (const row of savedProjects) if (!projects.includes(row.id)) projects.push(row.id);
    if (projects.length) {
      for (const table of [whatsappGroupsTable, whatsappSendsTable, homologacaoProcessosTable, projectChecklistItemsTable,
        documentsTable, notificationsTable, homologacaoProjectContractsTable]) {
        await db.delete(table).where(inArray(table.projectId, projects));
      }
    }
    if (services.length) await db.delete(servicesTable).where(inArray(servicesTable.id, services));
    if (projects.length) await db.delete(projectsTable).where(inArray(projectsTable.id, projects));
    if (installers.length) {
      await db.delete(installerSessionsTable).where(inArray(installerSessionsTable.accountId, installers));
      await db.delete(installerAccountsTable).where(inArray(installerAccountsTable.id, installers));
    }
    if (technicians.length) {
      await db.delete(homologacaoSessionsTable).where(inArray(homologacaoSessionsTable.technicianId, technicians));
      await db.delete(homologacaoTechniciansTable).where(inArray(homologacaoTechniciansTable.id, technicians));
    }
    if (adminToken) await deleteAdminSession(adminToken);
    errorSpy?.mockRestore();
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("creates, edits, reloads, applies and protects defaults for both account types", async () => {
    const installer = await ok("/internal/installers", "POST", {
      name: "Synthetic installer", teamName: `Test team ${suffix}`, email: `installer-${suffix}@example.test`,
      password: randomUUID(), responsavelTelefone: "5585999990000", ...defaults,
    });
    installers.push(installer.id);
    const tech = await ok("/internal/technicians", "POST", {
      name: "Synthetic technician", email: `tech-${suffix}@example.test`,
      password: randomUUID(), phone: "5585999990000", ...defaults,
    });
    technicians.push(tech.id);
    for (const [type, id] of [["installers", installer.id], ["technicians", tech.id]] as const) {
      expect(await ok(`/internal/${type}/${id}`, "PATCH", { bankDetails: "Updated synthetic bank" }))
        .toMatchObject({ ...defaults, bankDetails: "Updated synthetic bank" });
      const rows = await ok(`/internal/${type}`);
      const row = rows.find((item: { id: number }) => item.id === id);
      expect(row).toMatchObject({ bankDetails: "Updated synthetic bank", contactEmail: defaults.contactEmail });
      expect(row).not.toHaveProperty("passwordHash");
      expect((await request(`/internal/${type}`, "GET", undefined, "")).status).toBe(401);
    }
    const project = await ok("/internal/projects", "POST", {
      clientName: "Synthetic project", clientEmail: `client-${suffix}@example.test`,
      systemPower: 0, statusStep: 1, completionPercent: 0,
      homologacaoTechnicianId: tech.id,
    });
    projects.push(project.id);
    expect(project).toMatchObject({
      homologacaoFormaPagamento: defaults.formaPagamento, homologacaoPix: defaults.pixKey,
      homologacaoBankDetails: "Updated synthetic bank", homologacaoContactEmail: defaults.contactEmail,
      homologacaoPhone: "5585999990000",
    });
    const service = await ok("/internal/services", "POST", {
      name: "Synthetic service", projectId: project.id, equipeExecucao: installer.teamName,
    });
    services.push(service.id);
    expect(service).toMatchObject({
      formaPagamento: defaults.formaPagamento, pixConta: defaults.pixKey,
      bankDetails: "Updated synthetic bank", contactEmail: defaults.contactEmail, contactPhone: "5585999990000",
    });
    expect((await db.select().from(whatsappGroupsTable).where(eq(whatsappGroupsTable.projectId, project.id)))
      .map((row) => [row.kind, row.jid])).toEqual(expect.arrayContaining([
        ["instalacao", defaults.whatsappGroupJid], ["homologacao", defaults.whatsappGroupJid],
      ]));

    // Existing/edited project values and groups survive unassignment/reassignment.
    await ok(`/internal/projects/${project.id}`, "PATCH", { homologacaoPix: "Project-specific PIX", homologacaoTechnicianId: null });
    await ok(`/internal/technicians/${tech.id}`, "PATCH", { pixKey: "Changed profile PIX", whatsappGroupJid: "100000000000002@g.us" });
    const reassigned = await ok(`/internal/projects/${project.id}`, "PATCH", { homologacaoTechnicianId: tech.id });
    expect(reassigned.homologacaoPix).toBe("Project-specific PIX");
    await ok(`/internal/services/${service.id}`, "PATCH", { pixConta: "Project-specific installer PIX", equipeExecucao: null });
    await ok(`/internal/installers/${installer.id}`, "PATCH", { pixKey: "Changed installer PIX" });
    const assigned = await ok(`/internal/services/${service.id}`, "PATCH", { equipeExecucao: installer.teamName });
    expect(assigned.pixConta).toBe("Project-specific installer PIX");
    expect((await ok(`/internal/services/${service.id}`)).bankDetails).toBe("Updated synthetic bank");
    expect((await ok(`/internal/whatsapp/${project.id}/grupos`)).every(
      (group: { jid: string }) => group.jid === defaults.whatsappGroupJid,
    )).toBe(true);

    const techCookie = `solo_homologacao_session=${await createHomologacaoSession(tech.id)}`;
    const installerCookie = `solo_installer_session=${await createInstallerSession(installer.id)}`;
    const finance = await ok("/homologacao/financeiro?period=all", "GET", undefined, techCookie);
    expect(finance.paymentDetails).toEqual({
      formaPagamento: defaults.formaPagamento, pixKey: "Changed profile PIX", bankDetails: "Updated synthetic bank",
    });
    const techDetail = await ok(`/homologacao/projects/${project.id}`, "GET", undefined, techCookie);
    for (const field of ["homologacaoPix", "homologacaoBankDetails", "homologacaoContactEmail", "homologacaoPhone"]) {
      expect(techDetail.project).not.toHaveProperty(field);
    }
    const installerDetail = await ok(`/installer/services/${service.id}`, "GET", undefined, installerCookie);
    expect(JSON.stringify(installerDetail)).not.toContain("Project-specific installer PIX");
    expect(installerDetail).not.toHaveProperty("bankDetails");
    expect(installerDetail).not.toHaveProperty("contactEmail");
    expect((await request("/internal/installers", "GET", undefined, installerCookie)).status).toBe(401);
    expect((await request("/internal/technicians", "GET", undefined, techCookie)).status).toBe(401);
    expect((await request(`/internal/technicians/${tech.id}`, "PATCH", { pixKey: "unauthorized" }, techCookie)).status).toBe(401);

    // Preview and all send branches must use the same project-specific phone,
    // even if the assigned technician has no phone on their profile.
    const overridePhone = "5585999990001";
    await ok(`/internal/projects/${project.id}`, "PATCH", { homologacaoPhone: overridePhone });
    for (const phone of ["5585999990000", null]) {
      await ok(`/internal/technicians/${tech.id}`, "PATCH", { phone });
      const context = await ok(`/internal/whatsapp/${project.id}/contexto`);
      const destination = context.destinos.find((d: { id: string }) => d.id === "privado:homologacao");
      expect(destination.jid).toBe(overridePhone);
      whatsapp.sendText.mockClear();
      await ok(`/internal/whatsapp/${project.id}/enviar`, "POST", {
        destinoId: "privado:homologacao", texto: "Synthetic text",
      });
      expect(whatsapp.sendText).toHaveBeenCalledWith(destination.jid, "Synthetic text");
      whatsapp.sendMedia.mockClear();
      whatsapp.sendButtons.mockClear();
      await ok(`/internal/whatsapp/${project.id}/enviar`, "POST", {
        destinoId: "privado:homologacao", texto: "Synthetic attachment",
        attachmentUrl: "https://example.test/synthetic.pdf", attachmentName: "synthetic.pdf",
        actions: [{ kind: "reply", label: "Confirmar", value: "synthetic" }],
      });
      expect(whatsapp.sendMedia.mock.calls[0]?.[0]).toBe(destination.jid);
      expect(whatsapp.sendButtons.mock.calls[0]?.[0]).toBe(destination.jid);
    }

    // The profile's own payment panel never returns someone else's account.
    const blankTech = await ok("/internal/technicians", "POST", {
      name: "Synthetic blank technician", email: `blank-${suffix}@example.test`, password: randomUUID(),
    });
    technicians.push(blankTech.id);
    const blankFinance = await ok("/homologacao/financeiro?period=all", "GET", undefined,
      `solo_homologacao_session=${await createHomologacaoSession(blankTech.id)}`);
    expect(blankFinance.paymentDetails).toEqual({ formaPagamento: null, pixKey: null, bankDetails: null });
    expect(blankFinance.projects).toEqual([]);

    // Assignment after contract signing must also apply defaults, not just the
    // legacy/admin direct-assignment endpoints.
    const proposal = await ok("/internal/services", "POST", {
      name: "Synthetic proposal", projectId: project.id, formaPagamento: "Outdated service terms",
    });
    services.push(proposal.id);
    await db.update(servicesTable).set({
      propostaEquipe: installer.teamName, propostaEquipeContaId: installer.id,
      propostaStatus: "aceita", propostaValor: 100, propostaFormaPagamento: "PIX do contrato",
      contratoConteudo: "Synthetic contract without private payment details", contratoVersao: 1,
    }).where(eq(servicesTable.id, proposal.id));
    const signed = await ok(`/installer/services/${proposal.id}/contract/sign`, "POST", {
      fullName: "Synthetic Installer", cpf: "52998224725", confirm: true,
    }, installerCookie);
    expect(signed).toMatchObject({ propostaStatus: "assinada", equipeExecucao: installer.teamName });
    expect(signed).not.toHaveProperty("bankDetails");
    const savedProposal = await ok(`/internal/services/${proposal.id}`);
    expect(savedProposal).toMatchObject({
      pixConta: "Changed installer PIX", bankDetails: "Updated synthetic bank",
      formaPagamento: "PIX do contrato",
    });

    const blankInstaller = await ok("/internal/installers", "POST", {
      name: "Synthetic blank installer", teamName: `Blank team ${suffix}`,
      email: `blank-installer-${suffix}@example.test`, password: randomUUID(),
    });
    installers.push(blankInstaller.id);
    const blankService = await ok("/internal/services", "POST", {
      name: "Synthetic blank service", projectId: project.id, equipeExecucao: blankInstaller.teamName,
    });
    services.push(blankService.id);
    expect(blankService).toMatchObject({ formaPagamento: null, pixConta: null, bankDetails: null });

    const [checklist] = await db.insert(projectChecklistItemsTable).values({
      projectId: project.id, label: "Synthetic team assignment", kind: "service",
      stage: "onboarding", checklistSlug: "synthetic-assignment",
    }).returning();
    const checklistAssignment = await ok(`/internal/checklist/${checklist.id}/assign-service`, "POST", {
      equipeExecucao: installer.teamName, notify: false,
    });
    services.push(checklistAssignment.service.id);
    expect(checklistAssignment.service).toMatchObject({
      pixConta: "Changed installer PIX", bankDetails: "Updated synthetic bank",
    });
  }, 30000);

  it("delivers service proposals to the team group and notifies CRM for all decisions", async () => {
    const installer = await ok("/internal/installers", "POST", {
      name: "Synthetic proposal installer",
      teamName: `Proposal team ${suffix}`,
      email: `proposal-installer-${suffix}@example.test`,
      password: randomUUID(),
      ...defaults,
    });
    installers.push(installer.id);
    const project = await ok("/internal/projects", "POST", {
      clientName: "Synthetic proposal client",
      clientEmail: `proposal-client-${suffix}@example.test`,
      systemPower: 0,
      statusStep: 1,
      completionPercent: 0,
    });
    projects.push(project.id);
    const installerCookie = `solo_installer_session=${await createInstallerSession(installer.id)}`;
    const previousPortalUrl = process.env.PORTAL_URL;
    const previousManagerPhones = process.env.WHATSAPP_ADMIN_PHONES;
    process.env.PORTAL_URL = "https://portal.example.test";
    process.env.WHATSAPP_ADMIN_PHONES = "5585999991001:CRM";
    whatsapp.sendText.mockClear();

    const cases = [
      { decision: "aceitar", status: "aceita" },
      { decision: "recusar", status: "recusada" },
      { decision: "solicitar_mudanca_data", status: "ajuste_data_solicitado", requestedDate: "2026-12-20" },
    ] as const;

    try {
      for (const [index, scenario] of cases.entries()) {
        const service = await ok("/internal/services", "POST", {
          name: `Synthetic proposal ${index + 1}`,
          projectId: project.id,
          equipeExecucao: installer.teamName,
          dataExecucao: "2026-12-18T13:00:00.000Z",
        });
        services.push(service.id);

        const sendResponse = await request(`/internal/services/${service.id}/proposal/send`, "POST", {
          teamName: installer.teamName,
          scope: "Executar o serviço conforme o escopo aprovado.",
          agreedValue: 850,
          paymentMethod: "PIX",
          paymentConditions: "Após a conclusão",
          contractTerms: "A equipe executará o serviço e manterá os registros atualizados.",
        });
        const sendResult = await sendResponse.json() as { proposalNotificationSent?: boolean };
        expect(sendResponse.status, JSON.stringify(sendResult)).toBe(200);
        expect(sendResult.proposalNotificationSent).toBe(true);
        expect(whatsapp.sendText).toHaveBeenLastCalledWith(
          defaults.whatsappGroupJid,
          expect.stringContaining(`https://portal.example.test/installer/services/${service.id}`),
        );

        const responseBody = scenario.decision === "solicitar_mudanca_data"
          ? { decision: scenario.decision, requestedDate: scenario.requestedDate }
          : { decision: scenario.decision };
        const decisionResponse = await request(
          `/installer/services/${service.id}/proposal/respond`,
          "POST",
          responseBody,
          installerCookie,
        );
        const decisionResult = await decisionResponse.json() as {
          propostaStatus?: string;
          managerNotificationSent?: boolean;
        };
        expect(decisionResponse.status, JSON.stringify(decisionResult)).toBe(200);
        expect(decisionResult.propostaStatus).toBe(scenario.status);
        expect(decisionResult.managerNotificationSent).toBe(true);
        expect(whatsapp.sendText).toHaveBeenLastCalledWith(
          "5585999991001",
          expect.stringContaining(scenario.status === "ajuste_data_solicitado" ? "20/12/2026" : "Synthetic proposal"),
        );
      }

      const saved = await db.select({
        propostaStatus: servicesTable.propostaStatus,
        propostaDataSolicitada: servicesTable.propostaDataSolicitada,
      }).from(servicesTable).where(inArray(servicesTable.id, services));
      expect(saved).toEqual(expect.arrayContaining([
        expect.objectContaining({ propostaStatus: "aceita", propostaDataSolicitada: null }),
        expect.objectContaining({ propostaStatus: "recusada", propostaDataSolicitada: null }),
        expect.objectContaining({ propostaStatus: "ajuste_data_solicitado", propostaDataSolicitada: "2026-12-20" }),
      ]));
    } finally {
      if (previousPortalUrl === undefined) delete process.env.PORTAL_URL;
      else process.env.PORTAL_URL = previousPortalUrl;
      if (previousManagerPhones === undefined) delete process.env.WHATSAPP_ADMIN_PHONES;
      else process.env.WHATSAPP_ADMIN_PHONES = previousManagerPhones;
    }
  }, 30000);
});
