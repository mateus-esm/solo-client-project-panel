import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { encryptSecret, decryptSecret, publicPlant } from "../enel-credentials";
import { pendencias, buildImportPayload, type PayloadInput } from "../soloapp-payload";
import { createSoloAppClient, SoloAppError } from "../soloapp-client";
import { planMatchUpserts, sendOutcome, type InventoryPlant } from "../migracao-sync";

const KEY = "a".repeat(64); // 32 bytes em hex

beforeEach(() => vi.stubEnv("ENEL_CREDENTIALS_KEY", KEY));
afterEach(() => vi.unstubAllEnvs());

describe("enel-credentials", () => {
  it("round-trips and never stores plaintext", () => {
    const enc = encryptSecret("minhaSenha#1");
    expect(enc).toMatch(/^v1:/);
    expect(enc).not.toContain("minhaSenha");
    expect(decryptSecret(enc)).toBe("minhaSenha#1");
    expect(encryptSecret("minhaSenha#1")).not.toBe(enc); // IV aleatório
  });

  it("rejects a tampered value", () => {
    const enc = encryptSecret("x");
    const parts = enc.split(":");
    parts[3] = Buffer.from("zzzz").toString("base64");
    expect(() => decryptSecret(parts.join(":"))).toThrow();
  });

  it("refuses to run without a 32-byte key", () => {
    vi.stubEnv("ENEL_CREDENTIALS_KEY", "curta");
    expect(() => encryptSecret("x")).toThrow(/ENEL_CREDENTIALS_KEY/);
  });

  it("publicPlant hides the encrypted password and says whether one is set", () => {
    const out = publicPlant({ id: 1, enelLogin: "a@b.com", enelPasswordEnc: "v1:..." });
    expect(out).toEqual({ id: 1, enelLogin: "a@b.com", enelPasswordSet: true });
    expect(publicPlant({ id: 2, enelPasswordEnc: null })).toEqual({ id: 2, enelPasswordSet: false });
  });
});

const input = (over: { client?: Partial<PayloadInput["client"]>; plant?: Partial<PayloadInput["plant"]>; matches?: PayloadInput["matches"] } = {}): PayloadInput => ({
  client: { id: 7, name: "Egilson Barroso", cpfCnpj: "123.456.789-09", email: " Egilson@Mail.com ", phone: "85999990000", address: null, soloappId: null, ...over.client },
  plant: {
    id: 3, name: "Egilson Barroso - 8.7 kWp", potenciaInstaladaKwp: 8.7, enderecoInstalacao: null, city: "Fortaleza", state: "CE",
    dataAtivacao: "17/02/2024", enelInstallationNumber: "123456", enelLogin: null, enelPasswordEnc: null, ...over.plant,
  },
  matches: over.matches ?? [{ provider: "solplanet", providerPlantId: "998", providerName: "Egilson", kwp: 6 }],
});

describe("pendencias", () => {
  it("blocks on missing CPF, invalid email or no confirmed inverter", () => {
    const p = pendencias(input({ client: { cpfCnpj: "123", email: "sem-arroba" }, matches: [] }));
    expect(p.bloqueantes).toEqual(["CPF/CNPJ", "E-mail", "Inversor confirmado"]);
  });

  it("only flags the Enel login as pending, never blocking", () => {
    const p = pendencias(input());
    expect(p.bloqueantes).toEqual([]);
    expect(p.pendentes).toContain("Login Enel");
  });
});

describe("buildImportPayload", () => {
  it("builds exactly the payload Solo App's contract test accepts", () => {
    // Mesma fixture em Solo-App-V.1-TS/src/backend/integration/__tests__/fixtures/pro-import-payload.json,
    // que o teste de lá passa por ProImportPayloadSchema. Mudou aqui → mude lá.
    const fixture = JSON.parse(readFileSync(join(__dirname, "fixtures/pro-import-payload.json"), "utf8"));
    expect(buildImportPayload(input())).toEqual(fixture);
  });

  it("sends every confirmed inverter of the plant", () => {
    const payload = buildImportPayload(input({ matches: [
      { provider: "hoymiles", providerPlantId: "1", providerName: "A", kwp: null },
      { provider: "hoymiles", providerPlantId: "2", providerName: "B", kwp: null },
    ] }));
    expect(payload.inverters.map((i) => i.providerId)).toEqual(["1", "2"]);
  });

  it("includes the Solo App id so a second plant lands on the same client", () => {
    expect(buildImportPayload(input({ client: { soloappId: "cl_1" } })).client.soloappId).toBe("cl_1");
  });

  it("decrypts the Enel password only into the payload", () => {
    const payload = buildImportPayload(input({ plant: { enelLogin: "egilson@mail.com", enelPasswordEnc: encryptSecret("s3nha") } }));
    expect(payload.enel).toEqual({ login: "egilson@mail.com", password: "s3nha", source: "pessoa" });
  });

  it("uses source empresa for a CNPJ", () => {
    const payload = buildImportPayload(input({ client: { cpfCnpj: "12.345.678/0001-95" }, plant: { enelLogin: "x", enelPasswordEnc: encryptSecret("y") } }));
    expect(payload.enel?.source).toBe("empresa");
  });

  it("refuses to build while something blocks", () => {
    expect(() => buildImportPayload(input({ client: { cpfCnpj: null } }))).toThrow(/CPF\/CNPJ/);
  });
});

describe("soloapp-client", () => {
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("sends the bearer token and the force flag", async () => {
    const fetchImpl = vi.fn(async () => ok({ generatedAt: "x", plants: [], errors: [] }));
    const client = createSoloAppClient({ baseUrl: "https://soloapp.com.br/", token: "tok", fetchImpl });
    await client.fetchProviderPlants({ force: true });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://soloapp.com.br/api/integration/provider-plants?force=1");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it("turns a 409 into a SoloAppError carrying the details", async () => {
    const fetchImpl = vi.fn(async () => ok({ message: "CPF pertence a outro cliente", details: { clientId: "c2" } }, 409));
    const client = createSoloAppClient({ baseUrl: "https://s", token: "t", fetchImpl });
    const err = await client.importClient({} as never).catch((e) => e);
    expect(err).toBeInstanceOf(SoloAppError);
    expect(err).toMatchObject({ status: 409, message: "CPF pertence a outro cliente", details: { clientId: "c2" } });
  });

  it("refuses to start without URL or token", () => {
    expect(() => createSoloAppClient({ baseUrl: "", token: "t" })).toThrow(/SOLOAPP_URL/);
  });
});

const invPlant = (over: Partial<InventoryPlant> = {}): InventoryPlant => ({
  provider: "solplanet", id: "998", name: "Egilson", capacityKw: 8.7, status: "ACTIVE", location: { city: "Fortaleza" }, linked: null, ...over,
});
const candidates = [{ plantId: 3, clientName: "Egilson Barroso", plantName: "Egilson Barroso - 8.7 kWp", kwp: 8.7, city: "Fortaleza", soloappId: null }];

describe("planMatchUpserts", () => {
  it("suggests but never confirms, even at 100", () => {
    const [row] = planMatchUpserts([invPlant({ linked: { clientId: "cl_1", clientName: "x", inverterId: "i", plantId: null } })],
      [{ ...candidates[0], soloappId: "cl_1" }], []);
    expect(row).toMatchObject({ provider: "solplanet", providerPlantId: "998", status: "sugerido", suggestedPlantId: 3, suggestionScore: 100 });
  });

  it("keeps a human decision and only refreshes provider data", () => {
    const [row] = planMatchUpserts([invPlant({ name: "Egilson novo" })], candidates, [
      { provider: "solplanet", providerPlantId: "998", status: "ignorado" },
    ]);
    expect(row.status).toBeUndefined();
    expect(row.suggestedPlantId).toBeUndefined();
    expect(row.providerName).toBe("Egilson novo");
  });
});

describe("sendOutcome", () => {
  const result = { clientId: "cl_1", clientCreated: true, plantId: "pl_1", inverterIds: ["i"], consumerUnitId: null, faturapi: "connected" as const, backfill: {} };

  it("stores Solo App ids and drops the Enel password once Faturapi has it", () => {
    const out = sendOutcome(result, { clientSoloappId: null });
    expect(out.client).toEqual({ soloappId: "cl_1" });
    expect(out.plant).toMatchObject({ soloappPlantId: "pl_1", plantaCriadaNoSoloApp: true, soloappSyncError: null, enelPasswordEnc: null });
  });

  it("drops the password after Solo App updated broken Enel credentials", () => {
    expect(sendOutcome({ ...result, faturapi: "credentials_updated" }, { clientSoloappId: "cl_1" }).plant).toHaveProperty("enelPasswordEnc", null);
  });

  it("keeps the password when Solo App says a connection already existed (not used)", () => {
    expect(sendOutcome({ ...result, faturapi: "already_connected" }, { clientSoloappId: "cl_1" }).plant).not.toHaveProperty("enelPasswordEnc");
  });

  it("keeps the password to retry when Faturapi failed, and records why", () => {
    const out = sendOutcome({ ...result, faturapi: "error", faturapiError: "login inválido" }, { clientSoloappId: "cl_1" });
    expect(out.client).toEqual({});
    expect(out.plant).not.toHaveProperty("enelPasswordEnc");
    expect(out.plant.soloappSyncError).toBe("Faturapi: login inválido");
  });
});
