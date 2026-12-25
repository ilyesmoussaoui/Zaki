-- Whether the packaging of a sale was typed, for the same reason as on purchases: a draft that is
-- opened again must keep a count made by hand.
ALTER TABLE "sales_documents" ADD COLUMN "packaging_deposits_typed" BOOLEAN NOT NULL DEFAULT false;
