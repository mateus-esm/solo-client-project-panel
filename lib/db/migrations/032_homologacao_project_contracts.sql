CREATE TABLE IF NOT EXISTS homologacao_project_contracts (
  id serial PRIMARY KEY,
  project_id integer NOT NULL,
  technician_id integer NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  content text NOT NULL,
  signer_name text,
  signer_cpf text,
  signed_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS homologacao_project_contracts_project_technician_unique
  ON homologacao_project_contracts (project_id, technician_id);
