ALTER TABLE survey_thai_med_import_ledger
  ADD COLUMN IF NOT EXISTS service_kind VARCHAR(16) NOT NULL DEFAULT 'massage' AFTER screen_date,
  DROP INDEX survey_thai_med_hn_date,
  ADD UNIQUE KEY survey_thai_med_hn_date_kind (hn, screen_date, service_kind)
