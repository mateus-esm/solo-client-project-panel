ALTER TABLE concessionaria_documents
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS source_url text,
  ADD COLUMN IF NOT EXISTS version_label text,
  ADD COLUMN IF NOT EXISTS reference_date date;

UPDATE concessionaria_documents
SET title = name
WHERE title IS NULL OR btrim(title) = '';

ALTER TABLE concessionaria_documents
  ALTER COLUMN title SET NOT NULL;

INSERT INTO concessionarias (name, state, links)
SELECT
  'Enel - CE',
  'CE',
  jsonb_build_array(jsonb_build_object(
    'label', 'Novo Formulário de Acesso',
    'url', 'https://www.eneldistribuicao.com.br/PortalGD/ENELCE/Acessante/pages/formularioBasico.jsf'
  ))
WHERE NOT EXISTS (
  SELECT 1
  FROM concessionarias
  WHERE upper(btrim(state)) = 'CE'
    AND lower(btrim(name)) LIKE 'enel%'
);

UPDATE concessionarias
SET links = CASE
  WHEN links @> jsonb_build_array(jsonb_build_object(
    'url', 'https://www.eneldistribuicao.com.br/PortalGD/ENELCE/Acessante/pages/formularioBasico.jsf'
  )) THEN links
  ELSE links || jsonb_build_array(jsonb_build_object(
    'label', 'Novo Formulário de Acesso',
    'url', 'https://www.eneldistribuicao.com.br/PortalGD/ENELCE/Acessante/pages/formularioBasico.jsf'
  ))
END,
updated_at = now()
WHERE upper(btrim(state)) = 'CE'
  AND lower(btrim(name)) LIKE 'enel%';
