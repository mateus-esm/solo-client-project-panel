ALTER TABLE homologacao_processos
  ADD COLUMN IF NOT EXISTS enel_status text,
  ADD COLUMN IF NOT EXISTS enel_status_updated_at timestamp;

CREATE TABLE IF NOT EXISTS homologacao_gmail_settings (
  id integer PRIMARY KEY DEFAULT 1,
  connected_email text,
  refresh_token_ciphertext text,
  refresh_token_iv text,
  refresh_token_tag text,
  sender_address text NOT NULL DEFAULT 'portaldageracaodistribuida@enel.com',
  sync_enabled boolean NOT NULL DEFAULT true,
  last_sync_at timestamp,
  last_sync_status text NOT NULL DEFAULT 'not_connected',
  last_sync_error text,
  oauth_state_hash text,
  oauth_state_expires_at timestamp,
  sync_lease_until timestamp,
  updated_at timestamp NOT NULL DEFAULT now(),
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS homologacao_gmail_events (
  id serial PRIMARY KEY,
  gmail_message_id text NOT NULL UNIQUE,
  thread_id text,
  sender text NOT NULL,
  subject text,
  received_at timestamp,
  request_number text,
  project_id integer,
  detected_status text,
  previous_status text,
  outcome text NOT NULL DEFAULT 'needs_review',
  review_reason text,
  notification_status text NOT NULL DEFAULT 'not_sent',
  notified_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "IDX_homologacao_gmail_events_created"
  ON homologacao_gmail_events (created_at);
CREATE INDEX IF NOT EXISTS "IDX_homologacao_gmail_events_outcome"
  ON homologacao_gmail_events (outcome, created_at);
