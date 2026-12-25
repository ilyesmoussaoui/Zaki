-- Integrity checks that a chain cannot make alone (audit-isca). They read the business rows of
-- every module, so they live here. Security stays that of the caller: row-level security applies.

ALTER TABLE chain_verifications
  ADD COLUMN findings_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN compared_types TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD CONSTRAINT ck_chain_verifications_result CHECK ((result = 'VALID') = (findings_count = 0));

-- The verifier and the export pack read the entries of a company by date.
CREATE INDEX "isca_chain_entries_tenant_id_dossier_id_occurred_at_idx" ON "isca_chain_entries"("tenant_id", "dossier_id", "occurred_at");

-- Every entry has its row, every validated row has its entry, and both carry one stamp.
CREATE FUNCTION zaki_audit_rows(p_tenant uuid, p_dossier uuid)
RETURNS TABLE (code text, record_type text, record_id uuid, chain_id uuid, sequence_no bigint, detail jsonb)
LANGUAGE plpgsql STABLE AS $$
DECLARE x text[];
BEGIN
  FOREACH x SLICE 1 IN ARRAY ARRAY[
    ['SALES_DOCUMENT', 'sales_documents', 'r.status = ''VALIDATED'''],
    ['PURCHASE_DOCUMENT', 'purchase_documents', 'r.status = ''VALIDATED'''],
    ['STOCK_OPERATION', 'stock_operations', 'r.status = ''VALIDATED'''],
    ['PAYROLL_RUN', 'payroll_runs', 'r.status = ''VALIDATED'''],
    ['G50_FILING', 'g50_filings', 'r.status = ''FILED'''],
    ['ACCOUNTING_PERIOD_LOCK', 'accounting_periods', 'r.status = ''LOCKED'''],
    ['TREASURY_TRANSACTION', 'treasury_transactions', 'true'],
    ['DAILY_CLOSING', 'daily_closings', 'true'],
    ['CHAIN_EVENT', 'isca_chain_events', 'true']]
  LOOP
    RETURN QUERY EXECUTE format($q$
      SELECT CASE WHEN r.id IS NULL THEN 'ROW_MISSING' WHEN e.id IS NULL THEN 'ROW_UNCHAINED' ELSE 'ROW_MISMATCH' END,
             %1$L::text, coalesce(e.record_id, r.id), coalesce(e.chain_id, r.chain_id), coalesce(e.sequence_no, r.sequence_no),
             CASE WHEN r.id IS NULL OR e.id IS NULL THEN '{}'::jsonb
                  ELSE jsonb_build_object('field', 'record_hash', 'expected', e.record_hash, 'found', coalesce(r.record_hash, '')) END
        FROM (SELECT * FROM isca_chain_entries c
               WHERE c.tenant_id = $1 AND c.dossier_id = $2 AND c.record_type = %1$L) e
        FULL JOIN (SELECT * FROM %2$I r WHERE r.tenant_id = $1 AND r.dossier_id = $2 AND %3$s) r ON r.id = e.record_id
       WHERE e.id IS NULL OR r.id IS NULL
          OR (e.chain_id, e.sequence_no, e.prev_hash, e.record_hash) IS DISTINCT FROM (r.chain_id, r.sequence_no, r.prev_hash, r.record_hash)
    $q$, x[1], x[2], x[3]) USING p_tenant, p_dossier;
  END LOOP;
END $$;

CREATE FUNCTION zaki_print_number(s numbering_series, value bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT concat_ws('-', s.prefix, CASE WHEN s.series_code <> 'MAIN' THEN s.series_code END, s.fiscal_year,
                   lpad(value::text, greatest(s.padding, length(value::text)), '0'))
$$;

-- Numbers of a series run 1, 2, 3 up to the counter, and dates never go back.
CREATE FUNCTION zaki_audit_numbers(p_tenant uuid, p_dossier uuid)
RETURNS TABLE (code text, document text, record_id uuid, detail jsonb)
LANGUAGE plpgsql STABLE AS $$
DECLARE x text[];
BEGIN
  FOREACH x SLICE 1 IN ARRAY ARRAY[
    ['sales_documents', 'issue_date', 'DEVIS,BC,BL,FACTURE,AVOIR'],
    ['purchase_documents', 'issue_date', 'BON_COMMANDE,BON_RECEPTION,FACTURE_FOURNISSEUR,AVOIR_FOURNISSEUR'],
    ['payments', 'payment_date', 'PAYMENT_RECEIPT,PAYMENT_OUT'],
    ['stock_operations', 'operation_date', 'STOCK_OPERATION'],
    ['stock_transfers', 'transfer_date', 'STOCK_TRANSFER'],
    ['inventory_counts', 'count_date', 'INVENTORY_COUNT']]
  LOOP
    RETURN QUERY EXECUTE format($q$
      WITH s AS (
        SELECT * FROM numbering_series
         WHERE tenant_id = $1 AND dossier_id = $2 AND document_type::text = ANY (string_to_array(%3$L, ','))),
      n AS (
        SELECT r.id, r.series_id, r.number_value, r.%2$I AS day,
               lag(r.number_value) OVER w AS before_value, lag(r.%2$I) OVER w AS before_day
          FROM %1$I r JOIN s ON s.id = r.series_id
         WHERE r.tenant_id = $1 AND r.dossier_id = $2 AND r.number_value IS NOT NULL
        WINDOW w AS (PARTITION BY r.series_id ORDER BY r.number_value))
      SELECT 'NUMBER_GAP', zaki_print_number(s, n.number_value), n.id,
             jsonb_build_object('missing_from', zaki_print_number(s, coalesce(n.before_value, 0) + 1),
                                'missing_to', zaki_print_number(s, n.number_value - 1))
        FROM n JOIN s ON s.id = n.series_id WHERE n.number_value <> coalesce(n.before_value, 0) + 1
      UNION ALL
      SELECT 'NUMBER_GAP', zaki_print_number(s, s.last_value), NULL::uuid,
             jsonb_build_object('missing_from', zaki_print_number(s, coalesce(m.top, 0) + 1),
                                'missing_to', zaki_print_number(s, s.last_value))
        FROM s LEFT JOIN (SELECT series_id, max(number_value) AS top FROM n GROUP BY 1) m ON m.series_id = s.id
       WHERE s.last_value > coalesce(m.top, 0)
      UNION ALL
      SELECT 'DATE_REGRESSION', zaki_print_number(s, n.number_value), n.id,
             jsonb_build_object('date', n.day, 'previous_date', n.before_day)
        FROM n JOIN s ON s.id = n.series_id WHERE n.day < n.before_day
    $q$, x[1], x[2], x[3]) USING p_tenant, p_dossier;
  END LOOP;
END $$;

-- A validated document still equals the sum of its lines and of its TVA table.
CREATE FUNCTION zaki_audit_totals(p_tenant uuid, p_dossier uuid)
RETURNS TABLE (record_type text, document text, record_id uuid, sequence_no bigint, detail jsonb)
LANGUAGE plpgsql STABLE AS $$
DECLARE x text[];
BEGIN
  FOREACH x SLICE 1 IN ARRAY ARRAY[
    ['SALES_DOCUMENT', 'sales_documents', 'sales_document_lines', 'sales_document_taxes'],
    ['PURCHASE_DOCUMENT', 'purchase_documents', 'purchase_document_lines', 'purchase_document_taxes']]
  LOOP
    RETURN QUERY EXECUTE format($q$
      SELECT %1$L::text, d.number::text, d.id, d.sequence_no,
             jsonb_build_object('total_ht', d.total_ht, 'lines_ht', coalesce(l.ht, 0), 'taxes_ht', coalesce(t.base, 0),
                                'total_tva', d.total_tva, 'taxes_tva', coalesce(t.tva, 0))
        FROM %2$I d
        LEFT JOIN (SELECT document_id, sum(line_ht) AS ht FROM %3$I WHERE tenant_id = $1 AND dossier_id = $2 GROUP BY 1) l ON l.document_id = d.id
        LEFT JOIN (SELECT document_id, sum(base_ht) AS base, sum(tva_amount) AS tva FROM %4$I
                    WHERE tenant_id = $1 AND dossier_id = $2 GROUP BY 1) t ON t.document_id = d.id
       WHERE d.tenant_id = $1 AND d.dossier_id = $2 AND d.status = 'VALIDATED'
         AND %5$s
    $q$, x[1], x[2], x[3], x[4],
      CASE x[1] WHEN 'SALES_DOCUMENT'
        THEN '(d.total_ht, d.total_ht, d.total_tva) IS DISTINCT FROM (coalesce(l.ht, 0), coalesce(t.base, 0), coalesce(t.tva, 0))'
        ELSE 't.document_id IS NOT NULL AND (d.total_ht, d.total_tva) IS DISTINCT FROM (t.base, t.tva)' END)
      USING p_tenant, p_dossier;
  END LOOP;
END $$;
