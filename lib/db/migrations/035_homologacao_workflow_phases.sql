ALTER TABLE homologacao_processos
  ADD COLUMN IF NOT EXISTS previous_kanban_stage text,
  ADD COLUMN IF NOT EXISTS data_envio text,
  ADD COLUMN IF NOT EXISTS data_aprovacao text,
  ADD COLUMN IF NOT EXISTS vistoria_solicitada_at timestamp,
  ADD COLUMN IF NOT EXISTS data_vistoria text,
  ADD COLUMN IF NOT EXISTS data_ativacao text,
  ADD COLUMN IF NOT EXISTS montagem_concluida_at timestamp,
  ADD COLUMN IF NOT EXISTS pagamento_liberado_at timestamp,
  ADD COLUMN IF NOT EXISTS aprovacao_aviso_enviado_at timestamp;

CREATE TABLE IF NOT EXISTS homologacao_stage_history (
  id serial PRIMARY KEY,
  project_id integer NOT NULL,
  from_stage text,
  to_stage text NOT NULL,
  actor_type text NOT NULL,
  actor_label text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "IDX_homologacao_stage_history_project"
  ON homologacao_stage_history (project_id, created_at);
