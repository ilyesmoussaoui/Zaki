-- Which expiry alert was already sent, in days before the end: 90, 60, 30, then 0 once expired.
ALTER TABLE "product_lots" ADD COLUMN "alerted_days" INTEGER;

-- The credit that a return of packaging made in the partner's account, so that it can be undone.
ALTER TABLE "packaging_deposit_movements" ADD COLUMN "ledger_entry_id" UUID;
CREATE INDEX "packaging_deposit_movements_tenant_id_dossier_id_ledger_ent_idx" ON "packaging_deposit_movements"("tenant_id", "dossier_id", "ledger_entry_id");
ALTER TABLE "packaging_deposit_movements" ADD CONSTRAINT "packaging_deposit_movements_tenant_id_dossier_id_ledger_en_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "ledger_entry_id") REFERENCES "partner_ledger_entries"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
-- A movement is undone once.
CREATE UNIQUE INDEX ux_packaging_deposit_movements_reverses
  ON packaging_deposit_movements (tenant_id, reverses_id) WHERE reverses_id IS NOT NULL;

-- Returnable packaging charged or credited by a document. Frozen with it.
CREATE TABLE "document_deposits" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "sales_document_id" UUID,
    "purchase_document_id" UUID,
    "line_no" INTEGER NOT NULL,
    "returnable_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit_deposit" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_deposits_pkey" PRIMARY KEY ("tenant_id","id"),
    CONSTRAINT ck_document_deposits_owner CHECK (num_nonnulls(sales_document_id, purchase_document_id) = 1),
    CONSTRAINT ck_document_deposits_amount CHECK (quantity > 0 AND unit_deposit >= 0 AND amount >= 0)
);
CREATE INDEX "document_deposits_tenant_id_dossier_id_sales_document_id_idx" ON "document_deposits"("tenant_id", "dossier_id", "sales_document_id");
CREATE INDEX "document_deposits_tenant_id_dossier_id_purchase_document_id_idx" ON "document_deposits"("tenant_id", "dossier_id", "purchase_document_id");
CREATE INDEX "document_deposits_tenant_id_returnable_id_idx" ON "document_deposits"("tenant_id", "returnable_id");
ALTER TABLE "document_deposits" ADD CONSTRAINT "document_deposits_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "document_deposits" ADD CONSTRAINT "document_deposits_tenant_id_dossier_id_sales_document_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "sales_document_id") REFERENCES "sales_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "document_deposits" ADD CONSTRAINT "document_deposits_tenant_id_dossier_id_purchase_document_i_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "purchase_document_id") REFERENCES "purchase_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "document_deposits" ADD CONSTRAINT "document_deposits_tenant_id_returnable_id_fkey" FOREIGN KEY ("tenant_id", "returnable_id") REFERENCES "returnable_packagings"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- One trigger per kind of parent: the one whose key is null finds no parent and lets the row pass.
CREATE TRIGGER trg_freeze_child_of_sale BEFORE INSERT OR UPDATE OR DELETE ON document_deposits
  FOR EACH ROW EXECUTE FUNCTION zaki_freeze_child('sales_documents', 'sales_document_id', 'VALIDATED,DISCARDED');
CREATE TRIGGER trg_freeze_child_of_purchase BEFORE INSERT OR UPDATE OR DELETE ON document_deposits
  FOR EACH ROW EXECUTE FUNCTION zaki_freeze_child('purchase_documents', 'purchase_document_id', 'VALIDATED,DISCARDED');

ALTER TABLE document_deposits ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_deposits FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON document_deposits TO zaki_app, zaki_platform, zaki_readonly
  USING (tenant_id = (SELECT zaki_current_tenant())) WITH CHECK (tenant_id = (SELECT zaki_current_tenant()));
CREATE POLICY owner_migrations ON document_deposits TO CURRENT_USER USING (true) WITH CHECK (true);
-- A cluster may grant more by default, so the grants are stated in full.
REVOKE ALL ON document_deposits FROM PUBLIC, zaki_app, zaki_platform, zaki_readonly;
GRANT SELECT, INSERT, UPDATE, DELETE ON document_deposits TO zaki_app;
GRANT SELECT ON document_deposits TO zaki_platform, zaki_readonly;
