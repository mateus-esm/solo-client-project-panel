ALTER TABLE project_purchases
  ADD COLUMN IF NOT EXISTS supplier_notified_at TIMESTAMP;
