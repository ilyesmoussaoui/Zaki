-- Customs works out the TVA on the value of the goods with the duties, while the receipt only owes
-- the duties. Its total, and that of the avoir that cancels it, is compared with its lines: the TVA
-- base made every import look like changed accounts.
CREATE OR REPLACE FUNCTION zaki_audit_totals(p_tenant uuid, p_dossier uuid)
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
        ELSE 't.document_id IS NOT NULL AND (d.total_ht, d.total_tva) IS DISTINCT FROM (CASE WHEN EXISTS (
                SELECT 1 FROM import_charge_documents i
                 WHERE i.tenant_id = d.tenant_id AND i.dossier_id = d.dossier_id AND i.kind = ''CUSTOMS''
                   AND i.purchase_document_id IN (d.id, d.corrects_id)
              ) THEN coalesce(l.ht, 0) ELSE t.base END, t.tva)' END)
      USING p_tenant, p_dossier;
  END LOOP;
END $$;
