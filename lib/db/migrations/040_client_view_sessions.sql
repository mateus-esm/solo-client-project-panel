CREATE TABLE IF NOT EXISTS client_view_sessions (
  id serial PRIMARY KEY,
  project_id integer NOT NULL,
  admin_session_id integer NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamp NOT NULL,
  ended_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS client_view_sessions_project_id_idx
  ON client_view_sessions (project_id);

CREATE INDEX IF NOT EXISTS client_view_sessions_admin_session_id_idx
  ON client_view_sessions (admin_session_id);
