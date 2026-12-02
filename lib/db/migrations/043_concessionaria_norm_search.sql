ALTER TABLE concessionaria_documents
  ADD COLUMN IF NOT EXISTS index_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS index_error text,
  ADD COLUMN IF NOT EXISTS indexed_at timestamp;

CREATE TABLE IF NOT EXISTS concessionaria_document_pages (
  id serial PRIMARY KEY,
  document_id integer NOT NULL
    REFERENCES concessionaria_documents(id) ON DELETE CASCADE,
  page_number integer NOT NULL,
  content text NOT NULL
);

CREATE INDEX IF NOT EXISTS "IDX_concessionaria_document_pages_document_page"
  ON concessionaria_document_pages (document_id, page_number);
