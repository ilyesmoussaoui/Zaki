-- Whether the packaging of a purchase was typed. Without it, reopening a draft could not tell a
-- count made by hand from one worked out from the cartons, and would lose it.
ALTER TABLE "purchase_documents" ADD COLUMN "packaging_deposits_typed" BOOLEAN NOT NULL DEFAULT false;
