-- Sprint 9 — migração de clientes para o Solo App (047: rebase sobre o main de 2026-12-14).
-- Casamento usina de provedor ↔ usina do Pro, e campos de envio ao Solo App / Enel em plants.
-- Idempotente: espelha lib/db/src/schema/migracao.ts e clients.ts (plants).

ALTER TABLE plants
  ADD COLUMN IF NOT EXISTS soloapp_plant_id TEXT,
  ADD COLUMN IF NOT EXISTS enel_installation_number TEXT,
  ADD COLUMN IF NOT EXISTS enel_login TEXT,
  ADD COLUMN IF NOT EXISTS enel_password_enc TEXT,
  ADD COLUMN IF NOT EXISTS soloapp_synced_at TIMESTAMP,
  ADD COLUMN IF NOT EXISTS soloapp_sync_error TEXT;

CREATE TABLE IF NOT EXISTS provider_plant_matches (
  id SERIAL PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_plant_id TEXT NOT NULL,
  provider_name TEXT,
  kwp REAL,
  city TEXT,
  address TEXT,
  last_data_at TIMESTAMP,
  raw JSONB,
  soloapp_linked_client_id TEXT,
  suggested_plant_id INTEGER,
  suggestion_score INTEGER,
  suggestion_reason TEXT,
  status TEXT NOT NULL DEFAULT 'sugerido',
  plant_id INTEGER,
  confirmed_by TEXT,
  confirmed_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT now(),
  updated_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "UQ_provider_plant" ON provider_plant_matches (provider, provider_plant_id);
CREATE INDEX IF NOT EXISTS "IDX_ppm_status" ON provider_plant_matches (status);
CREATE INDEX IF NOT EXISTS "IDX_ppm_plant" ON provider_plant_matches (plant_id);
