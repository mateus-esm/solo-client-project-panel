import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../whatsmiau", async (orig) => ({
  ...(await orig<typeof import("../whatsmiau")>()),
  sendText: vi.fn(async () => ({ ok: true, data: {} })),
}));

import { db } from "@workspace/db";
import {
  projectsTable,
  servicesTable,
  serviceWorkSessionsTable,
  whatsappGroupsTable,
  whatsappSendsTable,
} from "@workspace/db/schema";
import { eq } from "drizzle-orm";
import { sendText } from "../whatsmiau";
import {
  formatRdoSummary,
  reminderCutoff,
  rdoSchema,
  runRdoReminders,
  spDateString,
  spTimeString,
} from "../execution";

describe("tempo em America/Sao_Paulo", () => {
  it("usa o dia e a hora de São Paulo, não UTC", () => {
    const d = new Date("2026-03-10T01:30:00Z"); // 22:30 do dia 9 em SP
    expect(spDateString(d)).toBe("2026-03-09");
    expect(spTimeString(d)).toBe("22:30");
  });
  it("lembrete vale a partir das 17:30 de SP (20:30 UTC)", () => {
    expect(reminderCutoff("2026-03-10").toISOString()).toBe("2026-03-10T20:30:00.000Z");
  });
});

describe("RDO", () => {
  const base = { hoursWorked: 8, headcount: 3, progressPercent: 50, weather: "sol", safety: "EPI ok" };
  it("exige pontos objetivos e qualitativos obrigatórios", () => {
    expect(rdoSchema.safeParse(base).success).toBe(true);
    expect(rdoSchema.safeParse({ ...base, weather: "" }).success).toBe(false);
    expect(rdoSchema.safeParse({ ...base, progressPercent: 120 }).success).toBe(false);
    expect(rdoSchema.safeParse({ ...base, hoursWorked: 0 }).success).toBe(false);
  });
  it("resume o RDO para o grupo", () => {
    const text = formatRdoSummary({ ...base, modulesInstalled: 12, stringsDone: null, difficulties: "chuva" });
    expect(text).toContain("Módulos instalados: 12");
    expect(text).toContain("Dificuldades: chuva");
    expect(text).not.toContain("Strings");
  });
});

describe("lembrete das 17:30", () => {
  let projectId: number;
  let serviceId: number;
  let sessionId: number;
  const jid = "120363999999999999@g.us";

  beforeAll(async () => {
    [{ id: projectId }] = await db
      .insert(projectsTable)
      .values({ clientName: "Teste Lembrete", clientEmail: "l@t.com", systemPower: 1 })
      .returning({ id: projectsTable.id });
    [{ id: serviceId }] = await db
      .insert(servicesTable)
      .values({ projectId, name: "Instalação lembrete", status: "Em Execução", equipeExecucao: "Equipe X" })
      .returning({ id: servicesTable.id });
    await db.insert(whatsappGroupsTable).values({ projectId, kind: "instalacao", jid, subject: "t" });
    [{ id: sessionId }] = await db
      .insert(serviceWorkSessionsTable)
      .values({ serviceId, startedAt: new Date("2026-03-10T11:00:00Z"), startedBy: "Fulano" }) // 08:00 SP
      .returning({ id: serviceWorkSessionsTable.id });
  });

  afterAll(async () => {
    await db.delete(whatsappSendsTable).where(eq(whatsappSendsTable.projectId, projectId));
    await db.delete(whatsappGroupsTable).where(eq(whatsappGroupsTable.projectId, projectId));
    await db.delete(serviceWorkSessionsTable).where(eq(serviceWorkSessionsTable.serviceId, serviceId));
    await db.delete(servicesTable).where(eq(servicesTable.id, serviceId));
    await db.delete(projectsTable).where(eq(projectsTable.id, projectId));
  });

  const sentToGroup = () => vi.mocked(sendText).mock.calls.filter(([t]) => t === jid).length;

  it("não avisa antes das 17:30 de SP", async () => {
    await runRdoReminders(new Date("2026-03-10T20:29:00Z"));
    expect(sentToGroup()).toBe(0);
  });

  it("avisa uma única vez por dia depois das 17:30 e registra o resultado", async () => {
    await runRdoReminders(new Date("2026-03-10T20:31:00Z"));
    await runRdoReminders(new Date("2026-03-10T21:30:00Z"));
    expect(sentToGroup()).toBe(1);
    const [s] = await db.select().from(serviceWorkSessionsTable).where(eq(serviceWorkSessionsTable.id, sessionId));
    expect(s.reminderNotify?.status).toBe("enviado");
    expect(s.reminderDate).toBe("2026-03-10");
  });

  it("lembra de novo no dia seguinte se a sessão continuar aberta", async () => {
    await runRdoReminders(new Date("2026-03-11T20:31:00Z"));
    expect(sentToGroup()).toBe(2);
  });

  it("não avisa sessão já encerrada", async () => {
    await db
      .update(serviceWorkSessionsTable)
      .set({ endedAt: new Date(), endKind: "dia" })
      .where(eq(serviceWorkSessionsTable.id, sessionId));
    await runRdoReminders(new Date("2026-03-12T20:31:00Z"));
    expect(sentToGroup()).toBe(2);
  });
});
