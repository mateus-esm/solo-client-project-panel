import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";

const enabled = Boolean(process.env.DATABASE_URL);
const pool = enabled ? new pg.Pool({ connectionString: process.env.DATABASE_URL }) : null;
afterAll(async () => {
  await pool?.end();
});

describe.skipIf(!enabled)("concessionaria reference persistence", () => {
  it("keeps links and contacts after a fresh database read and separates ANEEL documents", async () => {
    const client = await pool!.connect();
    try {
      await client.query("BEGIN");
      const links = [
        { label: "Portal de normas", url: "https://utility.example/normas" },
        { label: "Acompanhamento", url: "https://utility.example/status" },
      ];
      const contacts = [
        { name: "Equipe técnica", role: "Acesso", phone: "+55 85 3333-4444", email: "tecnica@utility.example" },
      ];
      const created = await client.query(
        `INSERT INTO concessionarias (name, state, links, contacts)
         VALUES ('Teste temporário de referência', 'ZZ', $1::jsonb, $2::jsonb)
         RETURNING id`,
        [JSON.stringify(links), JSON.stringify(contacts)],
      );
      const concessionariaId = created.rows[0].id as number;
      const reloaded = await client.query(
        "SELECT links, contacts FROM concessionarias WHERE id = $1",
        [concessionariaId],
      );
      expect(reloaded.rows[0]).toMatchObject({ links, contacts });

      const uploadKey = randomUUID();
      const generalDoc = await client.query(
        `INSERT INTO concessionaria_documents
           (concessionaria_id, name, title, object_path, content_type, upload_key)
         VALUES (NULL, 'aneel.pdf', 'Resolução geral', '/objects/test/aneel', 'application/pdf', $1)
         ON CONFLICT DO NOTHING RETURNING id`,
        [uploadKey],
      );
      const retry = await client.query(
        `INSERT INTO concessionaria_documents
           (concessionaria_id, name, title, object_path, content_type, upload_key)
         VALUES (NULL, 'aneel-retry.pdf', 'Resolução geral', '/objects/test/retry', 'application/pdf', $1)
         ON CONFLICT DO NOTHING RETURNING id`,
        [uploadKey],
      );
      expect(generalDoc.rowCount).toBe(1);
      expect(retry.rowCount).toBe(0);
      const aneelRows = await client.query(
        "SELECT id FROM concessionaria_documents WHERE concessionaria_id IS NULL AND upload_key = $1",
        [uploadKey],
      );
      expect(aneelRows.rowCount).toBe(1);
      await client.query("ROLLBACK");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  });
});
