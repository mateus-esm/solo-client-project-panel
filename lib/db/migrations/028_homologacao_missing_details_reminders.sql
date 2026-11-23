ALTER TABLE homologacao_processos
  ADD COLUMN IF NOT EXISTS missing_details_reminder_technician_id integer,
  ADD COLUMN IF NOT EXISTS missing_details_reminder_last_attempt_at timestamp,
  ADD COLUMN IF NOT EXISTS missing_details_reminder_last_sent_at timestamp,
  ADD COLUMN IF NOT EXISTS missing_details_reminder_next_at timestamp,
  ADD COLUMN IF NOT EXISTS missing_details_reminder_last_status text;

CREATE TABLE IF NOT EXISTS homologacao_reminder_settings (
  id integer PRIMARY KEY DEFAULT 1,
  interval_hours integer NOT NULL DEFAULT 24,
  updated_at timestamp NOT NULL DEFAULT now()
);

INSERT INTO homologacao_reminder_settings (id, interval_hours)
VALUES (1, 24)
ON CONFLICT (id) DO NOTHING;
