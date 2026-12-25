-- TVA on goods falls due on delivery, TVA on services when the client pays. A document that
-- sells both at one rate has one tax row, so the row says which part belongs to services.
ALTER TABLE "sales_document_taxes"
  ADD COLUMN "service_ht" DECIMAL(18,4) NOT NULL DEFAULT 0,
  ADD COLUMN "service_tva" DECIMAL(18,4) NOT NULL DEFAULT 0,
  ADD CONSTRAINT "ck_sales_document_taxes_service"
    CHECK ("service_ht" BETWEEN 0 AND "base_ht" AND "service_tva" BETWEEN 0 AND "tva_amount");
