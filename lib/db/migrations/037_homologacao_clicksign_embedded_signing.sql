ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS clicksign_signer_id text;
