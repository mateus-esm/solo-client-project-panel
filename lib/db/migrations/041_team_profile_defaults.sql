ALTER TABLE installer_accounts
  ADD COLUMN IF NOT EXISTS bank_details text,
  ADD COLUMN IF NOT EXISTS contact_email text,
  ADD COLUMN IF NOT EXISTS whatsapp_group_jid text,
  ADD COLUMN IF NOT EXISTS whatsapp_group_name text;
ALTER TABLE homologacao_technicians
  ADD COLUMN IF NOT EXISTS forma_pagamento text,
  ADD COLUMN IF NOT EXISTS pix_key text,
  ADD COLUMN IF NOT EXISTS bank_details text,
  ADD COLUMN IF NOT EXISTS contact_email text,
  ADD COLUMN IF NOT EXISTS whatsapp_group_jid text,
  ADD COLUMN IF NOT EXISTS whatsapp_group_name text;
ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS homologacao_bank_details text,
  ADD COLUMN IF NOT EXISTS homologacao_contact_email text,
  ADD COLUMN IF NOT EXISTS homologacao_phone text;
ALTER TABLE services
  ADD COLUMN IF NOT EXISTS bank_details text,
  ADD COLUMN IF NOT EXISTS contact_email text,
  ADD COLUMN IF NOT EXISTS contact_phone text;
