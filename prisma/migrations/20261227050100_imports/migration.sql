-- Import files and landed cost (import_d10). No screen or endpoint ever wrote the import tables
-- before this migration, so the columns that move to the new tables hold nothing.
-- CreateEnum
CREATE TYPE "import_charge_document_kind" AS ENUM ('CUSTOMS', 'SUPPLIER');

-- CreateEnum
CREATE TYPE "import_charge_document_status" AS ENUM ('ESTIMATE', 'POSTED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "import_charge_kind" ADD VALUE 'INCOME_TAX_ADVANCE';
ALTER TYPE "import_charge_kind" ADD VALUE 'TVA_NOT_RECOVERED';

-- DropForeignKey
ALTER TABLE "import_charges" DROP CONSTRAINT "import_charges_tenant_id_dossier_id_import_file_id_fkey";

-- DropForeignKey
ALTER TABLE "import_charges" DROP CONSTRAINT "import_charges_tenant_id_partner_id_fkey";

-- DropForeignKey
ALTER TABLE "import_charges" DROP CONSTRAINT "import_charges_tenant_id_dossier_id_purchase_document_id_fkey";

-- DropForeignKey
ALTER TABLE "import_charges" DROP CONSTRAINT "import_charges_currency_code_fkey";

-- DropIndex
DROP INDEX "import_charges_tenant_id_dossier_id_import_file_id_idx";

-- DropIndex
DROP INDEX "import_charges_tenant_id_partner_id_idx";

-- DropIndex
DROP INDEX "import_charges_tenant_id_dossier_id_purchase_document_id_idx";

-- AlterTable
ALTER TABLE "import_files" ADD COLUMN     "closed_at" TIMESTAMPTZ(3),
ADD COLUMN     "received_on" DATE,
ADD COLUMN     "warehouse_id" UUID;

-- AlterTable
ALTER TABLE "import_invoices" ADD COLUMN     "due_date" DATE,
ADD COLUMN     "exchange_difference" DECIMAL(18,4),
ADD COLUMN     "purchase_document_id" UUID;

-- AlterTable
ALTER TABLE "import_invoice_lines" ADD COLUMN     "booked_cost" DECIMAL(18,4),
ADD COLUMN     "expiry_date" DATE,
ADD COLUMN     "lot_number" VARCHAR(80),
ADD COLUMN     "packaging_id" UUID,
ADD COLUMN     "packaging_quantity" DECIMAL(18,4) NOT NULL,
ADD COLUMN     "production_date" DATE;

-- AlterTable
ALTER TABLE "import_charges" DROP COLUMN "currency_code",
DROP COLUMN "exchange_rate",
DROP COLUMN "import_file_id",
DROP COLUMN "partner_id",
DROP COLUMN "purchase_document_id",
DROP COLUMN "tva_amount",
ADD COLUMN     "document_id" UUID NOT NULL,
ADD COLUMN     "line_no" INTEGER NOT NULL,
ADD COLUMN     "tva_code" VARCHAR(20),
ALTER COLUMN "amount_foreign" SET NOT NULL;

-- CreateTable
CREATE TABLE "import_charge_documents" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "import_file_id" UUID NOT NULL,
    "kind" "import_charge_document_kind" NOT NULL,
    "status" "import_charge_document_status" NOT NULL DEFAULT 'ESTIMATE',
    "partner_id" UUID,
    "number" VARCHAR(80),
    "document_date" DATE,
    "due_date" DATE,
    "currency_code" VARCHAR(3) NOT NULL,
    "exchange_rate" DECIMAL(18,8) NOT NULL DEFAULT 1,
    "purchase_document_id" UUID,
    "credit_document_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_charge_documents_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "import_charge_taxes" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "tva_code" VARCHAR(20) NOT NULL,
    "base_ht" DECIMAL(18,4) NOT NULL,
    "tva_amount" DECIMAL(18,4) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_charge_taxes_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "import_costings" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "import_file_id" UUID NOT NULL,
    "costed_on" DATE NOT NULL,
    "user_id" UUID,
    "total_cost" DECIMAL(18,4) NOT NULL,
    "stock_part" DECIMAL(18,4) NOT NULL,
    "sold_part" DECIMAL(18,4) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_costings_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateIndex
CREATE INDEX "import_charge_documents_tenant_id_dossier_id_import_file_id_idx" ON "import_charge_documents"("tenant_id", "dossier_id", "import_file_id");

-- CreateIndex
CREATE INDEX "import_charge_documents_tenant_id_partner_id_idx" ON "import_charge_documents"("tenant_id", "partner_id");

-- CreateIndex
CREATE INDEX "import_charge_documents_tenant_id_dossier_id_purchase_docum_idx" ON "import_charge_documents"("tenant_id", "dossier_id", "purchase_document_id");

-- CreateIndex
CREATE INDEX "import_charge_documents_tenant_id_dossier_id_credit_documen_idx" ON "import_charge_documents"("tenant_id", "dossier_id", "credit_document_id");

-- CreateIndex
CREATE UNIQUE INDEX "import_charge_documents_tenant_id_dossier_id_id_key" ON "import_charge_documents"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE INDEX "import_charge_taxes_tenant_id_dossier_id_document_id_idx" ON "import_charge_taxes"("tenant_id", "dossier_id", "document_id");

-- CreateIndex
CREATE UNIQUE INDEX "import_charge_taxes_tenant_id_document_id_tva_code_key" ON "import_charge_taxes"("tenant_id", "document_id", "tva_code");

-- CreateIndex
CREATE INDEX "import_costings_tenant_id_dossier_id_import_file_id_idx" ON "import_costings"("tenant_id", "dossier_id", "import_file_id");

-- CreateIndex
CREATE INDEX "import_costings_tenant_id_user_id_idx" ON "import_costings"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "import_files_tenant_id_dossier_id_warehouse_id_idx" ON "import_files"("tenant_id", "dossier_id", "warehouse_id");

-- CreateIndex
CREATE INDEX "import_invoices_tenant_id_dossier_id_purchase_document_id_idx" ON "import_invoices"("tenant_id", "dossier_id", "purchase_document_id");

-- CreateIndex
CREATE INDEX "import_invoice_lines_tenant_id_packaging_id_idx" ON "import_invoice_lines"("tenant_id", "packaging_id");

-- CreateIndex
CREATE INDEX "import_charges_tenant_id_dossier_id_document_id_idx" ON "import_charges"("tenant_id", "dossier_id", "document_id");

-- CreateIndex
CREATE UNIQUE INDEX "import_charges_tenant_id_document_id_line_no_key" ON "import_charges"("tenant_id", "document_id", "line_no");

-- AddForeignKey
ALTER TABLE "import_files" ADD CONSTRAINT "import_files_tenant_id_dossier_id_warehouse_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "warehouse_id") REFERENCES "warehouses"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_invoices" ADD CONSTRAINT "import_invoices_tenant_id_dossier_id_purchase_document_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "purchase_document_id") REFERENCES "purchase_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_invoice_lines" ADD CONSTRAINT "import_invoice_lines_tenant_id_packaging_id_fkey" FOREIGN KEY ("tenant_id", "packaging_id") REFERENCES "product_packagings"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_charge_documents" ADD CONSTRAINT "import_charge_documents_tenant_id_dossier_id_import_file_i_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "import_file_id") REFERENCES "import_files"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_charge_documents" ADD CONSTRAINT "import_charge_documents_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_charge_documents" ADD CONSTRAINT "import_charge_documents_currency_code_fkey" FOREIGN KEY ("currency_code") REFERENCES "currencies"("code") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_charge_documents" ADD CONSTRAINT "import_charge_documents_tenant_id_dossier_id_purchase_docu_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "purchase_document_id") REFERENCES "purchase_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_charge_documents" ADD CONSTRAINT "import_charge_documents_tenant_id_dossier_id_credit_docume_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "credit_document_id") REFERENCES "purchase_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_charges" ADD CONSTRAINT "import_charges_tenant_id_dossier_id_document_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "document_id") REFERENCES "import_charge_documents"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_charge_taxes" ADD CONSTRAINT "import_charge_taxes_tenant_id_dossier_id_document_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "document_id") REFERENCES "import_charge_documents"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_costings" ADD CONSTRAINT "import_costings_tenant_id_dossier_id_import_file_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "import_file_id") REFERENCES "import_files"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_costings" ADD CONSTRAINT "import_costings_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Rules that hold whatever writes the rows. The new enum values are compared as text, because
-- PostgreSQL refuses to use them in the transaction that adds them.
ALTER TABLE import_charges
  ADD CONSTRAINT ck_import_charges_advance CHECK (kind::text <> 'INCOME_TAX_ADVANCE' OR NOT is_capitalised),
  -- Import TVA now has its own table: it is recovered, and its base is not the charge.
  DROP CONSTRAINT ck_import_charges_tva,
  ADD CONSTRAINT ck_import_charges_tva CHECK (kind <> 'CUSTOMS_TVA'),
  ADD CONSTRAINT ck_import_charges_amount CHECK (amount_foreign >= 0 AND amount_dzd >= 0);
ALTER TABLE import_charge_documents
  ADD CONSTRAINT ck_import_charge_documents_rate CHECK (exchange_rate > 0),
  ADD CONSTRAINT ck_import_charge_documents_posted CHECK (status = 'ESTIMATE' OR (
    purchase_document_id IS NOT NULL AND partner_id IS NOT NULL AND number IS NOT NULL AND document_date IS NOT NULL)),
  ADD CONSTRAINT ck_import_charge_documents_cancelled CHECK ((status = 'CANCELLED') = (credit_document_id IS NOT NULL));
ALTER TABLE import_charge_taxes ADD CONSTRAINT ck_import_charge_taxes_amount CHECK (base_ht >= 0 AND tva_amount >= 0);
ALTER TABLE import_invoices ADD CONSTRAINT ck_import_invoices_rate CHECK (exchange_rate > 0);
ALTER TABLE import_invoice_lines ADD CONSTRAINT ck_import_invoice_lines_quantity CHECK (
  quantity > 0 AND packaging_quantity > 0 AND unit_price_foreign >= 0
  AND coalesce(net_weight_kg, 0) >= 0 AND coalesce(volume_m3, 0) >= 0);

-- Isolation and rights of the new tables, as in 20261225000500_tenant_security.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['import_charge_documents', 'import_charge_taxes', 'import_costings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO zaki_app, zaki_platform, zaki_readonly
      USING (tenant_id = (SELECT zaki_current_tenant())) WITH CHECK (tenant_id = (SELECT zaki_current_tenant()))', t);
    EXECUTE format('CREATE POLICY owner_migrations ON %I TO %I USING (true) WITH CHECK (true)', t, current_user);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC, zaki_app, zaki_platform, zaki_readonly', t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO zaki_app', t);
    EXECUTE format('GRANT SELECT ON %I TO zaki_platform, zaki_readonly', t);
  END LOOP;
  -- What was carried to stock stays written, so import_costings is only added to.
  FOREACH t IN ARRAY ARRAY['import_charge_documents', 'import_charge_taxes'] LOOP
    EXECUTE format('GRANT UPDATE, DELETE ON %I TO zaki_app', t);
  END LOOP;
END $$;

-- A supplier invoice entered wrongly, then cancelled by a full avoir, may be entered again.
ALTER TABLE purchase_documents DROP CONSTRAINT ex_purchase_documents_supplier_number;
ALTER TABLE purchase_documents ADD CONSTRAINT ex_purchase_documents_supplier_number
  EXCLUDE USING btree (tenant_id WITH =, dossier_id WITH =, partner_id WITH =, type WITH =, supplier_number WITH =)
  WHERE (status = 'VALIDATED' AND type IN ('FACTURE_FOURNISSEUR', 'AVOIR_FOURNISSEUR') AND cancellation_status <> 'CANCELLED');
