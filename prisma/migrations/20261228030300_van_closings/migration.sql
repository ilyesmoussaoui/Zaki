-- A van closes its cashbox after each tour, so one business day can have several closings.
-- Their order is the closing number, which stays unique. Head office keeps one per day: the
-- treasury module refuses a second one while it holds the lock on the company's chain.
DROP INDEX "daily_closings_tenant_id_dossier_id_account_id_business_dat_key";

CREATE INDEX "daily_closings_tenant_id_dossier_id_account_id_business_dat_idx" ON "daily_closings"("tenant_id", "dossier_id", "account_id", "business_date");
