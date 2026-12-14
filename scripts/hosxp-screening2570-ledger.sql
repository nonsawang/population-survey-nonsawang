-- Run once by the HOSxP database administrator before enabling --write imports for Screening 2570.
-- The ledger MUST reside in the same database/transaction as the HOSxP visit and pp_special tables.
CREATE TABLE IF NOT EXISTS survey_screening2570_ledger (
  job_key VARCHAR(64) NOT NULL PRIMARY KEY,
  person_id VARCHAR(32) NOT NULL,
  fiscal_year SMALLINT NOT NULL,
  payload_hash CHAR(64) NOT NULL,
  vn VARCHAR(13) NOT NULL,
  hn VARCHAR(9) NOT NULL,
  screen_date DATE NOT NULL,
  visit_mode VARCHAR(20) NOT NULL DEFAULT 'new_visit',
  written_codes TEXT NOT NULL,
  skipped_codes TEXT NOT NULL,
  imported_at DATETIME NOT NULL,
  policy_version VARCHAR(40) NOT NULL,
  UNIQUE KEY survey_s2570_person_fy (person_id, fiscal_year),
  UNIQUE KEY survey_s2570_hn_fy (hn, fiscal_year),
  KEY survey_s2570_vn (vn)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
