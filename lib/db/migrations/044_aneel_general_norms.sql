-- General ANEEL references use the same document/indexing lifecycle as utility
-- references, but have no concessionaria owner.
ALTER TABLE concessionaria_documents
  ALTER COLUMN concessionaria_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS upload_key text;

CREATE INDEX IF NOT EXISTS "IDX_concessionaria_documents_general"
  ON concessionaria_documents (id)
  WHERE concessionaria_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "UQ_concessionaria_documents_upload_key"
  ON concessionaria_documents (upload_key)
  WHERE upload_key IS NOT NULL;
