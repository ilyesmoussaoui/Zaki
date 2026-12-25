-- The hashed text of a document does not hold what is derived from it: its lines in `tax_entries`,
-- which are the only source of the G50 and of the client statement, and its lines in the partners'
-- ledger. Somebody with full access to the database could therefore lower the TVA of a month, or
-- forgive a debt, and every chain stayed valid. This compares both with the hashed rows they come
-- from. `detail` names the table, and what the hashed row asks for beside what is there.
--
-- What it cannot see: which month a late entry should have gone to, and how much TVA of services
-- a payment made due. For the latter it only checks that the whole is never exceeded.
CREATE FUNCTION zaki_audit_derived(p_tenant uuid, p_dossier uuid)
RETURNS TABLE (record_type text, document text, record_id uuid, sequence_no bigint, detail jsonb)
LANGUAGE sql STABLE AS $$
  WITH entry AS (
    SELECT * FROM tax_entries WHERE tenant_id = p_tenant AND dossier_id = p_dossier
  ), ledger AS (
    SELECT * FROM partner_ledger_entries WHERE tenant_id = p_tenant AND dossier_id = p_dossier
  ), sale AS (
    SELECT d.*, CASE d.type WHEN 'AVOIR' THEN -1 ELSE 1 END AS sign, p.nif AS buyer_nif
      FROM sales_documents d
      LEFT JOIN sales_document_parties p ON p.tenant_id = d.tenant_id AND p.document_id = d.id AND p.role = 'BUYER'
     WHERE d.tenant_id = p_tenant AND d.dossier_id = p_dossier AND d.status = 'VALIDATED' AND d.type IN ('FACTURE', 'AVOIR')
  ), purchase AS (
    SELECT d.*, CASE d.type WHEN 'AVOIR_FOURNISSEUR' THEN -1 ELSE 1 END AS sign
      FROM purchase_documents d
     WHERE d.tenant_id = p_tenant AND d.dossier_id = p_dossier AND d.status = 'VALIDATED'
       AND d.type IN ('FACTURE_FOURNISSEUR', 'AVOIR_FOURNISSEUR')
  ),

  -- TVA collected. Goods have one entry per rate and day of delivery, which the key repeats.
  -- Services have one per settlement.
  sale_tax AS (
    SELECT t.document_id, t.tva_code, t.tva_rate, t.base_ht - t.service_ht AS base, t.tva_amount - t.service_tva AS tva,
           t.service_ht, t.service_tva
      FROM sales_document_taxes t WHERE t.tenant_id = p_tenant AND t.dossier_id = p_dossier
  ), sale_entry AS (
    SELECT e.*, e.source_line_key ~ ':\d{4}-\d{2}-\d{2}$' AS is_goods FROM entry e
     WHERE e.source = 'SALES_DOCUMENT' AND e.reverses_id IS NULL
  ), sale_sum AS (
    SELECT source_id, tva_code,
           coalesce(sum(base_ht) FILTER (WHERE is_goods), 0) AS base, coalesce(sum(tax_amount) FILTER (WHERE is_goods), 0) AS tva,
           coalesce(sum(base_ht) FILTER (WHERE NOT is_goods), 0) AS service_ht, coalesce(sum(tax_amount) FILTER (WHERE NOT is_goods), 0) AS service_tva
      FROM sale_entry GROUP BY 1, 2
  )
  SELECT 'SALES_DOCUMENT', d.number::text, d.id, d.sequence_no,
         jsonb_build_object('table', 'tax_entries', 'tva_code', coalesce(t.tva_code, s.tva_code),
                            'expected', concat_ws(' / ', coalesce(t.base, 0) * d.sign, coalesce(t.tva, 0) * d.sign),
                            'found', concat_ws(' / ', coalesce(s.base, 0), coalesce(s.tva, 0)))
    FROM sale d
    JOIN (sale_tax t FULL JOIN sale_sum s ON s.source_id = t.document_id AND s.tva_code = t.tva_code)
      ON d.id = coalesce(t.document_id, s.source_id)
   WHERE (coalesce(t.base, 0) * d.sign, coalesce(t.tva, 0) * d.sign) IS DISTINCT FROM (coalesce(s.base, 0), coalesce(s.tva, 0))
      OR coalesce(s.service_ht, 0) * d.sign NOT BETWEEN 0 AND coalesce(t.service_ht, 0)
      OR coalesce(s.service_tva, 0) * d.sign NOT BETWEEN 0 AND coalesce(t.service_tva, 0)
  UNION ALL
  SELECT 'SALES_DOCUMENT', coalesce(d.number, e.document_number)::text, e.source_id, d.sequence_no,
         jsonb_build_object('table', 'tax_entries', 'entry', e.id, 'expected', concat_ws(' / ', d.number, d.issue_date, d.partner_id, d.buyer_nif, t.tva_rate),
                            'found', concat_ws(' / ', e.document_number, e.document_date, e.partner_id, e.partner_nif, e.rate))
    FROM sale_entry e
    LEFT JOIN sale d ON d.id = e.source_id
    LEFT JOIN sale_tax t ON t.document_id = e.source_id AND t.tva_code = e.tva_code
   WHERE (e.kind::text, e.document_number, e.document_date, e.partner_id, e.partner_nif, e.rate)
           IS DISTINCT FROM ('TVA_COLLECTED', d.number, d.issue_date, d.partner_id, d.buyer_nif, t.tva_rate)
      OR (e.is_goods AND e.tax_point_date::text <> right(e.source_line_key, 10))

  -- TVA on purchases, proved by the invoice or by the customs declaration.
  UNION ALL
  SELECT 'PURCHASE_DOCUMENT', d.number::text, d.id, d.sequence_no,
         jsonb_build_object('table', 'tax_entries', 'tva_code', t.tva_code,
                            'expected', concat_ws(' / ', d.supplier_date, t.tva_rate, t.base_ht * d.sign, t.tva_amount * d.sign),
                            'found', concat_ws(' / ', e.tax_point_date, e.rate, e.base_ht, e.tax_amount))
    FROM purchase d
    JOIN purchase_document_taxes t ON t.tenant_id = p_tenant AND t.document_id = d.id
    LEFT JOIN entry e ON e.source IN ('PURCHASE_DOCUMENT', 'IMPORT_CHARGE') AND e.source_id = d.id AND e.source_line_key = t.tva_code
         AND e.reverses_id IS NULL
   WHERE d.supplier_number IS NOT NULL AND d.supplier_date IS NOT NULL
     AND (e.kind::text, e.tax_point_date, e.document_number, e.partner_id, e.rate, e.base_ht, e.tax_amount)
           IS DISTINCT FROM ('TVA_DEDUCTIBLE', d.supplier_date, d.supplier_number, d.partner_id, t.tva_rate, t.base_ht * d.sign, t.tva_amount * d.sign)
  UNION ALL
  SELECT 'PURCHASE_DOCUMENT', e.document_number::text, e.source_id, NULL,
         jsonb_build_object('table', 'tax_entries', 'entry', e.id, 'expected', '', 'found', concat_ws(' / ', e.base_ht, e.tax_amount))
    FROM entry e
   WHERE e.source IN ('PURCHASE_DOCUMENT', 'IMPORT_CHARGE') AND e.reverses_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM purchase d JOIN purchase_document_taxes t ON t.tenant_id = p_tenant AND t.document_id = d.id
                      WHERE d.id = e.source_id AND t.tva_code = e.source_line_key)

  -- TVA of expenses. An expense without a proper invoice has no entry, so only what is there counts.
  UNION ALL
  SELECT 'TREASURY_TRANSACTION', e.document_number::text, e.source_id, NULL,
         jsonb_build_object('table', 'tax_entries', 'entry', e.id, 'expected', concat_ws(' / ', x.amount_ht, x.tva_amount), 'found', concat_ws(' / ', e.base_ht, e.tax_amount))
    FROM entry e LEFT JOIN expenses x ON x.tenant_id = p_tenant AND x.id = e.source_id AND x.status = 'VALIDATED'
   WHERE e.source = 'EXPENSE' AND e.reverses_id IS NULL
     AND (e.kind::text, e.tva_code, e.base_ht, e.tax_amount) IS DISTINCT FROM ('TVA_DEDUCTIBLE', x.tva_code, x.amount_ht, x.tva_amount)

  -- Stamp duty of receipts.
  UNION ALL
  SELECT 'TREASURY_TRANSACTION', coalesce(p.number, e.document_number)::text, coalesce(p.id, e.source_id), NULL,
         jsonb_build_object('table', 'tax_entries', 'expected', concat_ws(' / ', p.payment_date, p.amount, p.stamp_duty),
                            'found', concat_ws(' / ', e.tax_point_date, e.base_ht, e.tax_amount))
    FROM (SELECT * FROM payments WHERE tenant_id = p_tenant AND dossier_id = p_dossier AND direction = 'IN' AND stamp_duty > 0
             AND status = 'VALIDATED') p
    FULL JOIN (SELECT * FROM entry WHERE source = 'PAYMENT' AND reverses_id IS NULL) e ON e.source_id = p.id
   WHERE (e.kind::text, e.tax_point_date, e.document_number, e.partner_id, e.base_ht, e.tax_amount)
           IS DISTINCT FROM ('STAMP_DUTY', p.payment_date, p.number, p.partner_id, p.amount, p.stamp_duty)

  -- IRG withheld from salaries.
  UNION ALL
  SELECT 'PAYROLL_RUN', coalesce(e.document_number, coalesce(r.id, e.source_id)::text), coalesce(r.id, e.source_id), r.sequence_no,
         jsonb_build_object('table', 'tax_entries', 'expected', concat_ws(' / ', r.base, r.tax), 'found', concat_ws(' / ', e.base_ht, e.tax_amount))
    FROM (SELECT x.id, x.sequence_no, sum(s.irg_base) AS base, sum(s.irg_amount) AS tax
            FROM payroll_runs x JOIN payslips s ON s.tenant_id = x.tenant_id AND s.run_id = x.id
           WHERE x.tenant_id = p_tenant AND x.dossier_id = p_dossier AND x.status = 'VALIDATED'
           GROUP BY 1, 2 HAVING sum(s.irg_base) <> 0 OR sum(s.irg_amount) <> 0) r
    FULL JOIN (SELECT * FROM entry WHERE source = 'PAYROLL_RUN' AND reverses_id IS NULL) e ON e.source_id = r.id
   WHERE (e.kind::text, e.base_ht, e.tax_amount) IS DISTINCT FROM ('IRG_WITHHELD', r.base, r.tax)

  -- An entry that undoes or regularises another one repeats what it was about.
  UNION ALL
  SELECT 'TREASURY_TRANSACTION', e.document_number::text, e.source_id, NULL,
         jsonb_build_object('table', 'tax_entries', 'entry', e.id, 'expected', concat_ws(' / ', o.base_ht, o.tax_amount), 'found', concat_ws(' / ', e.base_ht, e.tax_amount))
    FROM entry e LEFT JOIN entry o ON o.id = e.reverses_id
   WHERE e.reverses_id IS NOT NULL
     AND CASE WHEN e.kind = 'TVA_REGULARISATION' AND o.kind = 'TVA_DEDUCTIBLE'
           -- Only what was deducted is paid back, so a pro rata makes it less.
           THEN e.base_ht <> o.base_ht OR abs(e.tax_amount) > abs(o.tax_amount) OR (o.prorata_rate IS NULL AND e.tax_amount <> o.tax_amount)
           ELSE (e.kind, e.tva_code, e.base_ht, e.tax_amount) IS DISTINCT FROM (o.kind, o.tva_code, -o.base_ht, -o.tax_amount) END

  -- The month an entry belongs to is that of its tax point.
  UNION ALL
  SELECT CASE e.source WHEN 'SALES_DOCUMENT' THEN 'SALES_DOCUMENT' WHEN 'PAYROLL_RUN' THEN 'PAYROLL_RUN' WHEN 'PURCHASE_DOCUMENT' THEN 'PURCHASE_DOCUMENT'
              WHEN 'IMPORT_CHARGE' THEN 'PURCHASE_DOCUMENT' ELSE 'TREASURY_TRANSACTION' END,
         e.document_number::text, e.source_id, NULL,
         jsonb_build_object('table', 'tax_entries', 'entry', e.id, 'expected', date_trunc('month', e.tax_point_date)::date, 'found', e.original_period)
    FROM entry e WHERE e.original_period <> date_trunc('month', e.tax_point_date)::date

  -- What clients and suppliers owe.
  UNION ALL
  SELECT x.record_type, x.number, x.id, x.sequence_no,
         jsonb_build_object('table', 'partner_ledger_entries', 'expected', concat_ws(' / ', x.partner_id, x.owed), 'found', concat_ws(' / ', l.partner_id, l.amount))
    FROM (SELECT 'SALES_DOCUMENT' AS record_type, number::text, id, sequence_no, partner_id, 'CUSTOMER' AS side, (total_ttc + packaging_deposit_total) * sign AS owed FROM sale
          UNION ALL
          SELECT 'PURCHASE_DOCUMENT', number::text, id, sequence_no, partner_id, 'SUPPLIER', net_payable * sign FROM purchase) x
    LEFT JOIN ledger l ON l.kind IN ('FACTURE', 'AVOIR') AND coalesce(l.sales_document_id, l.purchase_document_id) = x.id
   WHERE CASE WHEN x.owed = 0 THEN l.id IS NOT NULL
           ELSE (l.partner_id, l.side::text, l.amount) IS DISTINCT FROM (x.partner_id, x.side, x.owed) END
  UNION ALL
  SELECT 'TREASURY_TRANSACTION', p.number::text, l.payment_id, NULL,
         jsonb_build_object('table', 'partner_ledger_entries', 'expected', concat_ws(' / ', p.partner_id, p.amount), 'found', concat_ws(' / ', l.partner_id, l.amount))
    FROM ledger l JOIN payments p ON p.tenant_id = p_tenant AND p.id = l.payment_id
   WHERE l.kind IN ('PAYMENT', 'REFUND') AND l.reverses_id IS NULL
     AND (l.partner_id, l.amount) IS DISTINCT FROM (p.partner_id, CASE l.kind WHEN 'REFUND' THEN p.amount ELSE -p.amount END)
  UNION ALL
  SELECT 'TREASURY_TRANSACTION', p.number::text, p.id, NULL,
         jsonb_build_object('table', 'partner_ledger_entries', 'expected', concat_ws(' / ', p.partner_id, p.amount), 'found', '')
    FROM payments p
   WHERE p.tenant_id = p_tenant AND p.dossier_id = p_dossier AND p.status = 'VALIDATED' AND p.partner_id IS NOT NULL AND p.expense_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM ledger l WHERE l.payment_id = p.id AND l.kind IN ('PAYMENT', 'REFUND'))
  UNION ALL
  SELECT 'TREASURY_TRANSACTION', coalesce(l.reference, l.label)::text, l.id, NULL,
         jsonb_build_object('table', 'partner_ledger_entries', 'expected', concat_ws(' / ', o.partner_id, -o.amount), 'found', concat_ws(' / ', l.partner_id, l.amount))
    FROM ledger l LEFT JOIN ledger o ON o.id = l.reverses_id
   WHERE l.reverses_id IS NOT NULL AND (l.partner_id, l.side, l.amount) IS DISTINCT FROM (o.partner_id, o.side, -o.amount)
$$;
