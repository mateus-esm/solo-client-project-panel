ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS clicksign_environment text NOT NULL DEFAULT 'sandbox';

ALTER TABLE documents
  ALTER COLUMN clicksign_environment SET DEFAULT 'sandbox';

UPDATE documents
SET clicksign_environment = 'sandbox'
WHERE clicksign_environment IS NULL;

ALTER TABLE documents
  ALTER COLUMN clicksign_environment SET NOT NULL;
