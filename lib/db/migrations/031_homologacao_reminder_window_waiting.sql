ALTER TABLE homologacao_processos
  ADD COLUMN IF NOT EXISTS missing_details_reminder_waiting_for_window boolean NOT NULL DEFAULT false;
