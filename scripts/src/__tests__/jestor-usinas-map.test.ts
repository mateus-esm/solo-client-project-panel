import { describe, it, expect } from "vitest";
import { parseJestorCsv, selectPlants, planImport, type JestorPlant } from "../jestor-usinas-map";

const usinasCsv = [
  'Nome,Cliente,Propriedade,"Tipo de Usina",Status,"Potência Instalada (kWp)","Data de Início","Data de Ativação",Drive',
  '"José Brasil - 7.4 kWp","José Brasil",\'-,Residencial,Ativo,,"10/03/2025","12/04/2025",https://drive/x',
  '"Marcos George - 5.6 kWp","Marcos George",\'-,Residencial,Execução,5.6,,,',
  '"Teste","Teste",\'-,"Option 2","Option 2",,,,',
  '"Andrés Moreno - 8,4kWp","Carlos Torres ",\'-,Residencial,Ativo,,,,',
].join("\n");

const projetosCsv = [
  'Nome,Tipo,"Status do Projeto",Cliente,Usina,"Data de ativação"',
  '"Rita Ramos",,Concluído,"Rita Ramos","Rita Ramos - 5 kWp",',
  '"José Brasil",Usina,Concluído,"José Brasil","José Brasil - 7.4 kWp",',
  '"Manutenção X","O&M",Concluído,"Fulano","\'-",',
  '"Daniel Marte",,Concluído,"Daniel Marte","\'-",',
  '"Novo",Usina,Onboarding,"Novo Cliente","\'-",',
].join("\n");

describe("parseJestorCsv", () => {
  it("parses quoted fields with commas and keeps accents", () => {
    const rows = parseJestorCsv(usinasCsv);
    expect(rows).toHaveLength(4);
    expect(rows[3]["Nome"]).toBe("Andrés Moreno - 8,4kWp");
    expect(rows[1]["Status"]).toBe("Execução");
  });

  it("handles a newline inside quotes", () => {
    const rows = parseJestorCsv('A,B\n"linha 1\nlinha 2",x');
    expect(rows[0]["A"]).toBe("linha 1\nlinha 2");
  });
});

describe("selectPlants", () => {
  const plants = selectPlants(parseJestorCsv(usinasCsv), parseJestorCsv(projetosCsv));
  const by = (n: string) => plants.find((p) => p.clientName === n);

  it("keeps only Ativo plants: Execução and Option 2 stay out", () => {
    expect(by("José Brasil")).toBeTruthy();
    expect(by("Marcos George")).toBeUndefined();
    expect(by("Teste")).toBeUndefined();
  });

  it("reads kWp from the name when the column is empty, with comma decimals", () => {
    expect(by("José Brasil")?.kwp).toBe(7.4);
    expect(by("Carlos Torres")?.kwp).toBe(8.4);
  });

  it("converts dates to ISO", () => {
    expect(by("José Brasil")).toMatchObject({ dataInicio: "2025-03-10", dataAtivacao: "2025-04-12", driveUrl: "https://drive/x" });
  });

  it("adds finished projects of type Usina or blank whose client has no plant row", () => {
    expect(by("Rita Ramos")).toMatchObject({ plantName: "Rita Ramos - 5 kWp", kwp: 5, source: "projeto" });
    expect(by("Daniel Marte")).toMatchObject({ plantName: "Daniel Marte", kwp: null });
    expect(plants.filter((p) => p.clientName === "José Brasil")).toHaveLength(1);
    expect(by("Fulano")).toBeUndefined();
    expect(by("Novo Cliente")).toBeUndefined();
  });
});

describe("selectPlants: legacy cleanup", () => {
  it("skips rows whose client or plant name has no letters, like '-", () => {
    const usinas = parseJestorCsv('Nome,Cliente,Status\n"\'-","\'-",Ativo\n"Ana - 5 kWp","Ana",Ativo');
    const projetos = parseJestorCsv('Nome,Tipo,"Status do Projeto",Cliente,Usina\n"\'-",,Concluído,"\'-","\'-"');
    expect(selectPlants(usinas, projetos).map((p) => p.plantName)).toEqual(["Ana - 5 kWp"]);
  });

  it("keeps the monitoring link and reads the project's kWp column", () => {
    const usinas = parseJestorCsv('Nome,Cliente,Status,Monitoramento\n"Ana - 5 kWp","Ana",Ativo,https://mon/ana');
    const projetos = parseJestorCsv('Nome,Tipo,"Status do Projeto",Cliente,Usina,"Potência (kWp)"\n"Bia",,Concluído,"Bia","Bia","6,5"');
    const [ana, bia] = selectPlants(usinas, projetos);
    expect(ana.monitoramentoUrl).toBe("https://mon/ana");
    expect(bia.kwp).toBe(6.5);
    expect(bia.monitoramentoUrl).toBeNull();
  });
});

describe("planImport", () => {
  const jp = (clientName: string, plantName = clientName): JestorPlant => ({
    clientName, plantName, kwp: null, tipo: null, status: "Ativo", dataInicio: null, dataAtivacao: null, driveUrl: null, source: "usina",
  });

  it("creates the client and plant when neither exists", () => {
    const plan = planImport([jp("José Brasil", "José Brasil - 7.4 kWp")], { clients: [], plants: [] });
    expect(plan.createClients.map((c) => c.name)).toEqual(["José Brasil"]);
    expect(plan.createPlants).toHaveLength(1);
  });

  it("reuses an existing client with the same normalized name and skips an existing plant", () => {
    const plan = planImport([jp("JOSE  BRASIL", "José Brasil - 7.4 kWp")], {
      clients: [{ id: 5, name: "José Brasil", phoneNormalized: null }],
      plants: [{ id: 9, clientId: 5, name: "jose brasil - 7.4 kwp" }],
    });
    expect(plan.createClients).toHaveLength(0);
    expect(plan.createPlants).toHaveLength(0);
    expect(plan.existing).toHaveLength(1);
  });

  it("adds a plant to an existing client that has none", () => {
    const plan = planImport([jp("Lanna", "Lanna - 6 kWp")], { clients: [{ id: 3, name: "Lanna", phoneNormalized: null }], plants: [] });
    expect(plan.createPlants[0]).toMatchObject({ clientId: 3 });
  });

  it("sends two existing clients with the same normalized name to ambiguous", () => {
    const plan = planImport([jp("Sergio")], {
      clients: [{ id: 1, name: "Sérgio", phoneNormalized: "1" }, { id: 2, name: "sergio", phoneNormalized: "2" }],
      plants: [],
    });
    expect(plan.ambiguous).toEqual([{ plant: expect.objectContaining({ clientName: "Sergio" }), candidates: [1, 2] }]);
    expect(plan.createClients).toHaveLength(0);
  });
});
