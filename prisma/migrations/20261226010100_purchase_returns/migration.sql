-- A supplier credit note either takes goods back or lowers a price. The two move stock differently,
-- and only the first uses up the quantity that can still be returned.
ALTER TABLE "purchase_documents" ADD COLUMN "returns_goods" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "purchase_documents" ADD CONSTRAINT ck_purchase_documents_returns
  CHECK (NOT "returns_goods" OR "type" = 'AVOIR_FOURNISSEUR');
