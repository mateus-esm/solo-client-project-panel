/**
 * Sprint 9 — importa as usinas do Jestor (e os clientes delas) para o Solo Pro.
 *
 *   pnpm --filter @workspace/scripts run import:jestor-usinas <usinas.csv> <projetos.csv> [--dry-run]
 *
 * - Entra: usinas "Ativo" + projetos Concluído do tipo Usina (ou sem tipo) cujo cliente
 *   não tem linha em Usinas. O resto (O&M, onboarding, "Option 2") fica fora.
 * - Idempotente: usina com o mesmo nome (sem acento/caixa) é pulada; cliente com o mesmo nome é
 *   reaproveitado; dois clientes com o mesmo nome → listado como ambíguo e NÃO criado.
 * - Clientes novos entram com origem = 'jestor'; clientes e usinas novos levam "Legado Jestor" em
 *   observacoes. Nada é apagado nem sobrescrito.
 * - --dry-run: mostra o plano e não grava. Com DATABASE_URL, compara com o banco; sem, com um banco vazio.
 */
import { readFileSync } from "node:fs";
import { parseJestorCsv, selectPlants, planImport, type ExistingClient, type ExistingPlant } from "./jestor-usinas-map";

async function loadExisting(): Promise<{ clients: ExistingClient[]; plants: ExistingPlant[] }> {
  const { db } = await import("@workspace/db");
  const { clientsTable, plantsTable } = await import("@workspace/db/schema");
  const clients = await db
    .select({ id: clientsTable.id, name: clientsTable.name, phoneNormalized: clientsTable.phoneNormalized })
    .from(clientsTable);
  const plants = await db.select({ id: plantsTable.id, clientId: plantsTable.clientId, name: plantsTable.name }).from(plantsTable);
  return { clients, plants };
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const [usinasPath, projetosPath] = args.filter((a) => !a.startsWith("--"));
  if (!usinasPath || !projetosPath) {
    console.error("uso: import-jestor-usinas <usinas.csv> <projetos.csv> [--dry-run]");
    process.exit(1);
  }

  const plants = selectPlants(
    parseJestorCsv(readFileSync(usinasPath, "utf-8")),
    parseJestorCsv(readFileSync(projetosPath, "utf-8")),
  );
  const hasDb = Boolean(process.env.DATABASE_URL);
  const existing = hasDb ? await loadExisting() : { clients: [], plants: [] };
  const plan = planImport(plants, existing);

  console.log(`\nUsinas selecionadas do Jestor: ${plants.length} (${plants.filter((p) => p.source === "usina").length} de Usinas, ${plants.filter((p) => p.source === "projeto").length} de Projetos)`);
  console.log(`Comparado com: ${hasDb ? `banco (${existing.clients.length} clientes, ${existing.plants.length} usinas)` : "banco vazio (sem DATABASE_URL)"}`);
  console.log(`  clientes a criar:  ${plan.createClients.length}`);
  console.log(`  usinas a criar:    ${plan.createPlants.length}`);
  console.log(`  usinas já no Pro:  ${plan.existing.length}`);
  console.log(`  ambíguas (à mão):  ${plan.ambiguous.length}`);
  for (const a of plan.ambiguous) console.log(`    - ${a.plant.plantName} → clientes ${a.candidates.join(", ")}`);
  const semKwp = plan.createPlants.filter((p) => p.plant.kwp == null).length;
  if (semKwp) console.log(`  (${semKwp} usinas novas sem kWp — completar na tela de migração)`);

  if (dryRun) {
    console.log("\n--dry-run: nada gravado.");
    return;
  }
  if (!hasDb) {
    console.error("DATABASE_URL não definido — rode no Replit ou use --dry-run.");
    process.exit(1);
  }

  // SQL puro (não o schema do Drizzle): o import só usa colunas que já existem no banco
  // há muito tempo, e não depende de o schema local estar em dia com o de produção.
  const { pool } = await import("@workspace/db");
  const marca = `Legado Jestor (importado em ${new Date().toISOString().slice(0, 10)})`;
  const conn = await pool.connect();
  try {
    await conn.query("BEGIN");
    const newClientIds = new Map<string, number>();
    for (const c of plan.createClients) {
      const { rows } = await conn.query(
        "INSERT INTO clients (name, origem, observacoes) VALUES ($1, 'jestor', $2) RETURNING id",
        [c.name, marca],
      );
      newClientIds.set(c.key, rows[0].id);
    }
    for (const p of plan.createPlants) {
      const clientId = p.clientId ?? newClientIds.get(p.clientKey)!;
      await conn.query(
        `INSERT INTO plants (client_id, name, tipo_usina, status, potencia_instalada_kwp, data_inicio, data_ativacao,
                             drive_url, monitoramento_url, concessionaria, observacoes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'Enel CE', $10)`,
        [clientId, p.plant.plantName, p.plant.tipo, p.plant.status, p.plant.kwp, p.plant.dataInicio,
         p.plant.dataAtivacao, p.plant.driveUrl, p.plant.monitoramentoUrl, marca],
      );
    }
    await conn.query("COMMIT");
  } catch (err) {
    await conn.query("ROLLBACK");
    throw err;
  } finally {
    conn.release();
  }

  console.log(`\nGravado: ${plan.createClients.length} clientes e ${plan.createPlants.length} usinas.`);
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
