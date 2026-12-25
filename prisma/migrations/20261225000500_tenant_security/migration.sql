-- Row-level security and grants. Contract: docs/spec/contracts.md, section 3.
--   zaki_owner     migrations only
--   zaki_app       tenant API and worker: sees one tenant, the one set in app.tenant_id
--   zaki_platform  control plane: sees every tenant's subscription, but business data only
--                  for the tenant it has set, exactly like the app
--   zaki_readonly  support and audit: read-only, one tenant at a time

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['zaki_app', 'zaki_platform', 'zaki_readonly'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      RAISE EXCEPTION 'Role % is missing. Run docker/postgres/init/01-roles.sh first.', r;
    END IF;
  END LOOP;
END $$;

-- Null when nothing is set, so a forgotten setting shows no rows instead of all rows.
CREATE FUNCTION zaki_current_tenant() RETURNS uuid LANGUAGE sql STABLE PARALLEL SAFE AS
$$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;

-- 1. Every table with a tenant_id, plus tenants itself -----------------------------------
-- The subselect makes PostgreSQL evaluate the setting once per query, not once per row.
DO $$
DECLARE t record; col text;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
       AND (c.relname = 'tenants' OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped))
  LOOP
    col := CASE WHEN t.relname = 'tenants' THEN 'id' ELSE 'tenant_id' END;
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t.relname);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t.relname);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO zaki_app, zaki_platform, zaki_readonly
      USING (%I = (SELECT zaki_current_tenant())) WITH CHECK (%I = (SELECT zaki_current_tenant()))', t.relname, col, col);
    EXECUTE format('CREATE POLICY owner_migrations ON %I TO %I USING (true) WITH CHECK (true)', t.relname, current_user);
  END LOOP;
END $$;

-- 2. Control-plane tables the platform role sees across tenants --------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tenants', 'platform_audit_logs', 'subscriptions', 'subscription_payments', 'tenant_module_overrides',
    'tenant_flag_overrides', 'tenant_quota_overrides', 'entitlement_snapshots', 'quota_usages', 'licenses',
    'publisher_commitments', 'impersonation_sessions'] LOOP
    EXECUTE format('CREATE POLICY platform_all ON %I TO zaki_platform USING (true) WITH CHECK (true)', t);
  END LOOP;
  -- Node health and legal identity are shown on the tenant list. Read only.
  FOREACH t IN ARRAY ARRAY['sync_nodes', 'dossiers'] LOOP
    EXECUTE format('CREATE POLICY platform_read ON %I FOR SELECT TO zaki_platform USING (true)', t);
  END LOOP;
END $$;

-- 3. Grants ------------------------------------------------------------------------------
-- Stated in full here, whatever the default privileges of the cluster are.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, zaki_app, zaki_platform, zaki_readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO zaki_app, zaki_platform, zaki_readonly;
GRANT INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO zaki_app, zaki_platform;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO zaki_app, zaki_platform;

DO $$
DECLARE t text;
BEGIN
  -- Vendor-only tables: the tenant API cannot even read them.
  FOREACH t IN ARRAY ARRAY['platform_users', 'platform_sessions', 'platform_audit_logs', 'plans', 'plan_prices',
    'subscription_payments', 'presets', 'preset_modules', 'preset_flags', 'preset_quotas',
    'tenant_module_overrides', 'tenant_flag_overrides', 'tenant_quota_overrides', 'license_revocations', 'impersonation_sessions'] LOOP
    EXECUTE format('REVOKE ALL ON %I FROM zaki_app, zaki_readonly', t);
  END LOOP;
  -- Read-only for the tenant API.
  FOREACH t IN ARRAY ARRAY['tenants', 'subscriptions', 'entitlement_snapshots', 'licenses', 'license_signing_keys', 'publisher_commitments',
    'modules', 'module_dependencies', 'micro_flags', 'quota_definitions', 'permissions', 'wilayas', 'communes', 'currencies',
    'legal_rulesets', 'legal_tva_rates', 'legal_stamp_brackets', 'legal_irg_brackets', 'legal_contribution_rates',
    'legal_parameters', 'legal_payment_modes', 'legal_g50_lines'] LOOP
    EXECUTE format('REVOKE INSERT, UPDATE ON %I FROM zaki_app', t);
  END LOOP;
  -- The only rows the tenant API may delete: parts of drafts, links and expired technical data.
  -- Triggers still refuse the deletion when the parent is validated.
  FOREACH t IN ARRAY ARRAY[
    'sales_document_lines', 'sales_document_taxes', 'sales_document_links', 'sales_line_links', 'sales_line_lots',
    'purchase_document_lines', 'purchase_document_taxes', 'purchase_document_links', 'purchase_line_links',
    'stock_transfer_lines', 'inventory_count_lines', 'g50_filing_lines', 'tax_statement_lines',
    'tour_reconciliation_lines', 'journal_entry_lines', 'payslips', 'payslip_lines', 'lettrage_groups', 'lettrage_lines',
    'role_permissions', 'user_roles', 'user_warehouse_access', 'attachments', 'price_list_items', 'promotion_rules',
    'product_barcodes', 'product_returnables', 'partner_contacts', 'supplier_products', 'stock_thresholds',
    'delivery_route_stops', 'tour_visits', 'commission_tiers', 'commission_assignments',
    'import_invoices', 'import_invoice_lines', 'import_charges', 'landed_cost_allocations',
    'employee_pay_items', 'attendance_records', 'alert_rule_channels', 'alert_channels', 'posting_rules',
    'stock_levels', 'product_costs', 'partner_balances', 'packaging_deposit_balances', 'daily_metrics',
    'user_sessions', 'sync_cursors', 'change_feed', 'outbox_events', 'idempotency_keys'] LOOP
    EXECUTE format('GRANT DELETE ON %I TO zaki_app', t);
  END LOOP;
  -- The control plane may delete drafts of rulesets and its own configuration rows.
  FOREACH t IN ARRAY ARRAY['platform_sessions', 'preset_modules', 'preset_flags', 'preset_quotas', 'module_dependencies',
    'tenant_module_overrides', 'tenant_flag_overrides', 'tenant_quota_overrides', 'legal_rulesets', 'legal_tva_rates', 'legal_stamp_brackets',
    'legal_irg_brackets', 'legal_contribution_rates', 'legal_parameters', 'legal_payment_modes', 'legal_g50_lines'] LOOP
    EXECUTE format('GRANT DELETE ON %I TO zaki_platform', t);
  END LOOP;
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON _prisma_migrations FROM zaki_app, zaki_platform, zaki_readonly;
  END IF;
END $$;

-- 4. The two questions that must be answered before a tenant is known --------------------
-- They run with the owner's rights and return the minimum.
CREATE FUNCTION zaki_resolve_tenant(p_slug text) RETURNS TABLE (tenant_id uuid, status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT id, status::text FROM public.tenants WHERE slug = p_slug $$;

CREATE FUNCTION zaki_tenants_with_pending_events(p_limit int DEFAULT 100) RETURNS TABLE (tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT o.tenant_id FROM public.outbox_events o WHERE o.processed_at IS NULL AND o.available_at <= now()
   GROUP BY o.tenant_id ORDER BY min(o.available_at) LIMIT p_limit $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO zaki_app, zaki_platform, zaki_readonly;
