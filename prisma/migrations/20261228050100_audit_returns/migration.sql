-- What `zaki_audit_derived` could not see: tax moved to a later month under the name of a late
-- entry, entries that no longer give a return already filed, and the TVA of services left out when
-- the client paid. Same columns as that function.
CREATE FUNCTION zaki_audit_returns(p_tenant uuid, p_dossier uuid)
RETURNS TABLE (record_type text, document text, record_id uuid, sequence_no bigint, detail jsonb)
LANGUAGE sql STABLE AS $$
  WITH entry AS (
    SELECT * FROM tax_entries WHERE tenant_id = p_tenant AND dossier_id = p_dossier
  ), filed AS (
    SELECT f.*, c.id AS entry_id
      FROM g50_filings f
      JOIN isca_chain_entries c ON c.tenant_id = f.tenant_id AND c.record_type = 'G50_FILING' AND c.record_id = f.id
     WHERE f.tenant_id = p_tenant AND f.dossier_id = p_dossier AND f.status = 'FILED'
  ), month_sum AS (
    SELECT declared_period AS period,
           sum(base_ht) FILTER (WHERE kind = 'TVA_COLLECTED') AS turnover,
           sum(tax_amount) FILTER (WHERE kind = 'TVA_COLLECTED') AS collected,
           sum(tax_amount) FILTER (WHERE kind = 'TVA_REGULARISATION') AS regularisation,
           sum(counted) FILTER (WHERE kind = 'TVA_DEDUCTIBLE' AND is_deductible AND NOT is_late) AS deductible,
           sum(counted) FILTER (WHERE kind = 'TVA_DEDUCTIBLE' AND is_deductible AND is_late) AS late,
           sum(tax_amount) FILTER (WHERE kind = 'STAMP_DUTY') AS stamp,
           sum(tax_amount) FILTER (WHERE kind = 'IRG_WITHHELD') AS irg
      FROM (SELECT *, CASE WHEN prorata_rate IS NULL THEN tax_amount ELSE round(tax_amount * prorata_rate / 100, 2) END AS counted
              FROM entry) x
     GROUP BY 1
  ), service_sum AS (
    SELECT source_id, tva_code, sum(base_ht) AS base, sum(tax_amount) AS tva FROM entry
     WHERE source = 'SALES_DOCUMENT' AND reverses_id IS NULL AND source_line_key !~ ':\d{4}-\d{2}-\d{2}$'
     GROUP BY 1, 2
  )

  -- An entry goes to a later month only when the return of its own month, and of each month in
  -- between, was already filed. On one chain the positions say which came first. Elsewhere the ids
  -- do, which hold the time they were made, with an hour for clocks that disagree.
  SELECT CASE e.source WHEN 'SALES_DOCUMENT' THEN 'SALES_DOCUMENT' WHEN 'PAYROLL_RUN' THEN 'PAYROLL_RUN' WHEN 'PURCHASE_DOCUMENT' THEN 'PURCHASE_DOCUMENT'
              WHEN 'IMPORT_CHARGE' THEN 'PURCHASE_DOCUMENT' ELSE 'TREASURY_TRANSACTION' END,
         e.document_number::text, e.source_id, c.sequence_no,
         jsonb_build_object('table', 'tax_entries', 'entry', e.id, 'expected', least(e.original_period, e.declared_period), 'found', e.declared_period)
    FROM entry e
    JOIN dossiers o ON o.tenant_id = p_tenant AND o.id = p_dossier
    -- Only where the entry was written together with its document. TVA of services comes later.
    LEFT JOIN isca_chain_entries c ON c.tenant_id = p_tenant AND c.record_id = e.source_id AND e.reverses_id IS NULL
         AND CASE e.source WHEN 'SALES_DOCUMENT' THEN c.record_type = 'SALES_DOCUMENT' AND e.source_line_key ~ ':\d{4}-\d{2}-\d{2}$'
               WHEN 'PURCHASE_DOCUMENT' THEN c.record_type = 'PURCHASE_DOCUMENT'
               WHEN 'IMPORT_CHARGE' THEN c.record_type = 'PURCHASE_DOCUMENT'
               WHEN 'PAYROLL_RUN' THEN c.record_type = 'PAYROLL_RUN' ELSE false END
   WHERE e.declared_period < e.original_period
      OR e.is_late <> (e.declared_period <> e.original_period)
      OR EXISTS (
           SELECT 1 FROM generate_series(e.original_period::timestamp, e.declared_period::timestamp - interval '1 month', interval '1 month') AS skipped (month)
            WHERE NOT EXISTS (
                    SELECT 1 FROM filed f
                     WHERE f.period = skipped.month::date
                       AND CASE WHEN f.chain_id = c.chain_id THEN f.sequence_no < c.sequence_no
                             ELSE coalesce(uuid_extract_timestamp(f.entry_id) <= uuid_extract_timestamp(e.id) + interval '1 hour', true) END)
              -- Purchases from before the company came to Zaki: those returns were filed elsewhere.
              AND NOT (e.kind = 'TVA_DEDUCTIBLE' AND skipped.month < date_trunc('month', o.created_at AT TIME ZONE 'Africa/Algiers')))

  -- The entries of a filed month still add up to what was filed. A return being corrected is left
  -- out until it is filed again, because its month is open meanwhile.
  UNION ALL
  SELECT 'G50_FILING', to_char(f.period, 'YYYY-MM'), f.id, f.sequence_no,
         jsonb_build_object('table', 'tax_entries', 'expected', concat_ws(' / ', f.turnover_ht, f.tva_collected, f.tva_regularisation, f.tva_deductible, f.tva_deductible_late, f.stamp_duty, f.irg_salaries),
                            'found', concat_ws(' / ', s.turnover, s.collected, s.regularisation, s.deductible, s.late, s.stamp, s.irg))
    FROM filed f
    LEFT JOIN month_sum s ON s.period = f.period
   WHERE NOT EXISTS (SELECT 1 FROM g50_filings n
                      WHERE n.tenant_id = p_tenant AND n.dossier_id = p_dossier AND n.period = f.period AND n.revision > f.revision)
     AND (f.turnover_ht, f.tva_collected, f.tva_regularisation, f.tva_deductible, f.tva_deductible_late, f.stamp_duty, f.irg_salaries)
           IS DISTINCT FROM (coalesce(s.turnover, 0), coalesce(s.collected, 0), coalesce(s.regularisation, 0), coalesce(s.deductible, 0), coalesce(s.late, 0), coalesce(s.stamp, 0), coalesce(s.irg, 0))

  -- TVA of services falls due in proportion to what is settled, as `serviceTvaDue` computes it.
  UNION ALL
  SELECT 'SALES_DOCUMENT', d.number::text, d.id, d.sequence_no,
         jsonb_build_object('table', 'tax_entries', 'tva_code', d.tva_code, 'expected', concat_ws(' / ', due.base, due.tva), 'found', concat_ws(' / ', s.base, s.tva))
    FROM (SELECT x.id, x.number, x.sequence_no, t.tva_code, t.service_ht, t.service_tva, l.id AS ledger_id,
                 x.total_ttc + x.packaging_deposit_total AS owed, CASE x.type WHEN 'AVOIR' THEN -1 ELSE 1 END AS sign
            FROM sales_documents x
            JOIN sales_document_taxes t ON t.tenant_id = p_tenant AND t.document_id = x.id AND t.service_ht > 0
            JOIN partner_ledger_entries l ON l.tenant_id = p_tenant AND l.sales_document_id = x.id AND l.kind IN ('FACTURE', 'AVOIR')
           WHERE x.tenant_id = p_tenant AND x.dossier_id = p_dossier AND x.status = 'VALIDATED' AND x.type IN ('FACTURE', 'AVOIR')) d
   CROSS JOIN LATERAL (SELECT coalesce(sum(a.amount), 0) AS settled FROM settlement_allocations a
                        WHERE a.tenant_id = p_tenant AND d.ledger_id IN (a.debit_entry_id, a.credit_entry_id)) p
   CROSS JOIN LATERAL (SELECT d.sign * CASE WHEN p.settled >= d.owed THEN d.service_ht ELSE round((d.service_ht * p.settled)::numeric(60, 20) / d.owed, 2) END AS base,
                              d.sign * CASE WHEN p.settled >= d.owed THEN d.service_tva ELSE round((d.service_tva * p.settled)::numeric(60, 20) / d.owed, 2) END AS tva) due
    LEFT JOIN service_sum s ON s.source_id = d.id AND s.tva_code = d.tva_code
   WHERE (due.base, due.tva) IS DISTINCT FROM (coalesce(s.base, 0), coalesce(s.tva, 0))
$$;
