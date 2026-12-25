-- Gapless numbering and the ISCA hash chain.
-- Formulas: docs/spec/fiscal-dz.md, section 4. The database recomputes every hash it stores,
-- so a wrong entry cannot be written even by a faulty application.

-- 1. Hash formulas -----------------------------------------------------------------------
CREATE FUNCTION zaki_sha256(txt text) RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS
$$ SELECT encode(sha256(convert_to(txt, 'UTF8')), 'hex') $$;

-- Explicit pattern and UTC, so the text never depends on the session settings.
CREATE FUNCTION zaki_instant(ts timestamptz) RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS
$$ SELECT to_char(ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;

CREATE FUNCTION zaki_chain_genesis(tenant uuid, dossier uuid, node uuid, chain uuid) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS
$$ SELECT zaki_sha256(concat_ws(E'\n', 'ZAKI-ISCA-1', 'GENESIS', tenant, dossier, node, chain)) $$;

CREATE FUNCTION zaki_record_hash(chain uuid, seq bigint, prev text, rtype text, rid uuid, occurred timestamptz, payload text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT AS
$$ SELECT zaki_sha256(concat_ws(E'\n', 'ZAKI-ISCA-1', chain, seq, prev, lower(rtype), rid, zaki_instant(occurred), payload)) $$;

CREATE FUNCTION zaki_seal_genesis(tenant uuid) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS
$$ SELECT zaki_sha256(concat_ws(E'\n', 'ZAKI-SEAL-1', 'GENESIS', tenant)) $$;

CREATE FUNCTION zaki_seal_hash(tenant uuid, seal_no bigint, prev text, sealed_at timestamptz, heads text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT AS
$$ SELECT zaki_sha256(concat_ws(E'\n', 'ZAKI-SEAL-1', tenant, seal_no, prev, zaki_instant(sealed_at), heads)) $$;

-- 2. Chain head --------------------------------------------------------------------------
CREATE FUNCTION zaki_guard_chain() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A hash chain cannot be deleted' USING ERRCODE = 'ZK010';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.head_sequence_no <> 0 OR NEW.head_hash <> NEW.genesis_hash
       OR NEW.genesis_hash <> zaki_chain_genesis(NEW.tenant_id, NEW.dossier_id, NEW.node_id, NEW.id) THEN
      RAISE EXCEPTION 'A chain must start at its genesis hash' USING ERRCODE = 'ZK010';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.dossier_id, NEW.id, NEW.node_id, NEW.genesis_hash)
     IS DISTINCT FROM (OLD.tenant_id, OLD.dossier_id, OLD.id, OLD.node_id, OLD.genesis_hash) THEN
    RAISE EXCEPTION 'The identity of a chain cannot change' USING ERRCODE = 'ZK010';
  END IF;
  -- The head only moves one step, onto an entry that exists.
  IF (NEW.head_sequence_no, NEW.head_hash) IS DISTINCT FROM (OLD.head_sequence_no, OLD.head_hash)
     AND NOT (NEW.head_sequence_no = OLD.head_sequence_no + 1 AND EXISTS (
       SELECT 1 FROM isca_chain_entries e WHERE e.tenant_id = NEW.tenant_id AND e.chain_id = NEW.id
         AND e.sequence_no = NEW.head_sequence_no AND e.record_hash = NEW.head_hash AND e.prev_hash = OLD.head_hash)) THEN
    RAISE EXCEPTION 'The chain head can only move to the next entry' USING ERRCODE = 'ZK010';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard BEFORE INSERT OR UPDATE OR DELETE ON isca_chains FOR EACH ROW EXECUTE FUNCTION zaki_guard_chain();
CREATE TRIGGER trg_no_truncate BEFORE TRUNCATE ON isca_chains FOR EACH STATEMENT EXECUTE FUNCTION zaki_no_truncate();

CREATE FUNCTION zaki_check_chain_entry() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c isca_chains;
BEGIN
  SELECT * INTO c FROM isca_chains WHERE tenant_id = NEW.tenant_id AND id = NEW.chain_id FOR NO KEY UPDATE;
  IF c.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Chain % is %', c.id, c.status USING ERRCODE = 'ZK011';
  END IF;
  IF NEW.sequence_no <> c.head_sequence_no + 1 THEN
    RAISE EXCEPTION 'SEQ_GAP: expected %, got %', c.head_sequence_no + 1, NEW.sequence_no USING ERRCODE = 'ZK011';
  END IF;
  IF NEW.prev_hash <> c.head_hash THEN
    RAISE EXCEPTION 'PREV_MISMATCH at %', NEW.sequence_no USING ERRCODE = 'ZK011';
  END IF;
  IF NEW.payload_hash <> zaki_sha256(NEW.canonical_text) THEN
    RAISE EXCEPTION 'PAYLOAD_MISMATCH at %', NEW.sequence_no USING ERRCODE = 'ZK011';
  END IF;
  IF NEW.record_hash <> zaki_record_hash(NEW.chain_id, NEW.sequence_no, NEW.prev_hash, NEW.record_type::text, NEW.record_id, NEW.occurred_at, NEW.payload_hash) THEN
    RAISE EXCEPTION 'RECORD_MISMATCH at %', NEW.sequence_no USING ERRCODE = 'ZK011';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_check BEFORE INSERT ON isca_chain_entries FOR EACH ROW EXECUTE FUNCTION zaki_check_chain_entry();

CREATE FUNCTION zaki_advance_chain() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE isca_chains SET head_sequence_no = NEW.sequence_no, head_hash = NEW.record_hash, updated_at = now()
   WHERE tenant_id = NEW.tenant_id AND id = NEW.chain_id;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_advance AFTER INSERT ON isca_chain_entries FOR EACH ROW EXECUTE FUNCTION zaki_advance_chain();

-- 3. Business rows and chain entries match, both ways, at commit --------------------------
CREATE FUNCTION zaki_check_row_chained() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM isca_chain_entries e
     WHERE e.tenant_id = NEW.tenant_id AND e.dossier_id = NEW.dossier_id AND e.chain_id = NEW.chain_id
       AND e.sequence_no = NEW.sequence_no AND e.record_type::text = TG_ARGV[0] AND e.record_id = NEW.id
       AND e.prev_hash = NEW.prev_hash AND e.record_hash = NEW.record_hash) THEN
    RAISE EXCEPTION 'ROW_UNCHAINED: % % has no matching chain entry', TG_TABLE_NAME, NEW.id USING ERRCODE = 'ZK012';
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION zaki_check_entry_row() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE t text; found_row boolean;
BEGIN
  t := CASE NEW.record_type::text
    WHEN 'SALES_DOCUMENT' THEN 'sales_documents' WHEN 'PURCHASE_DOCUMENT' THEN 'purchase_documents'
    WHEN 'STOCK_OPERATION' THEN 'stock_operations' WHEN 'TREASURY_TRANSACTION' THEN 'treasury_transactions'
    WHEN 'DAILY_CLOSING' THEN 'daily_closings' WHEN 'PAYROLL_RUN' THEN 'payroll_runs'
    WHEN 'G50_FILING' THEN 'g50_filings' WHEN 'ACCOUNTING_PERIOD_LOCK' THEN 'accounting_periods'
    WHEN 'CHAIN_EVENT' THEN 'isca_chain_events' END;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE tenant_id = $1 AND id = $2 AND record_hash = $3)', t)
    INTO found_row USING NEW.tenant_id, NEW.record_id, NEW.record_hash;
  IF NOT found_row THEN
    RAISE EXCEPTION 'ROW_MISSING: entry % points to no row in %', NEW.sequence_no, t USING ERRCODE = 'ZK012';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER trg_entry_row AFTER INSERT ON isca_chain_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION zaki_check_entry_row();

DO $$
DECLARE x text[];
BEGIN
  FOREACH x SLICE 1 IN ARRAY ARRAY[
    ['sales_documents', 'SALES_DOCUMENT', 'UPDATE OF status', 'WHEN (NEW.status = ''VALIDATED'')'],
    ['purchase_documents', 'PURCHASE_DOCUMENT', 'UPDATE OF status', 'WHEN (NEW.status = ''VALIDATED'')'],
    ['stock_operations', 'STOCK_OPERATION', 'UPDATE OF status', 'WHEN (NEW.status = ''VALIDATED'')'],
    ['payroll_runs', 'PAYROLL_RUN', 'UPDATE OF status', 'WHEN (NEW.status = ''VALIDATED'')'],
    ['g50_filings', 'G50_FILING', 'UPDATE OF status', 'WHEN (NEW.status = ''FILED'')'],
    ['accounting_periods', 'ACCOUNTING_PERIOD_LOCK', 'UPDATE OF status', 'WHEN (NEW.status = ''LOCKED'')'],
    ['treasury_transactions', 'TREASURY_TRANSACTION', '', ''],
    ['daily_closings', 'DAILY_CLOSING', '', ''],
    ['isca_chain_events', 'CHAIN_EVENT', '', '']]
  LOOP
    EXECUTE format('CREATE CONSTRAINT TRIGGER trg_row_chained AFTER INSERT %s ON %I DEFERRABLE INITIALLY DEFERRED FOR EACH ROW %s EXECUTE FUNCTION zaki_check_row_chained(%L)',
      CASE WHEN x[3] = '' THEN '' ELSE 'OR ' || x[3] END, x[1], x[4], x[2]);
  END LOOP;
END $$;

-- 4. Tenant seals ------------------------------------------------------------------------
CREATE FUNCTION zaki_check_seal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE last isca_tenant_seals;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('zaki-seal:' || NEW.tenant_id, 0));
  SELECT * INTO last FROM isca_tenant_seals WHERE tenant_id = NEW.tenant_id ORDER BY seal_no DESC LIMIT 1;
  IF NEW.seal_no <> coalesce(last.seal_no, 0) + 1
     OR NEW.prev_hash <> coalesce(last.seal_hash, zaki_seal_genesis(NEW.tenant_id))
     OR NEW.heads_hash <> zaki_sha256(NEW.heads_text)
     OR NEW.seal_hash <> zaki_seal_hash(NEW.tenant_id, NEW.seal_no, NEW.prev_hash, NEW.sealed_at, NEW.heads_hash) THEN
    RAISE EXCEPTION 'SEAL_MISMATCH at seal %', NEW.seal_no USING ERRCODE = 'ZK013';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_check BEFORE INSERT ON isca_tenant_seals FOR EACH ROW EXECUTE FUNCTION zaki_check_seal();

-- 5. Numbering ---------------------------------------------------------------------------
CREATE FUNCTION zaki_guard_series() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A numbering series cannot be deleted' USING ERRCODE = 'ZK020';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.last_value <> 0 THEN RAISE EXCEPTION 'A series starts at 0' USING ERRCODE = 'ZK020'; END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'CLOSED' THEN
    RAISE EXCEPTION 'Series % is closed and is never resumed', OLD.series_code USING ERRCODE = 'ZK020';
  END IF;
  IF (NEW.tenant_id, NEW.dossier_id, NEW.id, NEW.document_type, NEW.fiscal_year, NEW.series_code, NEW.prefix, NEW.owner_node_id, NEW.padding)
     IS DISTINCT FROM (OLD.tenant_id, OLD.dossier_id, OLD.id, OLD.document_type, OLD.fiscal_year, OLD.series_code, OLD.prefix, OLD.owner_node_id, OLD.padding) THEN
    RAISE EXCEPTION 'The identity of a series cannot change' USING ERRCODE = 'ZK020';
  END IF;
  IF NEW.last_value NOT IN (OLD.last_value, OLD.last_value + 1) THEN
    RAISE EXCEPTION 'A series advances by one: % to %', OLD.last_value, NEW.last_value USING ERRCODE = 'ZK020';
  END IF;
  IF NEW.last_issue_date IS DISTINCT FROM OLD.last_issue_date AND (NEW.last_issue_date IS NULL OR NEW.last_issue_date < OLD.last_issue_date) THEN
    RAISE EXCEPTION 'DATE_REGRESSION: the last document of the series is dated %', OLD.last_issue_date USING ERRCODE = 'ZK021';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard BEFORE INSERT OR UPDATE OR DELETE ON numbering_series FOR EACH ROW EXECUTE FUNCTION zaki_guard_series();
CREATE TRIGGER trg_no_truncate BEFORE TRUNCATE ON numbering_series FOR EACH STATEMENT EXECUTE FUNCTION zaki_no_truncate();

-- Takes the next number. The row lock serialises concurrent validations.
CREATE FUNCTION zaki_take_number(p_tenant uuid, p_series uuid, p_issue_date date, OUT number_value bigint, OUT number text)
LANGUAGE plpgsql AS $$
DECLARE s numbering_series;
BEGIN
  UPDATE numbering_series SET last_value = last_value + 1, last_issue_date = p_issue_date, updated_at = now()
   WHERE tenant_id = p_tenant AND id = p_series RETURNING * INTO s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown series %', p_series USING ERRCODE = 'ZK020'; END IF;
  number_value := s.last_value;
  -- lpad would cut a value longer than the padding, hence greatest().
  number := concat_ws('-', s.prefix, CASE WHEN s.series_code <> 'MAIN' THEN s.series_code END, s.fiscal_year,
                      lpad(s.last_value::text, greatest(s.padding, length(s.last_value::text)), '0'));
END $$;

-- At commit, the number just taken belongs to a document. A gap therefore cannot commit.
CREATE FUNCTION zaki_check_number_used() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE t text; used boolean;
BEGIN
  t := CASE NEW.document_type::text
    WHEN 'PAYMENT_RECEIPT' THEN 'payments' WHEN 'PAYMENT_OUT' THEN 'payments'
    WHEN 'STOCK_OPERATION' THEN 'stock_operations' WHEN 'STOCK_TRANSFER' THEN 'stock_transfers'
    WHEN 'INVENTORY_COUNT' THEN 'inventory_counts'
    WHEN 'BON_COMMANDE' THEN 'purchase_documents' WHEN 'BON_RECEPTION' THEN 'purchase_documents'
    WHEN 'FACTURE_FOURNISSEUR' THEN 'purchase_documents' WHEN 'AVOIR_FOURNISSEUR' THEN 'purchase_documents'
    ELSE 'sales_documents' END;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE tenant_id = $1 AND dossier_id = $2 AND series_id = $3 AND number_value = $4)', t)
    INTO used USING NEW.tenant_id, NEW.dossier_id, NEW.id, NEW.last_value;
  IF NOT used THEN
    RAISE EXCEPTION 'NUMBER_GAP: number % of series % % was taken but not used', NEW.last_value, NEW.prefix, NEW.series_code USING ERRCODE = 'ZK021';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER trg_number_used AFTER UPDATE OF last_value ON numbering_series
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.last_value <> OLD.last_value) EXECUTE FUNCTION zaki_check_number_used();

-- A row that receives a number matches its series: type, year, date and printed text.
-- Arguments: the date column, then the allowed series types, or 'type' to read the row's own.
CREATE FUNCTION zaki_check_numbered_row() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s numbering_series; r jsonb := to_jsonb(NEW); d date; expected text;
BEGIN
  SELECT * INTO s FROM numbering_series WHERE tenant_id = NEW.tenant_id AND dossier_id = NEW.dossier_id AND id = NEW.series_id;
  d := (r ->> TG_ARGV[0])::date;
  expected := concat_ws('-', s.prefix, CASE WHEN s.series_code <> 'MAIN' THEN s.series_code END, s.fiscal_year,
                        lpad(NEW.number_value::text, greatest(s.padding, length(NEW.number_value::text)), '0'));
  IF NEW.number_value > s.last_value OR NEW.number IS DISTINCT FROM expected OR extract(year FROM d) <> s.fiscal_year
     OR s.document_type::text <> ALL (string_to_array(CASE TG_ARGV[1] WHEN 'type' THEN r ->> 'type' ELSE TG_ARGV[1] END, ','))
     OR (r ? 'fiscal_year' AND (r ->> 'fiscal_year')::int IS DISTINCT FROM s.fiscal_year) THEN
    RAISE EXCEPTION 'Number % does not match series % %', NEW.number, s.prefix, s.series_code USING ERRCODE = 'ZK021';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_numbered BEFORE INSERT OR UPDATE OF number, number_value, series_id ON sales_documents
  FOR EACH ROW WHEN (NEW.number_value IS NOT NULL) EXECUTE FUNCTION zaki_check_numbered_row('issue_date', 'type');
CREATE TRIGGER trg_numbered BEFORE INSERT OR UPDATE OF number, number_value, series_id ON purchase_documents
  FOR EACH ROW WHEN (NEW.number_value IS NOT NULL) EXECUTE FUNCTION zaki_check_numbered_row('issue_date', 'type');
CREATE TRIGGER trg_numbered BEFORE INSERT OR UPDATE OF number, number_value, series_id ON payments
  FOR EACH ROW WHEN (NEW.number_value IS NOT NULL) EXECUTE FUNCTION zaki_check_numbered_row('payment_date', 'PAYMENT_RECEIPT,PAYMENT_OUT');
CREATE TRIGGER trg_numbered BEFORE INSERT OR UPDATE OF number, number_value, series_id ON stock_operations
  FOR EACH ROW WHEN (NEW.number_value IS NOT NULL) EXECUTE FUNCTION zaki_check_numbered_row('operation_date', 'STOCK_OPERATION');
CREATE TRIGGER trg_numbered BEFORE INSERT OR UPDATE OF number, number_value, series_id ON stock_transfers
  FOR EACH ROW WHEN (NEW.number_value IS NOT NULL) EXECUTE FUNCTION zaki_check_numbered_row('transfer_date', 'STOCK_TRANSFER');
CREATE TRIGGER trg_numbered BEFORE INSERT OR UPDATE OF number, number_value, series_id ON inventory_counts
  FOR EACH ROW WHEN (NEW.number_value IS NOT NULL) EXECUTE FUNCTION zaki_check_numbered_row('count_date', 'INVENTORY_COUNT');

-- 6. A validated sales document is complete, checked at commit ----------------------------
CREATE FUNCTION zaki_check_sales_document() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE lines int; ht numeric; base numeric; tva numeric; parties int; o sales_documents; credited numeric;
BEGIN
  SELECT count(*), coalesce(sum(line_ht), 0) INTO lines, ht FROM sales_document_lines WHERE tenant_id = NEW.tenant_id AND document_id = NEW.id;
  SELECT coalesce(sum(base_ht), 0), coalesce(sum(tva_amount), 0) INTO base, tva FROM sales_document_taxes WHERE tenant_id = NEW.tenant_id AND document_id = NEW.id;
  IF lines = 0 OR ht <> NEW.total_ht OR base <> NEW.total_ht OR tva <> NEW.total_tva THEN
    RAISE EXCEPTION 'TOTALS_MISMATCH on %: % lines, HT % / % / %, TVA % / %', NEW.number, lines, NEW.total_ht, ht, base, NEW.total_tva, tva USING ERRCODE = 'ZK030';
  END IF;
  SELECT count(*) INTO parties FROM sales_document_parties WHERE tenant_id = NEW.tenant_id AND document_id = NEW.id;
  IF parties <> 2 THEN
    RAISE EXCEPTION 'Document % needs its seller and buyer snapshot', NEW.number USING ERRCODE = 'ZK030';
  END IF;
  IF NEW.type = 'AVOIR' THEN
    -- Lock the invoice so that two concurrent avoirs cannot over-credit it. NO KEY, because
    -- a full lock would deadlock with the foreign key checks of the other avoirs.
    SELECT * INTO o FROM sales_documents WHERE tenant_id = NEW.tenant_id AND id = NEW.corrects_id FOR NO KEY UPDATE;
    IF o.type <> 'FACTURE' OR o.status <> 'VALIDATED' OR o.partner_id <> NEW.partner_id THEN
      RAISE EXCEPTION 'An avoir corrects a validated FACTURE of the same client' USING ERRCODE = 'ZK031';
    END IF;
    SELECT sum(total_ttc) INTO credited FROM sales_documents
     WHERE tenant_id = NEW.tenant_id AND corrects_id = NEW.corrects_id AND type = 'AVOIR' AND status = 'VALIDATED';
    IF credited > o.total_ttc THEN
      RAISE EXCEPTION 'Avoirs of % exceed the invoice total: % > %', o.number, credited, o.total_ttc USING ERRCODE = 'ZK031';
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER trg_complete AFTER INSERT OR UPDATE OF status ON sales_documents
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.status = 'VALIDATED') EXECUTE FUNCTION zaki_check_sales_document();

-- Stock never moves without a validated operation.
CREATE FUNCTION zaki_check_movement_operation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM stock_operations WHERE tenant_id = NEW.tenant_id AND id = NEW.operation_id AND status = 'VALIDATED') THEN
    RAISE EXCEPTION 'Stock movement % belongs to an operation that is not validated', NEW.id USING ERRCODE = 'ZK032';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER trg_operation_validated AFTER INSERT ON stock_movements
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION zaki_check_movement_operation();

-- 7. A filed G50 closes its month --------------------------------------------------------
CREATE FUNCTION zaki_check_tax_period() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  SELECT status::text INTO st FROM g50_filings
   WHERE tenant_id = NEW.tenant_id AND dossier_id = NEW.dossier_id AND period = NEW.declared_period
   ORDER BY revision DESC LIMIT 1 FOR SHARE;
  IF st = 'FILED' THEN
    RAISE EXCEPTION 'The G50 of % is filed: declare this entry in the next open period', to_char(NEW.declared_period, 'YYYY-MM') USING ERRCODE = 'ZK033';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_open_period BEFORE INSERT ON tax_entries FOR EACH ROW EXECUTE FUNCTION zaki_check_tax_period();

-- 8. Verifier ----------------------------------------------------------------------------
-- Recomputes a chain from its stored text and returns every defect. An empty result means
-- the chain is intact. The API verifier also re-serialises the business rows.
CREATE FUNCTION zaki_verify_chain(p_tenant uuid, p_chain uuid) RETURNS TABLE (sequence_no bigint, code text, detail text)
LANGUAGE sql STABLE AS $$
  WITH c AS (SELECT * FROM isca_chains WHERE tenant_id = p_tenant AND id = p_chain),
  e AS (
    SELECT x.*, lag(x.sequence_no) OVER w AS before_no, lag(x.record_hash) OVER w AS before_hash
      FROM isca_chain_entries x WHERE x.tenant_id = p_tenant AND x.chain_id = p_chain WINDOW w AS (ORDER BY x.sequence_no)),
  f AS (
    SELECT e.sequence_no, 'SEQ_GAP' AS code, 'previous entry is ' || coalesce(e.before_no, 0) AS detail FROM e
     WHERE e.sequence_no <> coalesce(e.before_no, 0) + 1
    UNION ALL
    SELECT e.sequence_no, 'PREV_MISMATCH', e.prev_hash FROM e CROSS JOIN c WHERE e.prev_hash <> coalesce(e.before_hash, c.genesis_hash)
    UNION ALL
    SELECT e.sequence_no, 'PAYLOAD_MISMATCH', e.payload_hash FROM e WHERE e.payload_hash <> zaki_sha256(e.canonical_text)
    UNION ALL
    SELECT e.sequence_no, 'RECORD_MISMATCH', e.record_hash FROM e
     WHERE e.record_hash <> zaki_record_hash(e.chain_id, e.sequence_no, e.prev_hash, e.record_type::text, e.record_id, e.occurred_at, e.payload_hash)
    UNION ALL
    SELECT c.head_sequence_no, 'HEAD_MISMATCH', c.head_hash FROM c
     WHERE (c.head_sequence_no, c.head_hash) IS DISTINCT FROM
           (coalesce((SELECT max(e.sequence_no) FROM e), 0), coalesce((SELECT e.record_hash FROM e ORDER BY e.sequence_no DESC LIMIT 1), c.genesis_hash))
    UNION ALL
    SELECT NULL, 'CHAIN_MISSING', p_chain::text WHERE NOT EXISTS (SELECT 1 FROM c))
  SELECT * FROM f ORDER BY 1 NULLS FIRST, 2
$$;
