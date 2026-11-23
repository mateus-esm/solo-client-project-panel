ALTER TABLE services ADD COLUMN IF NOT EXISTS execucao_servico_id integer;
CREATE TABLE IF NOT EXISTS service_material_items (
  id serial PRIMARY KEY,
  visit_service_id integer NOT NULL,
  descricao text NOT NULL,
  quantidade real NOT NULL,
  unidade text NOT NULL DEFAULT 'un',
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_material_items_visit ON service_material_items (visit_service_id);
ALTER TABLE project_purchases ADD COLUMN IF NOT EXISTS service_id integer;
ALTER TABLE project_purchases ADD COLUMN IF NOT EXISTS entrega_tipo text NOT NULL DEFAULT 'entrega';
