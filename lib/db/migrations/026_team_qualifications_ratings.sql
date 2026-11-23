CREATE TABLE IF NOT EXISTS team_qualifications (
  id          serial PRIMARY KEY,
  account_id  integer NOT NULL,
  member_id   integer,
  type        text NOT NULL,
  custom_name text,
  number      text,
  issued_at   text,
  expires_at  text,
  file_url    text,
  file_name   text,
  created_at  timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "IDX_team_qualifications_account" ON team_qualifications (account_id);
CREATE TABLE IF NOT EXISTS service_quality_ratings (
  id          serial PRIMARY KEY,
  service_id  integer NOT NULL UNIQUE,
  account_id  integer,
  rating      integer NOT NULL,
  notes       text,
  rated_by    text NOT NULL,
  created_at  timestamp NOT NULL DEFAULT now(),
  updated_at  timestamp NOT NULL DEFAULT now()
);
