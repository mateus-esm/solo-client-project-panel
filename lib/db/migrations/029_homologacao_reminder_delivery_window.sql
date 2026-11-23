ALTER TABLE homologacao_reminder_settings
  ADD COLUMN IF NOT EXISTS start_time text NOT NULL DEFAULT '09:00',
  ADD COLUMN IF NOT EXISTS end_time text NOT NULL DEFAULT '17:00',
  ADD COLUMN IF NOT EXISTS time_zone text NOT NULL DEFAULT 'America/Sao_Paulo',
  ADD COLUMN IF NOT EXISTS allowed_days integer[] NOT NULL DEFAULT ARRAY[1, 2, 3, 4, 5];
