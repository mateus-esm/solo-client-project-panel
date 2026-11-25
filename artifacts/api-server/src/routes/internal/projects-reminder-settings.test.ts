import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import express from "express";

const { getSettings, updateSettings, settingsStore } = vi.hoisted(() => {
  const settingsStore = {
    value: {
      id: 1,
      intervalHours: 24,
      startTime: "09:00",
      endTime: "17:00",
      timeZone: "America/Sao_Paulo",
      allowedDays: [1, 2, 3, 4, 5],
      updatedAt: new Date("2026-01-01T00:00:00Z"),
    },
  };
  return {
    settingsStore,
    getSettings: vi.fn(async () => settingsStore.value),
    updateSettings: vi.fn(async (values: typeof settingsStore.value) => {
      settingsStore.value = {
        ...values,
        updatedAt: new Date("2026-01-02T00:00:00Z"),
      };
      return settingsStore.value;
    }),
  };
});

vi.mock("../../lib/homologacao-reminders", () => ({
  getHomologacaoReminderSettings: getSettings,
  updateHomologacaoReminderSettings: updateSettings,
  retryFailedHomologacaoDetailsReminder: vi.fn(),
}));

import projectsRouter from "./projects";

describe("admin homologação reminder settings endpoint", () => {
  const app = express();
  let server: ReturnType<typeof app.listen>;
  let baseUrl: string;

  beforeAll(async () => {
    app.use(express.json(), projectsRouter);
    server = app.listen(0);
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Test server did not bind to a port");
    baseUrl = `http://127.0.0.1:${address.port}/homologacao/reminder-settings`;
  });

  beforeEach(() => {
    settingsStore.value = {
      id: 1,
      intervalHours: 24,
      startTime: "09:00",
      endTime: "17:00",
      timeZone: "America/Sao_Paulo",
      allowedDays: [1, 2, 3, 4, 5],
      updatedAt: new Date("2026-01-01T00:00:00Z"),
    };
    vi.mocked(getSettings).mockClear();
    vi.mocked(updateSettings).mockClear();
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  it.each([
    ["invalid time zone", { timeZone: "Mars/Olympus_Mons" }],
    ["empty day selection", { allowedDays: [] }],
    ["reversed time range", { startTime: "17:00", endTime: "09:00" }],
  ])("rejects %s", async (_description, change) => {
    const response = await fetch(baseUrl, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        intervalHours: 24,
        startTime: "09:00",
        endTime: "17:00",
        timeZone: "America/Sao_Paulo",
        allowedDays: [1, 2, 3, 4, 5],
        ...change,
      }),
    });

    expect(response.status).toBe(400);
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it("round-trips valid settings through PATCH and GET", async () => {
    const settings = {
      intervalHours: 12,
      startTime: "08:30",
      endTime: "16:45",
      timeZone: "America/New_York",
      allowedDays: [1, 3, 5],
    };
    const patchResponse = await fetch(baseUrl, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(settings),
    });
    expect(patchResponse.status).toBe(200);
    expect(await patchResponse.json()).toMatchObject(settings);

    const getResponse = await fetch(baseUrl);
    expect(getResponse.status).toBe(200);
    expect(await getResponse.json()).toMatchObject(settings);
    expect(updateSettings).toHaveBeenCalledWith(settings);
  });
});
