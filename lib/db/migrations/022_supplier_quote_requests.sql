ALTER TABLE project_purchases
  ADD COLUMN IF NOT EXISTS supplier_quote_requested_at timestamp;
