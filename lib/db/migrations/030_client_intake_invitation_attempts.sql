CREATE TABLE IF NOT EXISTS client_intake_invitation_attempts (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL,
  recipient TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  error TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMP
);

CREATE INDEX IF NOT EXISTS IDX_client_intake_invitation_project_created
  ON client_intake_invitation_attempts (project_id, created_at, id);

CREATE INDEX IF NOT EXISTS IDX_client_intake_invitation_project_recipient
  ON client_intake_invitation_attempts (project_id, recipient);
