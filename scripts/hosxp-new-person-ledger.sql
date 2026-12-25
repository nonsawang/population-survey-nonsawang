CREATE TABLE IF NOT EXISTS survey_person_import_ledger (
  ledger_key VARCHAR(64) NOT NULL PRIMARY KEY,
  person_id VARCHAR(64) NOT NULL,
  cid VARCHAR(13) NOT NULL,
  hn VARCHAR(9) NOT NULL,
  hosxp_person_id INT NOT NULL,
  house_id INT NOT NULL,
  created_new_house CHAR(1) NOT NULL DEFAULT 'N',
  payload_hash CHAR(64) NOT NULL,
  imported_at DATETIME NOT NULL,
  policy_version VARCHAR(40) NOT NULL,
  UNIQUE KEY survey_person_cid (cid),
  UNIQUE KEY survey_person_hn (hn),
  KEY survey_person_web (person_id)
) ENGINE=InnoDB
