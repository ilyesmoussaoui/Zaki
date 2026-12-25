-- Business constraints that Prisma cannot express.
-- Naming: ck_<table>_<rule>, uq_<table>_<rule>, ex_<table>_<rule>.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 1. Uniqueness over a nullable column ---------------------------------------------------
-- Expression indexes: Prisma ignores them, so `prisma migrate dev` never tries to drop them.
CREATE UNIQUE INDEX uq_stock_levels_location ON stock_levels
  (tenant_id, dossier_id, warehouse_id, product_id, (coalesce(lot_id, '00000000-0000-0000-0000-000000000000'::uuid)));
CREATE UNIQUE INDEX uq_inventory_count_lines_item ON inventory_count_lines
  (tenant_id, count_id, product_id, (coalesce(lot_id, '00000000-0000-0000-0000-000000000000'::uuid)));
CREATE UNIQUE INDEX uq_user_roles_scope ON user_roles
  (tenant_id, user_id, role_id, (coalesce(scope_dossier_id, '00000000-0000-0000-0000-000000000000'::uuid)));
-- A van movement has at most one first cost assignment. Corrections chain from it.
CREATE UNIQUE INDEX uq_stock_movements_first_cost ON stock_movements
  ((CASE WHEN replaces_cost_id IS NULL AND cost_of_id IS NOT NULL THEN tenant_id END), (CASE WHEN replaces_cost_id IS NULL THEN cost_of_id END));
CREATE UNIQUE INDEX uq_dossiers_default ON dossiers ((CASE WHEN is_default THEN tenant_id END));
CREATE UNIQUE INDEX uq_establishments_head_office ON establishments
  ((CASE WHEN is_head_office THEN tenant_id END), (CASE WHEN is_head_office THEN dossier_id END));
CREATE UNIQUE INDEX uq_subscriptions_live ON subscriptions
  ((CASE WHEN status IN ('TRIALING', 'ACTIVE', 'PAST_DUE') THEN tenant_id END));
CREATE UNIQUE INDEX uq_cash_sessions_open ON cash_sessions
  ((CASE WHEN status <> 'CLOSED' THEN tenant_id END), (CASE WHEN status <> 'CLOSED' THEN account_id END));
CREATE UNIQUE INDEX uq_van_tours_open ON van_tours
  ((CASE WHEN status = 'OPEN' THEN tenant_id END), (CASE WHEN status = 'OPEN' THEN vehicle_id END));

-- 2. Periods that cannot overlap ---------------------------------------------------------
ALTER TABLE legal_rulesets ADD CONSTRAINT ex_legal_rulesets_published
  EXCLUDE USING gist (daterange(effective_from, effective_to, '[]') WITH &&) WHERE (status = 'PUBLISHED');
ALTER TABLE accounting_periods ADD CONSTRAINT ex_accounting_periods_overlap
  EXCLUDE USING gist (tenant_id WITH =, dossier_id WITH =, daterange(starts_on, ends_on, '[]') WITH &&);
ALTER TABLE fiscal_years ADD CONSTRAINT ex_fiscal_years_overlap
  EXCLUDE USING gist (tenant_id WITH =, dossier_id WITH =, daterange(starts_on, ends_on, '[]') WITH &&);
ALTER TABLE commission_assignments ADD CONSTRAINT ex_commission_assignments_overlap
  EXCLUDE USING gist (tenant_id WITH =, sales_rep_id WITH =, plan_id WITH =, daterange(valid_from, valid_to, '[]') WITH &&);

-- 3. Legal rulesets ----------------------------------------------------------------------
ALTER TABLE legal_rulesets
  ADD CONSTRAINT ck_legal_rulesets_range CHECK (effective_to IS NULL OR effective_to >= effective_from),
  ADD CONSTRAINT ck_legal_rulesets_published CHECK (status = 'DRAFT' OR (published_at IS NOT NULL AND content_sha256 ~ '^[0-9a-f]{64}$'));
ALTER TABLE legal_tva_rates ADD CONSTRAINT ck_legal_tva_rates_rate CHECK (rate BETWEEN 0 AND 100);
ALTER TABLE legal_stamp_brackets ADD CONSTRAINT ck_legal_stamp_brackets_range
  CHECK (lower_exclusive >= 0 AND (upper_inclusive IS NULL OR upper_inclusive > lower_exclusive) AND duty_per_tranche >= 0);
ALTER TABLE legal_irg_brackets
  ADD CONSTRAINT ck_legal_irg_brackets_range CHECK (lower_exclusive >= 0 AND (upper_inclusive IS NULL OR upper_inclusive > lower_exclusive)),
  ADD CONSTRAINT ck_legal_irg_brackets_rate CHECK (rate BETWEEN 0 AND 100);
ALTER TABLE legal_parameters ADD CONSTRAINT ck_legal_parameters_value CHECK (num_nonnulls(value_numeric, value_text) <= 1);

-- 4. Control plane -----------------------------------------------------------------------
ALTER TABLE tenants ADD CONSTRAINT ck_tenants_slug CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])$');
ALTER TABLE presets ADD CONSTRAINT ck_presets_parent CHECK (parent_id IS DISTINCT FROM id);
ALTER TABLE module_dependencies ADD CONSTRAINT ck_module_dependencies_self CHECK (module_key <> requires_key);
ALTER TABLE preset_quotas ADD CONSTRAINT ck_preset_quotas_limit CHECK (limit_value >= 0);
ALTER TABLE tenant_quota_overrides ADD CONSTRAINT ck_tenant_quota_overrides_limit CHECK (limit_value >= 0);
ALTER TABLE quota_usages ADD CONSTRAINT ck_quota_usages_period CHECK (period = 'ALL' OR period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
ALTER TABLE subscription_payments ADD CONSTRAINT ck_subscription_payments_amount CHECK (amount > 0 AND period_end >= period_start);
ALTER TABLE impersonation_sessions ADD CONSTRAINT ck_impersonation_sessions_reason CHECK (length(btrim(reason)) >= 10);

-- 5. Identity ----------------------------------------------------------------------------
-- Identifiers are text. Their format is only a warning (fiscal-dz.md, section 7.1), so the
-- database checks presence, not length.
ALTER TABLE dossiers
  ADD CONSTRAINT ck_dossiers_nif CHECK (length(btrim(nif)) > 0 AND length(btrim(rc)) > 0 AND length(btrim(nis)) > 0),
  ADD CONSTRAINT ck_dossiers_month CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
  ADD CONSTRAINT ck_dossiers_bl_authorization CHECK ((bl_authorization_no IS NULL) = (bl_authorization_date IS NULL));
ALTER TABLE dossier_prorata ADD CONSTRAINT ck_dossier_prorata_rate CHECK (rate BETWEEN 0 AND 100);
ALTER TABLE custom_field_definitions ADD CONSTRAINT ck_custom_field_definitions_key CHECK (key ~ '^[a-z][a-z0-9_]{0,59}$');

-- 6. Catalog and prices ------------------------------------------------------------------
ALTER TABLE products ADD CONSTRAINT ck_products_custom_fields CHECK (jsonb_typeof(custom_fields) = 'object');
ALTER TABLE product_packagings
  ADD CONSTRAINT ck_product_packagings_quantity CHECK (base_quantity > 0 AND contains_quantity > 0),
  ADD CONSTRAINT ck_product_packagings_base CHECK (level <> 'BASE' OR (base_quantity = 1 AND contains_id IS NULL)),
  ADD CONSTRAINT ck_product_packagings_self CHECK (contains_id IS DISTINCT FROM id);
ALTER TABLE price_lists
  ADD CONSTRAINT ck_price_lists_kind CHECK (
    (kind = 'TIER' AND tier_id IS NOT NULL AND partner_id IS NULL) OR
    (kind = 'CLIENT' AND partner_id IS NOT NULL AND tier_id IS NULL)),
  ADD CONSTRAINT ck_price_lists_range CHECK (valid_to IS NULL OR valid_to >= valid_from);
ALTER TABLE price_list_items ADD CONSTRAINT ck_price_list_items_values
  CHECK (unit_price_ht >= 0 AND min_quantity > 0 AND discount_rate BETWEEN 0 AND 100);
ALTER TABLE promotion_rules
  ADD CONSTRAINT ck_promotion_rules_target CHECK (num_nonnulls(product_id, family_id) = 1),
  ADD CONSTRAINT ck_promotion_rules_benefit CHECK (buy_quantity > 0 AND num_nonnulls(free_quantity, discount_value) = 1);

-- 7. Partners ----------------------------------------------------------------------------
ALTER TABLE partners
  ADD CONSTRAINT ck_partners_role CHECK (is_customer OR is_supplier),
  ADD CONSTRAINT ck_partners_custom_fields CHECK (jsonb_typeof(custom_fields) = 'object');
ALTER TABLE customer_accounts ADD CONSTRAINT ck_customer_accounts_terms CHECK (credit_limit >= 0 AND payment_term_days >= 0);
ALTER TABLE partner_tax_exemptions ADD CONSTRAINT ck_partner_tax_exemptions_range CHECK (valid_to >= valid_from);

-- 8. Stock -------------------------------------------------------------------------------
-- Negative stock is legal at this level: the tenant flag allow_negative_stock decides, and
-- a fact that comes from an offline van is never rejected (contracts.md, section 8).
ALTER TABLE product_lots ADD CONSTRAINT ck_product_lots_dates CHECK (expiry_date IS NULL OR production_date IS NULL OR expiry_date >= production_date);
ALTER TABLE stock_operations
  ADD CONSTRAINT ck_stock_operations_validated CHECK (status <> 'VALIDATED' OR (validated_at IS NOT NULL AND record_hash IS NOT NULL)),
  -- An operation created by another document is identified by that document's number.
  ADD CONSTRAINT ck_stock_operations_number CHECK (status <> 'VALIDATED' OR (number IS NOT NULL AND series_id IS NOT NULL AND number_value IS NOT NULL)
    OR num_nonnulls(sales_document_id, purchase_document_id, transfer_id, inventory_count_id) > 0),
  ADD CONSTRAINT ck_stock_operations_unnumbered CHECK (status = 'VALIDATED' OR (number IS NULL AND number_value IS NULL AND record_hash IS NULL)),
  ADD CONSTRAINT ck_stock_operations_reversal CHECK ((type = 'REVERSAL') = (reverses_id IS NOT NULL)),
  ADD CONSTRAINT ck_stock_operations_reason CHECK (type NOT IN ('ADJUSTMENT', 'LOSS', 'COST_REVALUATION') OR length(btrim(reason)) > 0);
ALTER TABLE stock_movements
  ADD CONSTRAINT ck_stock_movements_effect CHECK (quantity <> 0 OR value IS NOT NULL),
  ADD CONSTRAINT ck_stock_movements_cost CHECK (unit_cost >= 0 AND pmp_after >= 0),
  ADD CONSTRAINT ck_stock_movements_valued CHECK (num_nonnulls(unit_cost, value, quantity_after, value_after, pmp_after) IN (0, 5)),
  ADD CONSTRAINT ck_stock_movements_cost_of CHECK ((cost_of_id IS NULL AND replaces_cost_id IS NULL) OR (cost_of_id IS NOT NULL AND quantity = 0 AND value IS NOT NULL));
ALTER TABLE stock_levels ADD CONSTRAINT ck_stock_levels_reserved CHECK (quantity_reserved >= 0);
ALTER TABLE stock_reservations ADD CONSTRAINT ck_stock_reservations_quantity CHECK (quantity > 0 AND consumed_quantity BETWEEN 0 AND quantity);
ALTER TABLE stock_transfers ADD CONSTRAINT ck_stock_transfers_route CHECK (from_warehouse_id <> to_warehouse_id);
ALTER TABLE stock_transfer_lines ADD CONSTRAINT ck_stock_transfer_lines_quantity CHECK (quantity > 0 AND received_quantity >= 0);
ALTER TABLE inventory_count_lines ADD CONSTRAINT ck_inventory_count_lines_counted CHECK (counted_quantity >= 0);

-- 9. Sales documents ---------------------------------------------------------------------
ALTER TABLE sales_documents
  ADD CONSTRAINT ck_sales_documents_validated CHECK (status <> 'VALIDATED' OR (
    number IS NOT NULL AND series_id IS NOT NULL AND number_value IS NOT NULL AND fiscal_year IS NOT NULL
    AND validated_at IS NOT NULL AND ruleset_id IS NOT NULL AND record_hash IS NOT NULL
    AND (amount_in_words_fr IS NOT NULL OR type NOT IN ('FACTURE', 'AVOIR')))),
  ADD CONSTRAINT ck_sales_documents_unnumbered CHECK (status = 'VALIDATED' OR (number IS NULL AND number_value IS NULL AND record_hash IS NULL)),
  ADD CONSTRAINT ck_sales_documents_discarded CHECK ((status = 'DISCARDED') = (discarded_at IS NOT NULL)),
  ADD CONSTRAINT ck_sales_documents_facture CHECK ((type = 'FACTURE') = (invoice_kind IS NOT NULL)),
  ADD CONSTRAINT ck_sales_documents_avoir CHECK ((type = 'AVOIR') = (corrects_id IS NOT NULL) AND (type = 'AVOIR') = (avoir_kind IS NOT NULL) AND (type = 'AVOIR') = (avoir_reason IS NOT NULL)),
  ADD CONSTRAINT ck_sales_documents_recap CHECK (invoice_kind IS DISTINCT FROM 'RECAPITULATIVE' OR (period_start IS NOT NULL AND period_end >= period_start)),
  ADD CONSTRAINT ck_sales_documents_totals CHECK (total_ttc = total_ht + total_tva AND net_payable = total_ttc + stamp_duty + packaging_deposit_total),
  ADD CONSTRAINT ck_sales_documents_positive CHECK (total_ht >= 0 AND total_tva >= 0 AND stamp_duty >= 0 AND packaging_deposit_total >= 0),
  ADD CONSTRAINT ck_sales_documents_fiscal_year CHECK (fiscal_year IS NULL OR fiscal_year BETWEEN 2000 AND 2200),
  ADD CONSTRAINT ck_sales_documents_custom_fields CHECK (jsonb_typeof(custom_fields) = 'object');
ALTER TABLE sales_document_lines
  ADD CONSTRAINT ck_sales_document_lines_quantity CHECK (quantity > 0 AND packaging_quantity > 0),
  ADD CONSTRAINT ck_sales_document_lines_amounts CHECK (unit_price_ht >= 0 AND line_ht >= 0 AND discount_rate BETWEEN 0 AND 100),
  ADD CONSTRAINT ck_sales_document_lines_free CHECK (NOT is_free_goods OR line_ht = 0);
ALTER TABLE sales_line_lots ADD CONSTRAINT ck_sales_line_lots_quantity CHECK (quantity > 0);
ALTER TABLE sales_document_links ADD CONSTRAINT ck_sales_document_links_self CHECK (source_id <> target_id);
ALTER TABLE sales_line_links ADD CONSTRAINT ck_sales_line_links_quantity CHECK (quantity > 0 AND source_line_id <> target_line_id);

-- 10. Purchases --------------------------------------------------------------------------
ALTER TABLE purchase_documents
  ADD CONSTRAINT ck_purchase_documents_validated CHECK (status <> 'VALIDATED' OR (
    number IS NOT NULL AND series_id IS NOT NULL AND number_value IS NOT NULL AND validated_at IS NOT NULL AND record_hash IS NOT NULL)),
  ADD CONSTRAINT ck_purchase_documents_unnumbered CHECK (status = 'VALIDATED' OR (number IS NULL AND number_value IS NULL AND record_hash IS NULL)),
  ADD CONSTRAINT ck_purchase_documents_supplier_ref CHECK (status <> 'VALIDATED' OR type NOT IN ('FACTURE_FOURNISSEUR', 'AVOIR_FOURNISSEUR')
    OR (supplier_number IS NOT NULL AND supplier_date IS NOT NULL AND supplier_legal_name IS NOT NULL)),
  ADD CONSTRAINT ck_purchase_documents_totals CHECK (total_ttc = total_ht + total_tva AND exchange_rate > 0);
-- The same supplier invoice cannot be entered twice.
ALTER TABLE purchase_documents ADD CONSTRAINT ex_purchase_documents_supplier_number
  EXCLUDE USING btree (tenant_id WITH =, dossier_id WITH =, partner_id WITH =, type WITH =, supplier_number WITH =)
  WHERE (status = 'VALIDATED' AND type IN ('FACTURE_FOURNISSEUR', 'AVOIR_FOURNISSEUR'));
ALTER TABLE purchase_document_lines ADD CONSTRAINT ck_purchase_document_lines_quantity
  CHECK (quantity > 0 AND packaging_quantity > 0 AND unit_price_ht >= 0);

-- 11. Money ------------------------------------------------------------------------------
ALTER TABLE partner_ledger_entries ADD CONSTRAINT ck_partner_ledger_entries_amount CHECK (amount <> 0);
ALTER TABLE settlement_allocations ADD CONSTRAINT ck_settlement_allocations_sign CHECK (
  (reverses_id IS NULL AND amount > 0) OR (reverses_id IS NOT NULL AND amount < 0));
ALTER TABLE payments
  ADD CONSTRAINT ck_payments_amount CHECK (amount > 0),
  ADD CONSTRAINT ck_payments_mode CHECK (mode NOT IN ('ON_CREDIT', 'MIXED')),
  ADD CONSTRAINT ck_payments_reference CHECK (status <> 'VALIDATED' OR mode = 'CASH' OR length(btrim(reference)) > 0),
  ADD CONSTRAINT ck_payments_stamp CHECK (
    stamp_duty >= 0 AND stamp_duty <= stamp_duty_before_cap AND stamp_credit >= 0
    AND (stamp_duty = 0 OR (direction = 'IN' AND mode IN ('CASH', 'CASH_BANK_DEPOSIT') AND ruleset_id IS NOT NULL))
    AND (stamp_credit = 0 OR (direction = 'OUT' AND mode = 'CASH'))),
  -- A cash receipt always shows on what base the duty was computed, even when it is 0.
  ADD CONSTRAINT ck_payments_stamp_computed CHECK (status <> 'VALIDATED' OR direction <> 'IN' OR mode NOT IN ('CASH', 'CASH_BANK_DEPOSIT')
    OR (ruleset_id IS NOT NULL AND stamp_base = amount)),
  ADD CONSTRAINT ck_payments_validated CHECK ((status = 'VALIDATED') = (number IS NOT NULL) AND (status <> 'VALIDATED' OR (series_id IS NOT NULL AND number_value IS NOT NULL AND validated_at IS NOT NULL)));
ALTER TABLE treasury_transactions
  ADD CONSTRAINT ck_treasury_transactions_amount CHECK (amount > 0 AND stamp_duty >= 0),
  ADD CONSTRAINT ck_treasury_transactions_hash CHECK (record_hash IS NOT NULL AND chain_id IS NOT NULL AND sequence_no IS NOT NULL),
  ADD CONSTRAINT ck_treasury_transactions_reversal CHECK ((kind = 'REVERSAL') = (reverses_id IS NOT NULL));
ALTER TABLE treasury_accounts ADD CONSTRAINT ck_treasury_accounts_rib CHECK (rib ~ '^[0-9]{20}$');
ALTER TABLE payment_instruments ADD CONSTRAINT ck_payment_instruments_amount CHECK (amount > 0);
ALTER TABLE expenses ADD CONSTRAINT ck_expenses_amounts CHECK (amount_ht >= 0 AND tva_amount >= 0 AND amount_ttc = amount_ht + tva_amount);
ALTER TABLE payment_schedules ADD CONSTRAINT ck_payment_schedules_amount CHECK (amount > 0);
ALTER TABLE daily_closings
  ADD CONSTRAINT ck_daily_closings_balance CHECK (expected_balance = opening_balance + total_in - total_out),
  ADD CONSTRAINT ck_daily_closings_difference CHECK (difference = counted_balance - expected_balance),
  ADD CONSTRAINT ck_daily_closings_reason CHECK (difference = 0 OR length(btrim(difference_reason)) > 0),
  ADD CONSTRAINT ck_daily_closings_hash CHECK (record_hash IS NOT NULL AND chain_id IS NOT NULL AND sequence_no IS NOT NULL);

-- 12. Fiscal -----------------------------------------------------------------------------
ALTER TABLE numbering_series
  ADD CONSTRAINT ck_numbering_series_value CHECK (last_value >= 0 AND padding BETWEEN 1 AND 12),
  ADD CONSTRAINT ck_numbering_series_code CHECK (series_code ~ '^[A-Z0-9]{1,20}$'),
  ADD CONSTRAINT ck_numbering_series_closed CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL));
ALTER TABLE isca_chain_entries ADD CONSTRAINT ck_isca_chain_entries_hex CHECK (
  payload_hash ~ '^[0-9a-f]{64}$' AND prev_hash ~ '^[0-9a-f]{64}$' AND record_hash ~ '^[0-9a-f]{64}$' AND sequence_no > 0);
ALTER TABLE isca_tenant_seals ADD CONSTRAINT ck_isca_tenant_seals_hex CHECK (
  prev_hash ~ '^[0-9a-f]{64}$' AND seal_hash ~ '^[0-9a-f]{64}$' AND heads_hash ~ '^[0-9a-f]{64}$' AND seal_no > 0);
ALTER TABLE tax_entries
  ADD CONSTRAINT ck_tax_entries_period CHECK (extract(day FROM declared_period) = 1 AND extract(day FROM original_period) = 1 AND declared_period >= original_period),
  ADD CONSTRAINT ck_tax_entries_late CHECK (is_late = (declared_period > original_period)),
  ADD CONSTRAINT ck_tax_entries_deductible CHECK (is_deductible OR non_deductible_reason IS NOT NULL);
ALTER TABLE g50_filings
  ADD CONSTRAINT ck_g50_filings_period CHECK (extract(day FROM period) = 1),
  ADD CONSTRAINT ck_g50_filings_revision CHECK ((revision = 0) = (rectifies_id IS NULL)),
  ADD CONSTRAINT ck_g50_filings_filed CHECK (status <> 'FILED' OR (filed_on IS NOT NULL AND record_hash IS NOT NULL)),
  ADD CONSTRAINT ck_g50_filings_credit CHECK (credit_carried_forward >= 0 AND credit_brought_forward >= 0 AND tva_payable >= 0 AND (tva_payable = 0 OR credit_carried_forward = 0)),
  ADD CONSTRAINT ck_g50_filings_total CHECK (total_payable = tva_payable + stamp_duty + irg_salaries + other_payable);
ALTER TABLE tax_statements
  ADD CONSTRAINT ck_tax_statements_filed CHECK (status <> 'FILED' OR (blocking_issues = 0 AND filed_on IS NOT NULL)),
  ADD CONSTRAINT ck_tax_statements_month CHECK ((kind = 'CLIENT_ANNUAL_ETAT_104') = (month = 0) AND month BETWEEN 0 AND 12);
ALTER TABLE audit_exports ADD CONSTRAINT ck_audit_exports_range CHECK (period_end >= period_start);

-- 13. Vans, commissions, imports ---------------------------------------------------------
ALTER TABLE commission_tiers ADD CONSTRAINT ck_commission_tiers_range CHECK (amount_from >= 0 AND (amount_to IS NULL OR amount_to > amount_from) AND rate BETWEEN 0 AND 100);
ALTER TABLE tour_reconciliations ADD CONSTRAINT ck_tour_reconciliations_cash CHECK (cash_difference = counted_cash - expected_cash);
ALTER TABLE tour_reconciliation_lines ADD CONSTRAINT ck_tour_reconciliation_lines_balance CHECK (
  expected_quantity = loaded_quantity - sold_quantity - free_quantity + returned_by_customers
  AND difference_quantity = counted_quantity - expected_quantity);
ALTER TABLE exchange_rates ADD CONSTRAINT ck_exchange_rates_rate CHECK (rate > 0);
ALTER TABLE import_charges ADD CONSTRAINT ck_import_charges_tva CHECK (kind <> 'CUSTOMS_TVA' OR NOT is_capitalised);

-- 14. Payroll and accounting -------------------------------------------------------------
ALTER TABLE payroll_runs
  ADD CONSTRAINT ck_payroll_runs_period CHECK (period_month BETWEEN 1 AND 12 AND run_no >= 1),
  ADD CONSTRAINT ck_payroll_runs_validated CHECK (status <> 'VALIDATED' OR (validated_at IS NOT NULL AND record_hash IS NOT NULL));
ALTER TABLE employment_contracts ADD CONSTRAINT ck_employment_contracts_dates CHECK ((ends_on IS NULL OR ends_on >= starts_on) AND (type <> 'CDD' OR ends_on IS NOT NULL));
ALTER TABLE leave_requests ADD CONSTRAINT ck_leave_requests_dates CHECK (ends_on >= starts_on AND days > 0);
ALTER TABLE accounting_periods
  ADD CONSTRAINT ck_accounting_periods_range CHECK (ends_on >= starts_on AND period_no BETWEEN 1 AND 13),
  ADD CONSTRAINT ck_accounting_periods_locked CHECK (status <> 'LOCKED' OR (locked_at IS NOT NULL AND record_hash IS NOT NULL));
ALTER TABLE journal_entries ADD CONSTRAINT ck_journal_entries_posted CHECK ((status = 'POSTED') = (entry_no IS NOT NULL) AND (status = 'POSTED') = (posted_at IS NOT NULL));
ALTER TABLE journal_entry_lines ADD CONSTRAINT ck_journal_entry_lines_side CHECK (debit >= 0 AND credit >= 0 AND (debit = 0) <> (credit = 0));
