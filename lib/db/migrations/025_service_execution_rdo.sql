-- Execução ao vivo: sessões de trabalho por serviço e RDO diário.
CREATE TABLE IF NOT EXISTS service_work_sessions (
  id                    serial PRIMARY KEY,
  service_id            integer NOT NULL,
  started_at            timestamp NOT NULL DEFAULT now(),
  started_by            text NOT NULL,
  started_by_account_id integer,
  team_on_site          jsonb NOT NULL DEFAULT '[]'::jsonb,
  ended_at              timestamp,
  ended_by              text,
  end_kind              text,
  start_notify          jsonb,
  end_notify            jsonb,
  reminder_date         text,
  reminder_notify       jsonb,
  created_at            timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "IDX_service_work_sessions_service" ON service_work_sessions (service_id, started_at);
-- No máximo uma sessão aberta por serviço.
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_service_work_sessions_open"
  ON service_work_sessions (service_id) WHERE ended_at IS NULL;

CREATE TABLE IF NOT EXISTS service_daily_reports (
  id               serial PRIMARY KEY,
  service_id       integer NOT NULL,
  session_id       integer NOT NULL UNIQUE,
  report_date      text NOT NULL,
  modules_installed integer,
  strings_done     integer,
  hours_worked     real NOT NULL,
  headcount        integer NOT NULL,
  progress_percent integer NOT NULL,
  occurrences      text,
  difficulties     text,
  weather          text NOT NULL,
  safety           text NOT NULL,
  next_steps       text,
  submitted_by     text NOT NULL,
  created_at       timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "IDX_service_daily_reports_service" ON service_daily_reports (service_id);
