-- Tables of the DGI export pack (fiscal-dz.md, section 11.3). Each function reads one period of
-- one company and gives the cells of one CSV line as text, in the order of the columns that
-- apps/api/src/modules/reports-exports/pack/tables.ts names and explains. Text, so that no
-- figure passes through a floating-point number.
--
-- SECURITY INVOKER: row level security applies to the caller as everywhere else.
-- chain_id and sequence_no say which entry of the integrity chain proves the line.

CREATE FUNCTION zaki_pack_date(value date) RETURNS text LANGUAGE sql IMMUTABLE
AS $$ SELECT to_char(value, 'YYYY-MM-DD') $$;
CREATE FUNCTION zaki_pack_time(value timestamptz) RETURNS text LANGUAGE sql STABLE
AS $$ SELECT to_char(value AT TIME ZONE 'Africa/Algiers', 'YYYY-MM-DD HH24:MI:SS') $$;
CREATE FUNCTION zaki_pack_flag(value boolean) RETURNS text LANGUAGE sql IMMUTABLE
AS $$ SELECT CASE WHEN value THEN 'oui' WHEN NOT value THEN 'non' END $$;

CREATE FUNCTION zaki_pack_company(p_tenant uuid, p_dossier uuid)
RETURNS TABLE (cells text[]) LANGUAGE sql STABLE AS $$
  SELECT ARRAY[d.legal_name, d.legal_name_ar, d.trade_name, d.legal_form::text, d.tax_regime::text,
               d.activity_label, d.activity_code, d.share_capital::text, d.rc, d.nif, d.nis, d.ai,
               d.address, d.address_ar, w.name_fr, d.phone, d.email, d.tax_office,
               d.bl_authorization_no, zaki_pack_date(d.bl_authorization_date)]
    FROM dossiers d JOIN wilayas w ON w.id = d.wilaya_id
   WHERE d.tenant_id = p_tenant AND d.id = p_dossier
$$;

-- One line per field that a person changed.
CREATE FUNCTION zaki_pack_company_changes(p_tenant uuid, p_dossier uuid, p_from date, p_to date)
RETURNS TABLE (cells text[]) LANGUAGE sql STABLE AS $$
  SELECT ARRAY[zaki_pack_time(a.created_at), f.key, a.before ->> f.key, a.after ->> f.key, u.full_name]
    FROM audit_logs a
    CROSS JOIN LATERAL jsonb_object_keys(a.after) AS f (key)
    LEFT JOIN users u ON u.tenant_id = a.tenant_id AND u.id = a.user_id
   WHERE a.tenant_id = p_tenant AND a.action = 'company.dossier.updated' AND a.entity_id = p_dossier
     AND (a.created_at AT TIME ZONE 'Africa/Algiers')::date BETWEEN p_from AND p_to
   ORDER BY a.created_at, a.id, f.key
$$;

CREATE FUNCTION zaki_pack_sales(p_tenant uuid, p_dossier uuid, p_from date, p_to date, p_avoirs boolean)
RETURNS TABLE (chain_id uuid, sequence_no bigint, cells text[]) LANGUAGE sql STABLE AS $$
  SELECT d.chain_id, d.sequence_no,
         ARRAY[d.number, d.type::text, zaki_pack_date(d.issue_date), zaki_pack_date(d.due_date),
               zaki_pack_date(d.delivery_date), o.number, d.avoir_reason::text,
               b.legal_name, b.nif, b.rc, b.ai, b.address, d.payment_mode::text,
               d.gross_ht::text, (d.line_discount_total + d.global_discount_amount)::text,
               d.total_ht::text, d.total_tva::text, d.total_ttc::text, d.stamp_duty::text,
               d.packaging_deposit_total::text, d.net_payable::text,
               zaki_pack_time(d.validated_at), d.sequence_no::text, d.record_hash, d.id::text]
    FROM sales_documents d
    LEFT JOIN sales_documents o ON o.tenant_id = d.tenant_id AND o.id = d.corrects_id
    LEFT JOIN sales_document_parties b
      ON b.tenant_id = d.tenant_id AND b.document_id = d.id AND b.role = 'BUYER'
   WHERE d.tenant_id = p_tenant AND d.dossier_id = p_dossier AND d.status = 'VALIDATED'
     AND d.issue_date BETWEEN p_from AND p_to AND (d.type = 'AVOIR') = p_avoirs
   ORDER BY d.issue_date, d.type, d.number
$$;

CREATE FUNCTION zaki_pack_sales_lines(p_tenant uuid, p_dossier uuid, p_from date, p_to date)
RETURNS TABLE (chain_id uuid, sequence_no bigint, cells text[]) LANGUAGE sql STABLE AS $$
  SELECT d.chain_id, d.sequence_no,
         ARRAY[d.number, zaki_pack_date(d.issue_date), l.line_no::text, p.sku, l.description,
               l.packaging_label, l.packaging_quantity::text, l.quantity::text, l.unit_price_ht::text,
               l.discount_rate::text, l.discount_amount::text, l.global_discount_share::text,
               l.line_ht::text, l.tva_code, l.tva_rate::text, zaki_pack_flag(l.is_free_goods), d.id::text]
    FROM sales_documents d
    JOIN sales_document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
    LEFT JOIN products p ON p.tenant_id = l.tenant_id AND p.id = l.product_id
   WHERE d.tenant_id = p_tenant AND d.dossier_id = p_dossier AND d.status = 'VALIDATED'
     AND d.issue_date BETWEEN p_from AND p_to
   ORDER BY d.issue_date, d.type, d.number, l.line_no
$$;

CREATE FUNCTION zaki_pack_purchases(p_tenant uuid, p_dossier uuid, p_from date, p_to date)
RETURNS TABLE (chain_id uuid, sequence_no bigint, cells text[]) LANGUAGE sql STABLE AS $$
  SELECT d.chain_id, d.sequence_no,
         ARRAY[d.number, d.type::text, zaki_pack_date(d.issue_date), d.supplier_number,
               zaki_pack_date(d.supplier_date), o.number,
               coalesce(d.supplier_legal_name, p.legal_name), coalesce(d.supplier_nif, p.nif),
               coalesce(d.supplier_rc, p.rc), d.currency_code, d.exchange_rate::text,
               d.total_ht::text, d.total_tva::text, d.total_ttc::text, d.stamp_duty::text,
               d.net_payable::text, d.payment_mode::text, zaki_pack_time(d.validated_at),
               d.sequence_no::text, d.record_hash, d.id::text]
    FROM purchase_documents d
    JOIN partners p ON p.tenant_id = d.tenant_id AND p.id = d.partner_id
    LEFT JOIN purchase_documents o ON o.tenant_id = d.tenant_id AND o.id = d.corrects_id
   WHERE d.tenant_id = p_tenant AND d.dossier_id = p_dossier AND d.status = 'VALIDATED'
     AND d.issue_date BETWEEN p_from AND p_to
   ORDER BY d.issue_date, d.type, d.number
$$;

CREATE FUNCTION zaki_pack_purchase_lines(p_tenant uuid, p_dossier uuid, p_from date, p_to date)
RETURNS TABLE (chain_id uuid, sequence_no bigint, cells text[]) LANGUAGE sql STABLE AS $$
  SELECT d.chain_id, d.sequence_no,
         ARRAY[d.number, zaki_pack_date(d.issue_date), l.line_no::text, p.sku, l.description,
               l.quantity::text, l.unit_price_ht::text, l.discount_rate::text, l.discount_amount::text,
               l.line_ht::text, l.tva_code, l.tva_rate::text, l.lot_number,
               zaki_pack_date(l.expiry_date), d.id::text]
    FROM purchase_documents d
    JOIN purchase_document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
    LEFT JOIN products p ON p.tenant_id = l.tenant_id AND p.id = l.product_id
   WHERE d.tenant_id = p_tenant AND d.dossier_id = p_dossier AND d.status = 'VALIDATED'
     AND d.issue_date BETWEEN p_from AND p_to
   ORDER BY d.issue_date, d.type, d.number, l.line_no
$$;

CREATE FUNCTION zaki_pack_treasury(p_tenant uuid, p_dossier uuid, p_from date, p_to date)
RETURNS TABLE (chain_id uuid, sequence_no bigint, cells text[]) LANGUAGE sql STABLE AS $$
  SELECT m.chain_id, m.sequence_no,
         ARRAY[zaki_pack_date(m.transaction_date), a.code, a.name, a.kind::text, m.kind::text,
               m.direction::text, m.mode::text, m.amount::text, m.stamp_duty::text,
               m.balance_after::text, y.number, p.legal_name, m.reference, m.label,
               m.reverses_id::text, zaki_pack_time(m.occurred_at), m.sequence_no::text, m.record_hash,
               m.id::text]
    FROM treasury_transactions m
    JOIN treasury_accounts a ON a.tenant_id = m.tenant_id AND a.id = m.account_id
    LEFT JOIN payments y ON y.tenant_id = m.tenant_id AND y.id = m.payment_id
    LEFT JOIN partners p ON p.tenant_id = y.tenant_id AND p.id = y.partner_id
   WHERE m.tenant_id = p_tenant AND m.dossier_id = p_dossier
     AND m.transaction_date BETWEEN p_from AND p_to
   ORDER BY m.transaction_date, a.code, m.occurred_at, m.id
$$;

CREATE FUNCTION zaki_pack_stamp_duty(p_tenant uuid, p_dossier uuid, p_from date, p_to date)
RETURNS TABLE (chain_id uuid, sequence_no bigint, cells text[]) LANGUAGE sql STABLE AS $$
  SELECT NULL::uuid, NULL::bigint,
         ARRAY[y.number, zaki_pack_date(y.payment_date), p.legal_name, y.mode::text, y.amount::text,
               y.stamp_base::text, y.stamp_tranches::text, y.stamp_rate::text,
               y.stamp_duty_before_cap::text, y.stamp_duty::text, r.code, y.id::text]
    FROM payments y
    LEFT JOIN partners p ON p.tenant_id = y.tenant_id AND p.id = y.partner_id
    LEFT JOIN legal_rulesets r ON r.id = y.ruleset_id
   WHERE y.tenant_id = p_tenant AND y.dossier_id = p_dossier AND y.validated_at IS NOT NULL
     AND y.stamp_duty <> 0 AND y.payment_date BETWEEN p_from AND p_to
   ORDER BY y.payment_date, y.number
$$;

CREATE FUNCTION zaki_pack_closings(p_tenant uuid, p_dossier uuid, p_from date, p_to date)
RETURNS TABLE (chain_id uuid, sequence_no bigint, cells text[]) LANGUAGE sql STABLE AS $$
  SELECT z.chain_id, z.sequence_no,
         ARRAY[z.z_number::text, a.code, a.name, zaki_pack_date(z.covers_from),
               zaki_pack_date(z.business_date), z.opening_balance::text, z.total_in::text,
               z.total_out::text, z.expected_balance::text, z.counted_balance::text,
               z.difference::text, z.difference_reason, z.sales_count::text, z.avoir_count::text,
               z.sales_ht::text, z.total_tva::text, z.total_stamp_duty::text, z.sales_ttc::text,
               z.avoir_ttc::text, z.cumulative_sales_ttc::text, u.full_name,
               zaki_pack_time(z.closed_at), z.sequence_no::text, z.record_hash]
    FROM daily_closings z
    JOIN treasury_accounts a ON a.tenant_id = z.tenant_id AND a.id = z.account_id
    LEFT JOIN users u ON u.tenant_id = z.tenant_id AND u.id = z.closed_by_id
   WHERE z.tenant_id = p_tenant AND z.dossier_id = p_dossier
     AND z.business_date BETWEEN p_from AND p_to
   ORDER BY a.code, z.z_number
$$;

CREATE FUNCTION zaki_pack_stock(p_tenant uuid, p_dossier uuid, p_from date, p_to date)
RETURNS TABLE (chain_id uuid, sequence_no bigint, cells text[]) LANGUAGE sql STABLE AS $$
  SELECT o.chain_id, o.sequence_no,
         ARRAY[zaki_pack_date(o.operation_date), o.type::text, o.number,
               coalesce(sd.number, pd.number), m.line_no::text, w.code, w.name, p.sku, p.name_fr,
               l.lot_number, m.quantity::text, m.unit_cost::text, m.value::text,
               m.quantity_after::text, m.value_after::text, m.pmp_after::text, o.reason,
               o.sequence_no::text, o.record_hash, m.id::text]
    FROM stock_operations o
    JOIN stock_movements m ON m.tenant_id = o.tenant_id AND m.operation_id = o.id
    JOIN warehouses w ON w.tenant_id = m.tenant_id AND w.id = m.warehouse_id
    JOIN products p ON p.tenant_id = m.tenant_id AND p.id = m.product_id
    LEFT JOIN product_lots l ON l.tenant_id = m.tenant_id AND l.id = m.lot_id
    LEFT JOIN sales_documents sd ON sd.tenant_id = o.tenant_id AND sd.id = o.sales_document_id
    LEFT JOIN purchase_documents pd ON pd.tenant_id = o.tenant_id AND pd.id = o.purchase_document_id
   WHERE o.tenant_id = p_tenant AND o.dossier_id = p_dossier AND o.status = 'VALIDATED'
     AND o.operation_date BETWEEN p_from AND p_to
   ORDER BY o.operation_date, m.occurred_at, o.id, m.line_no
$$;

CREATE FUNCTION zaki_pack_tax_entries(p_tenant uuid, p_dossier uuid, p_from date, p_to date)
RETURNS TABLE (chain_id uuid, sequence_no bigint, cells text[]) LANGUAGE sql STABLE AS $$
  SELECT NULL::uuid, NULL::bigint,
         ARRAY[e.kind::text, e.document_number, zaki_pack_date(e.document_date),
               zaki_pack_date(e.tax_point_date), to_char(e.declared_period, 'YYYY-MM'),
               zaki_pack_flag(e.is_late), e.partner_name, e.partner_nif, e.partner_rc, e.tva_code,
               e.rate::text, e.base_ht::text, e.tax_amount::text, zaki_pack_flag(e.is_deductible),
               e.non_deductible_reason::text, e.prorata_rate::text, zaki_pack_flag(e.is_capital_good),
               zaki_pack_flag(e.is_wholesale), r.code, e.source::text, e.source_id::text]
    FROM tax_entries e JOIN legal_rulesets r ON r.id = e.ruleset_id
   WHERE e.tenant_id = p_tenant AND e.dossier_id = p_dossier
     AND e.tax_point_date BETWEEN p_from AND p_to
   ORDER BY e.tax_point_date, e.id
$$;

CREATE FUNCTION zaki_pack_g50(p_tenant uuid, p_dossier uuid, p_from date, p_to date)
RETURNS TABLE (chain_id uuid, sequence_no bigint, cells text[]) LANGUAGE sql STABLE AS $$
  SELECT f.chain_id, f.sequence_no,
         ARRAY[to_char(f.period, 'YYYY-MM'), f.revision::text, zaki_pack_date(f.filed_on),
               f.filing_reference, l.internal_key, l.official_code, l.label_fr, l.rate::text,
               l.base::text, l.amount::text, l.entries_count::text, f.total_payable::text,
               f.sequence_no::text, f.record_hash]
    FROM g50_filings f
    JOIN g50_filing_lines l ON l.tenant_id = f.tenant_id AND l.filing_id = f.id
   WHERE f.tenant_id = p_tenant AND f.dossier_id = p_dossier AND f.status = 'FILED'
     AND f.period BETWEEN date_trunc('month', p_from)::date AND p_to
   ORDER BY f.period, f.revision, l.internal_key
$$;

-- As filed, with every revision. An annual statement belongs to a period that touches its year.
CREATE FUNCTION zaki_pack_statements(p_tenant uuid, p_dossier uuid, p_from date, p_to date, p_clients boolean)
RETURNS TABLE (chain_id uuid, sequence_no bigint, cells text[]) LANGUAGE sql STABLE AS $$
  SELECT NULL::uuid, NULL::bigint,
         ARRAY[CASE WHEN s.month = 0 THEN 'ANNUEL' ELSE 'MENSUEL' END,
               s.year::text || CASE WHEN s.month > 0 THEN '-' || lpad(s.month::text, 2, '0') ELSE '' END,
               s.revision::text, zaki_pack_date(s.filed_on), s.filing_reference, l.line_no::text,
               l.partner_name, l.nif, l.rc, l.ai, l.address, l.dgi_registration_no,
               l.document_number, zaki_pack_date(l.document_date), l.amount_ht::text, l.amount_tva::text]
    FROM tax_statements s
    JOIN tax_statement_lines l ON l.tenant_id = s.tenant_id AND l.statement_id = s.id
   WHERE s.tenant_id = p_tenant AND s.dossier_id = p_dossier AND s.status = 'FILED'
     AND (s.kind <> 'SUPPLIER_MONTHLY') = p_clients
     AND daterange(make_date(s.year, greatest(s.month, 1), 1),
                   (make_date(s.year, CASE WHEN s.month = 0 THEN 12 ELSE s.month END, 1) + interval '1 month')::date)
         && daterange(p_from, p_to, '[]')
   ORDER BY s.year, s.month, s.kind, s.revision, l.line_no
$$;

-- The legal rulesets behind the figures of the period.
CREATE FUNCTION zaki_pack_rulesets(p_tenant uuid, p_dossier uuid, p_from date, p_to date)
RETURNS TABLE (ruleset_id uuid) LANGUAGE sql STABLE AS $$
  SELECT e.ruleset_id FROM tax_entries e
   WHERE e.tenant_id = p_tenant AND e.dossier_id = p_dossier AND e.tax_point_date BETWEEN p_from AND p_to
  UNION
  SELECT d.ruleset_id FROM sales_documents d
   WHERE d.tenant_id = p_tenant AND d.dossier_id = p_dossier AND d.status = 'VALIDATED'
     AND d.ruleset_id IS NOT NULL AND d.issue_date BETWEEN p_from AND p_to
  UNION
  SELECT f.ruleset_id FROM g50_filings f
   WHERE f.tenant_id = p_tenant AND f.dossier_id = p_dossier AND f.status = 'FILED'
     AND f.period BETWEEN p_from AND p_to
$$;

-- The worker looks for work without opening every customer in turn. A pack whose worker died is
-- taken up again after half an hour.
CREATE FUNCTION zaki_tenants_with_queued_packs() RETURNS TABLE (tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT e.tenant_id FROM public.audit_exports e
   WHERE e.status = 'QUEUED' OR (e.status = 'RUNNING' AND e.updated_at < now() - interval '30 minutes')
$$;
REVOKE EXECUTE ON FUNCTION zaki_tenants_with_queued_packs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION zaki_tenants_with_queued_packs() TO zaki_app, zaki_platform;
CREATE INDEX audit_exports_waiting ON audit_exports (tenant_id) WHERE status IN ('QUEUED', 'RUNNING');
