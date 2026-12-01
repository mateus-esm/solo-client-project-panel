ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS signature_delivery_mode text;
