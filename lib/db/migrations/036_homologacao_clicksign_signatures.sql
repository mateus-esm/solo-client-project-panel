ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS signature_status text,
  ADD COLUMN IF NOT EXISTS signature_applicable boolean,
  ADD COLUMN IF NOT EXISTS signature_released_at timestamp,
  ADD COLUMN IF NOT EXISTS signature_signed_at timestamp,
  ADD COLUMN IF NOT EXISTS signature_original_object_path text,
  ADD COLUMN IF NOT EXISTS signature_resubmission_object_path text,
  ADD COLUMN IF NOT EXISTS clicksign_envelope_id text,
  ADD COLUMN IF NOT EXISTS clicksign_document_id text;

CREATE INDEX IF NOT EXISTS idx_documents_clicksign_envelope
  ON documents (clicksign_envelope_id)
  WHERE clicksign_envelope_id IS NOT NULL;
