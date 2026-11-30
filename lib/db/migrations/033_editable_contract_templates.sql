CREATE TABLE IF NOT EXISTS contract_templates (
  id serial PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  body text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE services
  ADD COLUMN IF NOT EXISTS contrato_template_code text,
  ADD COLUMN IF NOT EXISTS contrato_template_versao integer;

ALTER TABLE homologacao_project_contracts
  ADD COLUMN IF NOT EXISTS contract_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS template_code text,
  ADD COLUMN IF NOT EXISTS template_version integer;

DROP INDEX IF EXISTS homologacao_project_contracts_project_technician_unique;

CREATE INDEX IF NOT EXISTS homologacao_project_contracts_project_technician_idx
  ON homologacao_project_contracts (project_id, technician_id, id);
