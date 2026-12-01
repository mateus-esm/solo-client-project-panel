ALTER TABLE homologacao_processos
  ADD COLUMN IF NOT EXISTS pagamento_aviso_enviado_at timestamp,
  ADD COLUMN IF NOT EXISTS pagamento_status text NOT NULL DEFAULT 'pendente',
  ADD COLUMN IF NOT EXISTS comprovante_object_path text,
  ADD COLUMN IF NOT EXISTS comprovante_filename text,
  ADD COLUMN IF NOT EXISTS pagamento_efetivado_at timestamp,
  ADD COLUMN IF NOT EXISTS pagamento_confirmado_at timestamp,
  ADD COLUMN IF NOT EXISTS pagamento_contestacao text;

CREATE TABLE IF NOT EXISTS homologacao_extra_services (
  id serial PRIMARY KEY,
  project_id integer NOT NULL,
  type text NOT NULL,
  service_date text NOT NULL,
  amount real NOT NULL,
  status text NOT NULL DEFAULT 'pendente',
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "IDX_homologacao_extra_services_project"
  ON homologacao_extra_services (project_id, created_at);

UPDATE homologacao_processos AS processo
SET pagamento_status = 'confirmado'
FROM projects AS projeto
WHERE processo.project_id = projeto.id
  AND projeto.homologacao_pago = true
  AND processo.pagamento_status = 'pendente';
