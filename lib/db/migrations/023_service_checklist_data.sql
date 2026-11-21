ALTER TABLE services
  ADD COLUMN IF NOT EXISTS checklist_data jsonb NOT NULL DEFAULT '{}'::jsonb;
