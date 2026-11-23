-- Retornos de serviço: ligados ao serviço, projeto e equipe responsável.
CREATE TABLE IF NOT EXISTS service_returns (
  id                    serial PRIMARY KEY,
  service_id            integer NOT NULL,
  project_id            integer,
  account_id            integer,
  reason                text NOT NULL,
  description           text,
  status                text NOT NULL DEFAULT 'aberto',
  scheduled_at          timestamp,
  opened_by             text NOT NULL,
  opened_by_account_id  integer,
  resolution_note       text,
  closed_at             timestamp,
  closed_by             text,
  created_at            timestamp NOT NULL DEFAULT now(),
  updated_at            timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "IDX_service_returns_service" ON service_returns (service_id);
CREATE INDEX IF NOT EXISTS "IDX_service_returns_project" ON service_returns (project_id);
CREATE INDEX IF NOT EXISTS "IDX_service_returns_account" ON service_returns (account_id);

CREATE TABLE IF NOT EXISTS service_return_photos (
  id         serial PRIMARY KEY,
  return_id  integer NOT NULL,
  name       text,
  url        text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "IDX_service_return_photos_return" ON service_return_photos (return_id);
