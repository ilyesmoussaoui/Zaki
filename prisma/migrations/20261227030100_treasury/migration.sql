-- What a movement settled when it was recorded. It is part of the hashed record, and matches
-- made later must not change it, so the row keeps its own copy.
ALTER TABLE treasury_transactions ADD COLUMN settles JSONB NOT NULL DEFAULT '[]';

-- The balance of an account is read from its last movement, before every new one.
CREATE INDEX "treasury_transactions_tenant_id_dossier_id_account_id_seque_idx"
  ON treasury_transactions (tenant_id, dossier_id, account_id, sequence_no);
