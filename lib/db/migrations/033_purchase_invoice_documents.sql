ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS purchase_id integer;

CREATE UNIQUE INDEX IF NOT EXISTS "UQ_documents_purchase_id"
  ON documents (purchase_id);
