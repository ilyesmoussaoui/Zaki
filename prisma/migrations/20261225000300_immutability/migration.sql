-- Immutability. These triggers apply to every role, the table owner included.
--
-- How the application writes a validated document, in one transaction:
--   1. insert the header as DRAFT, then its lines
--   2. take the number: zaki_take_number(...)
--   3. insert the chain entry in isca_chain_entries
--   4. update the header to VALIDATED with its number and hash
-- From that moment the header, its children and the entry are frozen.

-- 1. Append-only tables ------------------------------------------------------------------
-- Optional arguments name the columns that may be filled once, from null to a value.
CREATE FUNCTION zaki_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o jsonb; n jsonb; c text;
BEGIN
  IF TG_OP = 'UPDATE' AND TG_NARGS > 0 THEN
    o := to_jsonb(OLD); n := to_jsonb(NEW);
    FOREACH c IN ARRAY TG_ARGV LOOP
      IF o -> c <> 'null'::jsonb AND o -> c IS DISTINCT FROM n -> c THEN
        RAISE EXCEPTION '%.% is already set', TG_TABLE_NAME, c USING ERRCODE = 'ZK001';
      END IF;
      o := o - c; n := n - c;
    END LOOP;
    IF o = n THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION '% is append-only: % refused', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'ZK001', HINT = 'Record a reversal or an avoir instead.';
END $$;

CREATE FUNCTION zaki_no_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'TRUNCATE is refused on %', TG_TABLE_NAME USING ERRCODE = 'ZK001';
END $$;

DO $$
DECLARE
  t text;
  append_only text[] := ARRAY[
    'platform_audit_logs', 'entitlement_snapshots', 'licenses', 'license_revocations', 'publisher_commitments',
    'audit_logs', 'print_template_versions', 'partner_verifications', 'document_prints',
    'stock_movements', 'packaging_deposit_movements', 'partner_ledger_entries', 'settlement_allocations',
    'instrument_events', 'daily_closings', 'daily_closing_lines',
    'isca_chain_entries', 'isca_chain_events', 'isca_tenant_seals', 'isca_seal_countersignatures',
    'chain_verifications', 'tax_entries', 'attendance_imports', 'hr_declarations', 'alert_events'];
BEGIN
  FOREACH t IN ARRAY append_only LOOP
    EXECUTE format('CREATE TRIGGER trg_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION zaki_append_only()', t);
  END LOOP;
END $$;
CREATE TRIGGER trg_append_only BEFORE UPDATE OR DELETE ON treasury_transactions
  FOR EACH ROW EXECUTE FUNCTION zaki_append_only('closing_id');
CREATE TRIGGER trg_append_only BEFORE UPDATE OR DELETE ON commission_accruals
  FOR EACH ROW EXECUTE FUNCTION zaki_append_only('statement_id');

-- 2. Rows that freeze when they reach a final status -------------------------------------
-- Arguments: final statuses separated by commas, then the projection columns that stay open.
CREATE FUNCTION zaki_freeze_final() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o jsonb := to_jsonb(OLD); n jsonb; i int;
BEGIN
  IF NOT (o ->> 'status') = ANY (string_to_array(TG_ARGV[0], ',')) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    n := to_jsonb(NEW);
    o := o - 'updated_at' - 'version'; n := n - 'updated_at' - 'version';
    FOR i IN 1 .. TG_NARGS - 1 LOOP o := o - TG_ARGV[i]; n := n - TG_ARGV[i]; END LOOP;
    IF o = n THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION '% % is % and cannot change', TG_TABLE_NAME, OLD.id, to_jsonb(OLD) ->> 'status'
    USING ERRCODE = 'ZK002', HINT = 'Record a reversal or an avoir instead.';
END $$;

CREATE TRIGGER trg_freeze BEFORE UPDATE OR DELETE ON sales_documents FOR EACH ROW
  EXECUTE FUNCTION zaki_freeze_final('VALIDATED,DISCARDED', 'settled_amount', 'credited_amount', 'settlement_status', 'cancellation_status', 'fulfilment_status', 'print_count', 'cost_total', 'margin_total');
CREATE TRIGGER trg_freeze BEFORE UPDATE OR DELETE ON purchase_documents FOR EACH ROW
  EXECUTE FUNCTION zaki_freeze_final('VALIDATED,DISCARDED', 'settled_amount', 'credited_amount', 'settlement_status', 'cancellation_status', 'fulfilment_status');
CREATE TRIGGER trg_freeze BEFORE UPDATE OR DELETE ON stock_operations     FOR EACH ROW EXECUTE FUNCTION zaki_freeze_final('VALIDATED,DISCARDED');
CREATE TRIGGER trg_freeze BEFORE UPDATE OR DELETE ON stock_transfers      FOR EACH ROW EXECUTE FUNCTION zaki_freeze_final('RECEIVED,DISCARDED');
CREATE TRIGGER trg_freeze BEFORE UPDATE OR DELETE ON inventory_counts     FOR EACH ROW EXECUTE FUNCTION zaki_freeze_final('VALIDATED,DISCARDED');
CREATE TRIGGER trg_freeze BEFORE UPDATE OR DELETE ON payments             FOR EACH ROW EXECUTE FUNCTION zaki_freeze_final('VALIDATED,DISCARDED');
CREATE TRIGGER trg_freeze BEFORE UPDATE OR DELETE ON expenses             FOR EACH ROW EXECUTE FUNCTION zaki_freeze_final('VALIDATED,DISCARDED');
CREATE TRIGGER trg_freeze BEFORE UPDATE OR DELETE ON g50_filings          FOR EACH ROW EXECUTE FUNCTION zaki_freeze_final('FILED', 'payment_id');
CREATE TRIGGER trg_freeze BEFORE UPDATE OR DELETE ON tax_statements       FOR EACH ROW EXECUTE FUNCTION zaki_freeze_final('FILED');
CREATE TRIGGER trg_freeze BEFORE UPDATE OR DELETE ON tour_reconciliations FOR EACH ROW EXECUTE FUNCTION zaki_freeze_final('VALIDATED');
CREATE TRIGGER trg_freeze BEFORE UPDATE OR DELETE ON payroll_runs         FOR EACH ROW EXECUTE FUNCTION zaki_freeze_final('VALIDATED,DISCARDED');
CREATE TRIGGER trg_freeze BEFORE UPDATE OR DELETE ON accounting_periods   FOR EACH ROW EXECUTE FUNCTION zaki_freeze_final('LOCKED');
CREATE TRIGGER trg_freeze BEFORE UPDATE OR DELETE ON journal_entries      FOR EACH ROW EXECUTE FUNCTION zaki_freeze_final('POSTED');

-- 3. Children of those rows --------------------------------------------------------------
-- Arguments: parent table, foreign key column, final statuses, columns that stay open.
-- FOR SHARE makes the check wait for a validation in progress on the parent.
CREATE FUNCTION zaki_freeze_child() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r jsonb; o jsonb; n jsonb; s text; i int;
BEGIN
  IF TG_OP = 'UPDATE' AND TG_NARGS > 3 THEN
    o := to_jsonb(OLD) - 'updated_at'; n := to_jsonb(NEW) - 'updated_at';
    FOR i IN 3 .. TG_NARGS - 1 LOOP o := o - TG_ARGV[i]; n := n - TG_ARGV[i]; END LOOP;
    IF o = n THEN RETURN NEW; END IF;
  END IF;
  FOREACH r IN ARRAY CASE TG_OP
    WHEN 'INSERT' THEN ARRAY[to_jsonb(NEW)]
    WHEN 'DELETE' THEN ARRAY[to_jsonb(OLD)]
    ELSE ARRAY[to_jsonb(OLD), to_jsonb(NEW)] END
  LOOP
    EXECUTE format('SELECT status::text FROM %I WHERE tenant_id = $1 AND id = $2 FOR SHARE', TG_ARGV[0])
      INTO s USING (r ->> 'tenant_id')::uuid, (r ->> TG_ARGV[1])::uuid;
    IF s = ANY (string_to_array(TG_ARGV[2], ',')) THEN
      RAISE EXCEPTION '% refused on %: its % is %', TG_OP, TG_TABLE_NAME, TG_ARGV[0], s USING ERRCODE = 'ZK002';
    END IF;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE x text[];
BEGIN
  FOREACH x SLICE 1 IN ARRAY ARRAY[
    ['sales_document_lines',      'sales_documents',      'document_id',       'VALIDATED,DISCARDED'],
    ['sales_document_taxes',      'sales_documents',      'document_id',       'VALIDATED,DISCARDED'],
    ['sales_document_parties',    'sales_documents',      'document_id',       'VALIDATED,DISCARDED'],
    ['sales_document_links',      'sales_documents',      'target_id',         'VALIDATED,DISCARDED'],
    ['purchase_document_lines',   'purchase_documents',   'document_id',       'VALIDATED,DISCARDED'],
    ['purchase_document_taxes',   'purchase_documents',   'document_id',       'VALIDATED,DISCARDED'],
    ['purchase_document_links',   'purchase_documents',   'target_id',         'VALIDATED,DISCARDED'],
    ['stock_transfer_lines',      'stock_transfers',      'transfer_id',       'RECEIVED,DISCARDED'],
    ['inventory_count_lines',     'inventory_counts',     'count_id',          'VALIDATED,DISCARDED'],
    ['g50_filing_lines',          'g50_filings',          'filing_id',         'FILED'],
    ['tax_statement_lines',       'tax_statements',       'statement_id',      'FILED'],
    ['tour_reconciliation_lines', 'tour_reconciliations', 'reconciliation_id', 'VALIDATED'],
    ['journal_entry_lines',       'journal_entries',      'entry_id',          'POSTED']]
  LOOP
    EXECUTE format('CREATE TRIGGER trg_freeze_child BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION zaki_freeze_child(%L, %L, %L)', x[1], x[2], x[3], x[4]);
  END LOOP;
END $$;
-- A payslip is paid after the run is validated, so payment_id stays open.
CREATE TRIGGER trg_freeze_child BEFORE INSERT OR UPDATE OR DELETE ON payslips
  FOR EACH ROW EXECUTE FUNCTION zaki_freeze_child('payroll_runs', 'run_id', 'VALIDATED,DISCARDED', 'payment_id');
-- Movements are inserted while the operation is still a draft in the same transaction.
CREATE TRIGGER trg_freeze_child BEFORE INSERT ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION zaki_freeze_child('stock_operations', 'operation_id', 'VALIDATED,DISCARDED');

-- Grandchildren: arguments are the parent table, its key column here, the grandparent
-- table, its key column in the parent, and the final statuses.
CREATE FUNCTION zaki_freeze_grandchild() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r jsonb; s text;
BEGIN
  FOREACH r IN ARRAY CASE TG_OP
    WHEN 'INSERT' THEN ARRAY[to_jsonb(NEW)]
    WHEN 'DELETE' THEN ARRAY[to_jsonb(OLD)]
    ELSE ARRAY[to_jsonb(OLD), to_jsonb(NEW)] END
  LOOP
    EXECUTE format('SELECT g.status::text FROM %I g JOIN %I p ON p.tenant_id = g.tenant_id AND p.%I = g.id WHERE p.tenant_id = $1 AND p.id = $2 FOR SHARE OF g',
      TG_ARGV[2], TG_ARGV[0], TG_ARGV[3]) INTO s USING (r ->> 'tenant_id')::uuid, (r ->> TG_ARGV[1])::uuid;
    IF s = ANY (string_to_array(TG_ARGV[4], ',')) THEN
      RAISE EXCEPTION '% refused on %: its % is %', TG_OP, TG_TABLE_NAME, TG_ARGV[2], s USING ERRCODE = 'ZK002';
    END IF;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_freeze_child BEFORE INSERT OR UPDATE OR DELETE ON payslip_lines
  FOR EACH ROW EXECUTE FUNCTION zaki_freeze_grandchild('payslips', 'payslip_id', 'payroll_runs', 'run_id', 'VALIDATED,DISCARDED');
CREATE TRIGGER trg_freeze_child BEFORE INSERT OR UPDATE OR DELETE ON sales_line_lots
  FOR EACH ROW EXECUTE FUNCTION zaki_freeze_grandchild('sales_document_lines', 'line_id', 'sales_documents', 'document_id', 'VALIDATED,DISCARDED');
CREATE TRIGGER trg_freeze_child BEFORE INSERT OR UPDATE OR DELETE ON sales_line_links
  FOR EACH ROW EXECUTE FUNCTION zaki_freeze_grandchild('sales_document_lines', 'target_line_id', 'sales_documents', 'document_id', 'VALIDATED,DISCARDED');
CREATE TRIGGER trg_freeze_child BEFORE INSERT OR UPDATE OR DELETE ON purchase_line_links
  FOR EACH ROW EXECUTE FUNCTION zaki_freeze_grandchild('purchase_document_lines', 'target_line_id', 'purchase_documents', 'document_id', 'VALIDATED,DISCARDED');

-- 4. Published legal rulesets ------------------------------------------------------------
-- Published content never changes. Only two things may: the open end date can be set, and
-- the ruleset can be superseded by a corrected version.
CREATE FUNCTION zaki_freeze_ruleset() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'DRAFT' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND to_jsonb(OLD) - 'updated_at' - 'status' - 'effective_to' = to_jsonb(NEW) - 'updated_at' - 'status' - 'effective_to'
     AND (NEW.status = OLD.status OR (OLD.status = 'PUBLISHED' AND NEW.status = 'SUPERSEDED'))
     AND (OLD.effective_to IS NULL OR NEW.effective_to IS NOT DISTINCT FROM OLD.effective_to) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Legal ruleset % v% is % and cannot change', OLD.code, OLD.version, OLD.status
    USING ERRCODE = 'ZK003', HINT = 'Publish a new version instead.';
END $$;
CREATE TRIGGER trg_freeze BEFORE UPDATE OR DELETE ON legal_rulesets FOR EACH ROW EXECUTE FUNCTION zaki_freeze_ruleset();

CREATE FUNCTION zaki_freeze_ruleset_child() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ids uuid[];
BEGIN
  ids := CASE TG_OP WHEN 'INSERT' THEN ARRAY[NEW.ruleset_id] WHEN 'DELETE' THEN ARRAY[OLD.ruleset_id] ELSE ARRAY[OLD.ruleset_id, NEW.ruleset_id] END;
  PERFORM 1 FROM legal_rulesets WHERE id = ANY (ids) FOR SHARE;
  IF EXISTS (SELECT 1 FROM legal_rulesets WHERE id = ANY (ids) AND status <> 'DRAFT') THEN
    RAISE EXCEPTION '% refused on %: the ruleset is published', TG_OP, TG_TABLE_NAME USING ERRCODE = 'ZK003';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['legal_tva_rates', 'legal_stamp_brackets', 'legal_irg_brackets', 'legal_contribution_rates',
    'legal_parameters', 'legal_payment_modes', 'legal_g50_lines'] LOOP
    EXECUTE format('CREATE TRIGGER trg_freeze_child BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION zaki_freeze_ruleset_child()', t);
  END LOOP;
END $$;

-- 5. TRUNCATE skips row triggers, so every protected table refuses it --------------------
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT DISTINCT c.relname FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid
           WHERE g.tgname IN ('trg_append_only', 'trg_freeze', 'trg_freeze_child') AND c.relnamespace = 'public'::regnamespace LOOP
    EXECUTE format('CREATE TRIGGER trg_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION zaki_no_truncate()', t);
  END LOOP;
END $$;

-- 6. Accounting --------------------------------------------------------------------------
-- Checked at commit: a posted entry balances and its period was open.
CREATE FUNCTION zaki_check_journal_entry() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d numeric; c numeric; n int;
BEGIN
  SELECT coalesce(sum(debit), 0), coalesce(sum(credit), 0), count(*) INTO d, c, n
    FROM journal_entry_lines WHERE tenant_id = NEW.tenant_id AND entry_id = NEW.id;
  IF n < 2 OR d <> c THEN
    RAISE EXCEPTION 'Journal entry % is unbalanced: debit %, credit %, % lines', NEW.id, d, c, n USING ERRCODE = 'ZK004';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER trg_balanced AFTER INSERT OR UPDATE OF status ON journal_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.status = 'POSTED') EXECUTE FUNCTION zaki_check_journal_entry();

CREATE FUNCTION zaki_check_open_period() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p accounting_periods;
BEGIN
  SELECT * INTO p FROM accounting_periods WHERE tenant_id = NEW.tenant_id AND id = NEW.period_id FOR SHARE;
  IF p.status <> 'OPEN' THEN
    RAISE EXCEPTION 'Accounting period % is %', p.period_no, p.status USING ERRCODE = 'ZK005';
  END IF;
  IF NEW.entry_date NOT BETWEEN p.starts_on AND p.ends_on THEN
    RAISE EXCEPTION 'Entry date % is outside its period', NEW.entry_date USING ERRCODE = 'ZK005';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_open_period BEFORE INSERT OR UPDATE ON journal_entries FOR EACH ROW EXECUTE FUNCTION zaki_check_open_period();
