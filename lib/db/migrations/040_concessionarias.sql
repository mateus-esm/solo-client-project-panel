CREATE TABLE IF NOT EXISTS concessionarias (
  id serial PRIMARY KEY,
  name text NOT NULL,
  state text NOT NULL,
  tracking_url text,
  portal_url text,
  links jsonb NOT NULL DEFAULT '[]'::jsonb,
  contacts jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "IDX_concessionarias_name_state"
  ON concessionarias (name, state);

CREATE TABLE IF NOT EXISTS concessionaria_documents (
  id serial PRIMARY KEY,
  concessionaria_id integer NOT NULL REFERENCES concessionarias(id) ON DELETE CASCADE,
  name text NOT NULL,
  object_path text NOT NULL,
  content_type text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "IDX_concessionaria_documents_parent"
  ON concessionaria_documents (concessionaria_id, id);

ALTER TABLE plants ADD COLUMN IF NOT EXISTS concessionaria_id integer;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'plants_concessionaria_id_fkey'
  ) THEN
    ALTER TABLE plants
      ADD CONSTRAINT plants_concessionaria_id_fkey
      FOREIGN KEY (concessionaria_id) REFERENCES concessionarias(id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "IDX_plants_concessionaria" ON plants (concessionaria_id);

UPDATE plants AS p
SET concessionaria_id = c.id
FROM concessionarias AS c
WHERE p.concessionaria_id IS NULL
  AND lower(trim(p.concessionaria)) = lower(trim(c.name))
  AND (
    (
      upper(trim(p.state)) = upper(trim(c.state))
      AND (SELECT count(*) FROM concessionarias c2
           WHERE lower(trim(c2.name)) = lower(trim(c.name))
             AND upper(trim(c2.state)) = upper(trim(c.state))) = 1
    )
    OR (
      p.state IS NULL
      AND (SELECT count(*) FROM concessionarias c2
           WHERE lower(trim(c2.name)) = lower(trim(c.name))) = 1
    )
  );
