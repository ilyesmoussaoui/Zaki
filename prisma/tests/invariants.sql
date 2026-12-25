-- Invariant tests for the database rules. Everything runs in one transaction that is
-- rolled back, so it can run on any migrated database. Run as a superuser:
--   psql "$DATABASE_SUPERUSER_URL" -v ON_ERROR_STOP=1 -f prisma/tests/invariants.sql
\set QUIET on
\pset tuples_only on
\pset format unaligned
BEGIN;
-- The role script revokes TEMP from PUBLIC. Granted here for the tests, and rolled back.
DO $$ BEGIN EXECUTE format('GRANT TEMPORARY ON DATABASE %I TO PUBLIC', current_database()); END $$;

CREATE TEMP TABLE results (n serial, name text, ok boolean, detail text);
DO $$ BEGIN EXECUTE format('GRANT USAGE ON SCHEMA %s TO PUBLIC', pg_my_temp_schema()::regnamespace); END $$;
GRANT ALL ON results TO PUBLIC; GRANT ALL ON SEQUENCE results_n_seq TO PUBLIC;

-- Runs a statement that must fail with the given SQLSTATE. Deferred checks are forced.
CREATE FUNCTION pg_temp.must_fail(p_name text, p_state text, p_sql text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION USING ERRCODE = 'ZZ999', MESSAGE = 'statement was accepted';
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO results (name, ok, detail) VALUES (p_name, SQLSTATE = p_state, SQLSTATE || ' ' || SQLERRM);
  END;
  SET CONSTRAINTS ALL DEFERRED;
END $$;
CREATE FUNCTION pg_temp.must_pass(p_name text, p_sql text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
    SET CONSTRAINTS ALL IMMEDIATE;
    INSERT INTO results (name, ok, detail) VALUES (p_name, true, '');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO results (name, ok, detail) VALUES (p_name, false, SQLSTATE || ' ' || SQLERRM);
  END;
  SET CONSTRAINTS ALL DEFERRED;
END $$;
CREATE FUNCTION pg_temp.is_true(p_name text, p_ok boolean, p_detail text DEFAULT '') RETURNS void LANGUAGE sql AS
$$ INSERT INTO results (name, ok, detail) VALUES (p_name, coalesce(p_ok, false), p_detail) $$;
-- Short, readable ids: u('a1') is 00000000-0000-7000-8000-0000000000a1.
CREATE FUNCTION pg_temp.u(s text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-7000-8000-' || lpad(s, 12, '0'))::uuid $$;

-- ---------------------------------------------------------------------------------------
-- 1. Hash formulas match the vectors of docs/spec/fiscal-dz.md, section 4.5
-- ---------------------------------------------------------------------------------------
DO $$
DECLARE
  t uuid := '0193f000-0000-7000-8000-000000000001'; d uuid := '0193f000-0000-7000-8000-000000000002';
  n uuid := '0193f000-0000-7000-8000-000000000003'; c uuid := '0193f000-0000-7000-8000-000000000004';
  p1 text := '{"buyer":{"name":"SARL Épicerie El Baraka","name_ar":"البركة","nif":"001216098765432"},"issue_date":"2027-01-04","notes":null,"number":"FAC-2027-000001","schema":"sales_document.v1","total_ttc":"21438.4200","type":"FACTURE"}';
  p2 text := '{"amount":"21438.4200","method":"CASH","schema":"treasury_transaction.v1","stamp_duty":"215.0000","stamp_tranches":"215"}';
  g text; r1 text; r2 text; heads text; at timestamptz := '2027-01-04T08:15:30.120Z';
BEGIN
  g := zaki_chain_genesis(t, d, n, c);
  PERFORM pg_temp.is_true('vector: genesis', g = 'dd2867ae2b2bb18cccb7d6d277af1a61532a0015101338135f8b29e88003a56c', g);
  PERFORM pg_temp.is_true('vector: payload 1', zaki_sha256(p1) = 'a292e6974d0a3669c32d3ac8b891da351bc2dc420f344dd20f62d001fab5b105', zaki_sha256(p1));
  r1 := zaki_record_hash(c, 1, g, 'SALES_DOCUMENT', '0193f000-0000-7000-8000-0000000000a1', at, zaki_sha256(p1));
  PERFORM pg_temp.is_true('vector: record 1', r1 = '1a36c51a03bfa237bfc9f0f12b9c6339777c29fe67cf2e6d276f9836668eb8c9', r1);
  r2 := zaki_record_hash(c, 2, r1, 'TREASURY_TRANSACTION', '0193f000-0000-7000-8000-0000000000a2', at, zaki_sha256(p2));
  PERFORM pg_temp.is_true('vector: record 2', r2 = 'ae91e672cfa185edcb51e32966c85bf8239d2ebd5bdc02bac7d65704bbc7bba8', r2);
  heads := zaki_sha256('[{"chain_id":"' || c || '","record_hash":"' || r2 || '","sequence_no":"2"}]');
  PERFORM pg_temp.is_true('vector: seal genesis', zaki_seal_genesis(t) = 'bf50244efad8468a49d26d74565fb96adc0802a48f33b0ab7b7d849df6c002b0', zaki_seal_genesis(t));
  PERFORM pg_temp.is_true('vector: heads', heads = '9d0f7efcd460bfabd747d62d63f5d169b2d7e2fc1903fa5f946048a3172b41f0', heads);
  PERFORM pg_temp.is_true('vector: seal', zaki_seal_hash(t, 1, zaki_seal_genesis(t), '2027-01-04T18:00:00.000Z', heads) = '3bafef8449ae99298c8a7e58dc96e184cf53629b62026d39a934d17649ffb690');
END $$;
SET LOCAL timezone = 'Pacific/Auckland';
SELECT pg_temp.is_true('instant text ignores the session time zone', zaki_instant('2027-01-04T08:15:30.120Z') = '2027-01-04T08:15:30.120Z');
SET LOCAL timezone = 'UTC';

-- ---------------------------------------------------------------------------------------
-- 2. Fixtures: two tenants. A has two companies.
-- ---------------------------------------------------------------------------------------
UPDATE legal_rulesets SET effective_to = '2029-12-31' WHERE code = 'DZ-2027';
UPDATE legal_rulesets SET status = 'PUBLISHED', published_at = now(), content_sha256 = repeat('a', 64) WHERE code = 'DZ-2027';
SET LOCAL ROLE zaki_platform;
INSERT INTO tenants (id, slug, display_name) VALUES (pg_temp.u('a'), 'tenant-a', 'A'), (pg_temp.u('b'), 'tenant-b', 'B');

CREATE FUNCTION pg_temp.fixture(p text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE t uuid := pg_temp.u(p); w uuid := (SELECT id FROM wilayas WHERE code = '16'); d text; unit uuid := pg_temp.u(p || '21');
BEGIN
  PERFORM set_config('app.tenant_id', t::text, true);
  FOREACH d IN ARRAY CASE p WHEN 'a' THEN ARRAY['1', '2'] ELSE ARRAY['1'] END LOOP
    INSERT INTO dossiers (tenant_id, id, code, legal_name, legal_form, rc, nif, nis, ai, address, wilaya_id)
      VALUES (t, pg_temp.u(p || 'd' || d), 'D' || d, 'Société ' || p || d, 'SARL', '16/00-0000001B27', '00000000000000' || d, '0001', '16', 'Alger', w);
    INSERT INTO sync_nodes (tenant_id, id, code, name, kind, public_key) VALUES (t, pg_temp.u(p || 'e' || d), 'N' || d, 'node', 'CLOUD', 'pk');
    INSERT INTO numbering_series (tenant_id, dossier_id, id, document_type, fiscal_year, prefix, owner_node_id) VALUES
      (t, pg_temp.u(p || 'd' || d), pg_temp.u(p || 'f' || d), 'FACTURE', 2027, 'FAC', pg_temp.u(p || 'e' || d)),
      (t, pg_temp.u(p || 'd' || d), pg_temp.u(p || 'a' || d), 'AVOIR', 2027, 'AV', pg_temp.u(p || 'e' || d));
    INSERT INTO isca_chains (tenant_id, dossier_id, id, node_id, genesis_hash, head_hash)
      SELECT t, pg_temp.u(p || 'd' || d), pg_temp.u(p || 'c' || d), pg_temp.u(p || 'e' || d), g, g
        FROM zaki_chain_genesis(t, pg_temp.u(p || 'd' || d), pg_temp.u(p || 'e' || d), pg_temp.u(p || 'c' || d)) g;
  END LOOP;
  INSERT INTO partners (tenant_id, id, code, is_customer, legal_name) VALUES (t, pg_temp.u(p || '11'), 'C1', true, 'Client ' || p);
  INSERT INTO units (tenant_id, id, code, name_fr, name_ar, dimension) VALUES (t, unit, 'PCE', 'Pièce', 'قطعة', 'COUNT');
  INSERT INTO products (tenant_id, id, sku, name_fr, base_unit_id, tva_code) VALUES (t, pg_temp.u(p || '31'), 'SKU1', 'Huile 5L', unit, 'TVA19');
END $$;
RESET ROLE;
SET LOCAL ROLE zaki_app;
SELECT pg_temp.fixture('a');
SELECT pg_temp.fixture('b');
SELECT set_config('app.tenant_id', pg_temp.u('a')::text, true);

-- Validates a one-line document the way the application must: draft, lines, number, entry, header.
CREATE FUNCTION pg_temp.sell(p_id text, p_type sales_document_type, p_ht numeric, p_corrects text DEFAULT NULL, p_date date DEFAULT '2027-01-04',
  p_dossier text DEFAULT '1', p_break text DEFAULT '') RETURNS text LANGUAGE plpgsql AS $$
DECLARE t uuid := pg_temp.u('a'); d uuid := pg_temp.u('ad' || p_dossier); did uuid := pg_temp.u(p_id); c isca_chains; num record; txt text; ph text; rh text;
  tva numeric := round(p_ht * 0.19, 2); at timestamptz := date_trunc('milliseconds', clock_timestamp());
BEGIN
  INSERT INTO sales_documents (tenant_id, dossier_id, id, type, invoice_kind, avoir_kind, avoir_reason, corrects_id, issue_date, partner_id, total_ht, total_tva, total_ttc, net_payable)
    VALUES (t, d, did, p_type, CASE WHEN p_type = 'FACTURE' THEN 'STANDARD'::invoice_kind END, CASE WHEN p_type = 'AVOIR' THEN 'PARTIAL'::avoir_kind END,
      CASE WHEN p_type = 'AVOIR' THEN 'RETURN'::avoir_reason END, pg_temp.u(p_corrects), p_date, pg_temp.u('a11'), p_ht, tva, p_ht + tva, p_ht + tva);
  INSERT INTO sales_document_lines (tenant_id, dossier_id, id, document_id, line_no, description, packaging_quantity, quantity, unit_price_ht, line_ht, tva_code, tva_rate)
    VALUES (t, d, uuidv7(), did, 1, 'Huile 5L', 1, 1, p_ht, p_ht - CASE WHEN p_break = 'totals' THEN 1 ELSE 0 END, 'TVA19', 19);
  INSERT INTO sales_document_taxes (tenant_id, dossier_id, id, document_id, tva_code, tva_rate, base_ht, tva_amount) VALUES (t, d, uuidv7(), did, 'TVA19', 19, p_ht, tva);
  INSERT INTO sales_document_parties (tenant_id, dossier_id, id, document_id, role, legal_name, address)
    SELECT t, d, uuidv7(), did, r, 'X', 'Alger' FROM unnest(CASE WHEN p_break = 'party' THEN ARRAY['SELLER'] ELSE ARRAY['SELLER', 'BUYER'] END::party_role[]) r;
  SELECT * INTO num FROM zaki_take_number(t, pg_temp.u('a' || CASE p_type WHEN 'AVOIR' THEN 'a' ELSE 'f' END || p_dossier), p_date);
  SELECT * INTO c FROM isca_chains WHERE id = pg_temp.u('ac' || p_dossier) FOR NO KEY UPDATE;
  txt := format('{"number":"%s","schema":"sales_document.v1"}', num.number); ph := zaki_sha256(txt);
  rh := zaki_record_hash(c.id, c.head_sequence_no + 1, c.head_hash, 'SALES_DOCUMENT', did, at, ph);
  IF p_break <> 'entry' THEN
    INSERT INTO isca_chain_entries (tenant_id, dossier_id, id, chain_id, sequence_no, record_type, record_id, document_number, canonical_text, payload_hash, prev_hash, record_hash, occurred_at)
      VALUES (t, d, uuidv7(), c.id, c.head_sequence_no + 1, 'SALES_DOCUMENT', did, num.number, txt, ph, c.head_hash, rh, at);
  END IF;
  UPDATE sales_documents SET status = 'VALIDATED', series_id = pg_temp.u('a' || CASE p_type WHEN 'AVOIR' THEN 'a' ELSE 'f' END || p_dossier), number = num.number,
    number_value = num.number_value, fiscal_year = 2027, validated_at = at, ruleset_id = (SELECT id FROM legal_rulesets WHERE code = 'DZ-2027'),
    amount_in_words_fr = '...', chain_id = c.id, sequence_no = c.head_sequence_no + 1, prev_hash = c.head_hash, record_hash = rh WHERE id = did;
  RETURN num.number;
END $$;

-- ---------------------------------------------------------------------------------------
-- 3. Tenant isolation
-- ---------------------------------------------------------------------------------------
SELECT pg_temp.is_true('RLS: tenant A sees only its partner', (SELECT count(*) = 1 AND bool_and(tenant_id = pg_temp.u('a')) FROM partners));
SELECT pg_temp.is_true('RLS: tenant A sees only its own tenant row', (SELECT count(*) = 1 FROM tenants));
SELECT pg_temp.must_fail('RLS: cannot insert for another tenant', '42501', $q$ INSERT INTO brands (tenant_id, id, name) VALUES (pg_temp.u('b'), uuidv7(), 'x') $q$);
WITH x AS (UPDATE partners SET legal_name = 'hacked' WHERE tenant_id = pg_temp.u('b') RETURNING 1) SELECT pg_temp.is_true('RLS: update of another tenant touches no row', (SELECT count(*) = 0 FROM x));
SELECT set_config('app.tenant_id', '', true);
SELECT pg_temp.is_true('RLS: no setting, no rows', (SELECT count(*) = 0 FROM partners));
SELECT pg_temp.is_true('login: a slug resolves before a tenant is set', (SELECT tenant_id = pg_temp.u('b') FROM zaki_resolve_tenant('tenant-b')));
SELECT set_config('app.tenant_id', pg_temp.u('a')::text, true);
SELECT pg_temp.must_fail('grants: app cannot read vendor staff', '42501', 'SELECT * FROM platform_users');
SELECT pg_temp.must_fail('grants: app cannot change its entitlements', '42501', 'INSERT INTO entitlement_snapshots (id) VALUES (uuidv7())');
SELECT pg_temp.must_fail('grants: app cannot delete a document', '42501', 'DELETE FROM sales_documents');
RESET ROLE;
SELECT pg_temp.must_fail('FK: cross-tenant reference refused even without RLS', '23503',
  $q$ INSERT INTO customer_accounts (tenant_id, dossier_id, id, partner_id) VALUES (pg_temp.u('a'), pg_temp.u('ad1'), uuidv7(), pg_temp.u('b11')) $q$);
SELECT pg_temp.must_fail('FK: node of another tenant refused', '23503',
  $q$ UPDATE dossiers SET home_node_id = pg_temp.u('be1') WHERE id = pg_temp.u('ad1') $q$);
SELECT pg_temp.must_fail('FK: series of another company refused', '23503',
  $q$ INSERT INTO sales_documents (tenant_id, dossier_id, id, type, issue_date, partner_id, series_id) VALUES (pg_temp.u('a'), pg_temp.u('ad1'), uuidv7(), 'DEVIS', '2027-01-04', pg_temp.u('a11'), pg_temp.u('af2')) $q$);
SET LOCAL ROLE zaki_readonly;
SELECT pg_temp.must_fail('grants: read-only role cannot write', '42501', $q$ UPDATE partners SET legal_name = 'x' $q$);
RESET ROLE;
SET LOCAL ROLE zaki_app;

-- ---------------------------------------------------------------------------------------
-- 4. Numbering, documents and chain
-- ---------------------------------------------------------------------------------------
SELECT pg_temp.must_pass('sale: a complete FACTURE validates', $q$ SELECT pg_temp.sell('1', 'FACTURE', 1000) $q$);
SELECT pg_temp.must_pass('sale: a second FACTURE validates', $q$ SELECT pg_temp.sell('2', 'FACTURE', 500, NULL, '2027-01-05') $q$);
SELECT pg_temp.is_true('sale: numbers run without a gap', (SELECT string_agg(number, ',' ORDER BY number_value) = 'FAC-2027-000001,FAC-2027-000002' FROM sales_documents WHERE status = 'VALIDATED'));
SELECT pg_temp.must_pass('sale: the second company has its own number 1', $q$ SELECT pg_temp.sell('3', 'FACTURE', 10, NULL, '2027-01-04', '2') $q$);
SELECT pg_temp.is_true('sale: second company starts at 1', (SELECT number = 'FAC-2027-000001' FROM sales_documents WHERE id = pg_temp.u('3')));
SELECT pg_temp.must_fail('sale: a date before the last one is refused', 'ZK021', $q$ SELECT pg_temp.sell('9', 'FACTURE', 10, NULL, '2027-01-03') $q$);
SELECT pg_temp.must_fail('sale: another fiscal year is refused', 'ZK021', $q$ SELECT pg_temp.sell('9', 'FACTURE', 10, NULL, '2028-01-03') $q$);
SELECT pg_temp.must_fail('sale: lines must add up', 'ZK030', $q$ SELECT pg_temp.sell('9', 'FACTURE', 10, NULL, '2027-01-06', '1', 'totals') $q$);
SELECT pg_temp.must_fail('sale: buyer snapshot required', 'ZK030', $q$ SELECT pg_temp.sell('9', 'FACTURE', 10, NULL, '2027-01-06', '1', 'party') $q$);
SELECT pg_temp.must_fail('sale: a validated row needs its chain entry', 'ZK012', $q$ SELECT pg_temp.sell('9', 'FACTURE', 10, NULL, '2027-01-06', '1', 'entry') $q$);
SELECT pg_temp.must_fail('numbering: a number taken and not used cannot commit', 'ZK021', $q$ SELECT * FROM zaki_take_number(pg_temp.u('a'), pg_temp.u('af1'), '2027-01-06') $q$);
SELECT pg_temp.must_fail('numbering: counter cannot go back', 'ZK020', $q$ UPDATE numbering_series SET last_value = 0 WHERE id = pg_temp.u('af1') $q$);
SELECT pg_temp.must_fail('numbering: counter cannot jump', 'ZK020', $q$ UPDATE numbering_series SET last_value = 9 WHERE id = pg_temp.u('af1') $q$);
SELECT pg_temp.must_pass('avoir: a partial credit validates', $q$ SELECT pg_temp.sell('4', 'AVOIR', 600, '1', '2027-01-06') $q$);
SELECT pg_temp.must_fail('avoir: credits cannot exceed the invoice', 'ZK031', $q$ SELECT pg_temp.sell('9', 'AVOIR', 401, '1', '2027-01-06') $q$);

SELECT pg_temp.must_fail('immutable: amount of a validated invoice', 'ZK002', $q$ UPDATE sales_documents SET total_ht = 1, total_ttc = 1 + total_tva, net_payable = 1 + total_tva WHERE id = pg_temp.u('1') $q$);
SELECT pg_temp.must_fail('immutable: status cannot return to draft', 'ZK002', $q$ UPDATE sales_documents SET status = 'DRAFT' WHERE id = pg_temp.u('1') $q$);
SELECT pg_temp.must_fail('immutable: line of a validated invoice', 'ZK002', $q$ UPDATE sales_document_lines SET quantity = 2 WHERE document_id = pg_temp.u('1') $q$);
SELECT pg_temp.must_fail('immutable: line cannot be deleted', 'ZK002', $q$ DELETE FROM sales_document_lines WHERE document_id = pg_temp.u('1') $q$);
SELECT pg_temp.must_fail('immutable: line cannot be added', 'ZK002', $q$ INSERT INTO sales_document_lines (tenant_id, dossier_id, id, document_id, line_no, description, packaging_quantity, quantity, unit_price_ht, line_ht, tva_code, tva_rate)
  VALUES (pg_temp.u('a'), pg_temp.u('ad1'), uuidv7(), pg_temp.u('1'), 2, 'x', 1, 1, 1, 1, 'TVA19', 19) $q$);
SELECT pg_temp.must_pass('projection: settled amount can change', $q$ UPDATE sales_documents SET settled_amount = 100, settlement_status = 'PARTIAL', print_count = 1, version = version + 1 WHERE id = pg_temp.u('1') $q$);
SELECT pg_temp.must_fail('chain: entry cannot be edited', 'ZK001', $q$ UPDATE isca_chain_entries SET canonical_text = '{}' $q$);
SELECT pg_temp.must_fail('chain: head cannot be rewound', 'ZK010', $q$ UPDATE isca_chains SET head_sequence_no = 0, head_hash = genesis_hash WHERE id = pg_temp.u('ac1') $q$);
SELECT pg_temp.must_fail('chain: wrong hash refused', 'ZK011', $q$ INSERT INTO isca_chain_entries (tenant_id, dossier_id, id, chain_id, sequence_no, record_type, record_id, canonical_text, payload_hash, prev_hash, record_hash, occurred_at)
  SELECT tenant_id, dossier_id, uuidv7(), id, head_sequence_no + 1, 'SALES_DOCUMENT', uuidv7(), '{}', zaki_sha256('{}'), head_hash, repeat('0', 64), now() FROM isca_chains WHERE id = pg_temp.u('ac1') $q$);
SELECT pg_temp.is_true('chain: verifier finds no defect', (SELECT count(*) = 0 FROM zaki_verify_chain(pg_temp.u('a'), pg_temp.u('ac1'))));
RESET ROLE;
SELECT pg_temp.must_fail('immutable: even the owner cannot edit', 'ZK002', $q$ UPDATE sales_documents SET notes = 'x' WHERE id = pg_temp.u('1') $q$);
SELECT pg_temp.must_fail('immutable: TRUNCATE refused', 'ZK001', 'TRUNCATE stock_movements CASCADE');

-- ---------------------------------------------------------------------------------------
-- 5. An intruder with full rights disables the triggers. The verifier must see it.
-- ---------------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.tamper(p_name text, p_sql text, p_code text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE codes text;
BEGIN
  BEGIN
    SET LOCAL session_replication_role = replica;
    EXECUTE p_sql;
    SELECT string_agg(DISTINCT code, ',') INTO codes FROM zaki_verify_chain(pg_temp.u('a'), pg_temp.u('ac1'));
    RAISE EXCEPTION USING ERRCODE = 'ZZ998';
  EXCEPTION WHEN SQLSTATE 'ZZ998' THEN NULL;
  END;
  PERFORM pg_temp.is_true(p_name, codes LIKE '%' || p_code || '%', codes);
END $$;
SELECT pg_temp.tamper('tamper: edited text found', $q$ UPDATE isca_chain_entries SET canonical_text = canonical_text || ' ' WHERE sequence_no = 2 $q$, 'PAYLOAD_MISMATCH');
SELECT pg_temp.tamper('tamper: edited text and payload hash found', $q$ UPDATE isca_chain_entries SET canonical_text = '{}', payload_hash = zaki_sha256('{}') WHERE sequence_no = 2 $q$, 'RECORD_MISMATCH');
SELECT pg_temp.tamper('tamper: deleted entry found', $q$ DELETE FROM isca_chain_entries WHERE sequence_no = 2 $q$, 'SEQ_GAP');
SELECT pg_temp.tamper('tamper: truncated tail found', $q$ DELETE FROM isca_chain_entries WHERE sequence_no = 3 $q$, 'HEAD_MISMATCH');

-- ---------------------------------------------------------------------------------------
-- 6. Rulesets, money, stock, tax and accounting
-- ---------------------------------------------------------------------------------------
SELECT pg_temp.must_fail('ruleset: published rate cannot change', 'ZK003', $q$ UPDATE legal_tva_rates SET rate = 21 WHERE ruleset_id = (SELECT id FROM legal_rulesets WHERE code = 'DZ-2027') $q$);
SELECT pg_temp.must_fail('ruleset: published periods cannot overlap', '23P01', $q$ UPDATE legal_rulesets SET status = 'PUBLISHED', published_at = now(), content_sha256 = repeat('b', 64), effective_to = '2027-06-30' WHERE code = 'DZ-2026' $q$);
SET LOCAL ROLE zaki_app;
SELECT pg_temp.must_fail('payment: non-cash needs a reference', '23514', $q$ WITH a AS (INSERT INTO treasury_accounts (tenant_id, dossier_id, id, code, name, kind, currency_code) VALUES (pg_temp.u('a'), pg_temp.u('ad1'), pg_temp.u('71'), 'BNA', 'BNA', 'BANK', 'DZD') RETURNING id)
  INSERT INTO payments (tenant_id, dossier_id, id, direction, status, account_id, mode, payment_date, amount, number, validated_at) SELECT pg_temp.u('a'), pg_temp.u('ad1'), uuidv7(), 'IN', 'VALIDATED', id, 'CHECK', '2027-01-04', 10, 'X', now() FROM a $q$);
SELECT pg_temp.must_fail('payment: cannot take a number from an invoice series', 'ZK021', $q$ INSERT INTO payments (tenant_id, dossier_id, id, direction, account_id, mode, payment_date, amount, number, number_value, series_id)
  VALUES (pg_temp.u('a'), pg_temp.u('ad1'), uuidv7(), 'IN', pg_temp.u('71'), 'CASH', '2027-01-04', 10, 'FAC-2027-000001', 1, pg_temp.u('af1')) $q$);
SELECT pg_temp.must_fail('payment: no stamp duty on a cheque', '23514', $q$ INSERT INTO payments (tenant_id, dossier_id, id, direction, account_id, mode, payment_date, amount, stamp_duty, stamp_duty_before_cap)
  VALUES (pg_temp.u('a'), pg_temp.u('ad1'), uuidv7(), 'IN', pg_temp.u('71'), 'CHECK', '2027-01-04', 1000, 10, 10) $q$);
SELECT pg_temp.must_pass('payment: receipt series and cashbox', $q$ INSERT INTO treasury_accounts (tenant_id, dossier_id, id, code, name, kind, currency_code) VALUES (pg_temp.u('a'), pg_temp.u('ad1'), pg_temp.u('72'), 'CAISSE', 'Caisse', 'CASHBOX', 'DZD');
  INSERT INTO numbering_series (tenant_id, dossier_id, id, document_type, fiscal_year, prefix, owner_node_id) VALUES (pg_temp.u('a'), pg_temp.u('ad1'), pg_temp.u('73'), 'PAYMENT_RECEIPT', 2027, 'REC', pg_temp.u('ae1')) $q$);
CREATE FUNCTION pg_temp.receive(p_base numeric, p_ruleset uuid) RETURNS void LANGUAGE sql AS $$
  INSERT INTO payments (tenant_id, dossier_id, id, direction, status, account_id, mode, payment_date, amount, stamp_base, ruleset_id, number, number_value, series_id, validated_at)
  SELECT pg_temp.u('a'), pg_temp.u('ad1'), uuidv7(), 'IN', 'VALIDATED', pg_temp.u('72'), 'CASH', '2027-01-04', 250, p_base, p_ruleset, n.number, n.number_value, pg_temp.u('73'), now()
    FROM zaki_take_number(pg_temp.u('a'), pg_temp.u('73'), '2027-01-04') n $$;
SELECT pg_temp.must_fail('payment: cash receipt without a ruleset refused', '23514', 'SELECT pg_temp.receive(250, NULL)');
SELECT pg_temp.must_fail('payment: cash receipt without its stamp base refused', '23514', $q$ SELECT pg_temp.receive(0, (SELECT id FROM legal_rulesets WHERE code = 'DZ-2027')) $q$);
SELECT pg_temp.must_pass('payment: complete cash receipt accepted', $q$ SELECT pg_temp.receive(250, (SELECT id FROM legal_rulesets WHERE code = 'DZ-2027')) $q$);
SELECT pg_temp.must_fail('g50: the total must add up', '23514', $q$ INSERT INTO g50_filings (tenant_id, dossier_id, id, period, ruleset_id, stamp_duty, total_payable)
  SELECT pg_temp.u('a'), pg_temp.u('ad1'), uuidv7(), '2027-01-01', id, 100, 99 FROM legal_rulesets WHERE code = 'DZ-2027' $q$);
SELECT pg_temp.must_pass('stock: draft operation', $q$ INSERT INTO warehouses (tenant_id, dossier_id, id, code, name) VALUES (pg_temp.u('a'), pg_temp.u('ad1'), pg_temp.u('81'), 'W1', 'Dépôt');
  INSERT INTO stock_operations (tenant_id, dossier_id, id, type, operation_date) VALUES (pg_temp.u('a'), pg_temp.u('ad1'), pg_temp.u('82'), 'OPENING', '2027-01-01') $q$);
SELECT pg_temp.must_fail('stock: movement needs a validated operation', 'ZK032', $q$ INSERT INTO stock_movements (tenant_id, dossier_id, id, operation_id, line_no, warehouse_id, product_id, quantity, occurred_at)
  VALUES (pg_temp.u('a'), pg_temp.u('ad1'), uuidv7(), pg_temp.u('82'), 1, pg_temp.u('81'), pg_temp.u('a31'), 5, now()) $q$);
SELECT pg_temp.must_fail('stock: one level row per product without lot', '23505', $q$ INSERT INTO stock_levels (tenant_id, dossier_id, id, warehouse_id, product_id) SELECT pg_temp.u('a'), pg_temp.u('ad1'), uuidv7(), pg_temp.u('81'), pg_temp.u('a31') FROM generate_series(1, 2) $q$);
SELECT pg_temp.must_pass('tax: entry accepted in an open month', $q$ INSERT INTO tax_entries (tenant_id, dossier_id, id, kind, source, source_id, ruleset_id, base_ht, tax_amount, tax_point_date, declared_period, original_period)
  SELECT pg_temp.u('a'), pg_temp.u('ad1'), uuidv7(), 'TVA_COLLECTED', 'SALES_DOCUMENT', pg_temp.u('1'), id, 1000, 190, '2027-01-04', '2027-01-01', '2027-01-01' FROM legal_rulesets WHERE code = 'DZ-2027' $q$);
SELECT pg_temp.must_fail('tax: late entry must be flagged', '23514', $q$ INSERT INTO tax_entries (tenant_id, dossier_id, id, kind, source, source_id, ruleset_id, base_ht, tax_amount, tax_point_date, declared_period, original_period)
  SELECT pg_temp.u('a'), pg_temp.u('ad1'), uuidv7(), 'TVA_COLLECTED', 'SALES_DOCUMENT', pg_temp.u('2'), id, 1000, 190, '2027-01-04', '2027-02-01', '2027-01-01' FROM legal_rulesets WHERE code = 'DZ-2027' $q$);
SELECT pg_temp.must_pass('scf: chart and period', $q$
  INSERT INTO gl_accounts (tenant_id, dossier_id, id, code, name_fr, type) VALUES (pg_temp.u('a'), pg_temp.u('ad1'), pg_temp.u('91'), '411', 'Clients', 'ASSET'), (pg_temp.u('a'), pg_temp.u('ad1'), pg_temp.u('92'), '700', 'Ventes', 'INCOME');
  INSERT INTO journals (tenant_id, dossier_id, id, code, name_fr, kind) VALUES (pg_temp.u('a'), pg_temp.u('ad1'), pg_temp.u('93'), 'VTE', 'Ventes', 'SALES');
  INSERT INTO fiscal_years (tenant_id, dossier_id, id, label, starts_on, ends_on) VALUES (pg_temp.u('a'), pg_temp.u('ad1'), pg_temp.u('94'), '2027', '2027-01-01', '2027-12-31');
  INSERT INTO accounting_periods (tenant_id, dossier_id, id, fiscal_year_id, period_no, starts_on, ends_on) VALUES (pg_temp.u('a'), pg_temp.u('ad1'), pg_temp.u('95'), pg_temp.u('94'), 1, '2027-01-01', '2027-01-31') $q$);
SELECT pg_temp.must_fail('scf: unbalanced entry refused', 'ZK004', $q$
  INSERT INTO journal_entries (tenant_id, dossier_id, id, journal_id, period_id, entry_date, label) VALUES (pg_temp.u('a'), pg_temp.u('ad1'), pg_temp.u('96'), pg_temp.u('93'), pg_temp.u('95'), '2027-01-04', 'x');
  INSERT INTO journal_entry_lines (tenant_id, dossier_id, id, entry_id, line_no, account_id, debit, credit) VALUES (pg_temp.u('a'), pg_temp.u('ad1'), uuidv7(), pg_temp.u('96'), 1, pg_temp.u('91'), 100, 0), (pg_temp.u('a'), pg_temp.u('ad1'), uuidv7(), pg_temp.u('96'), 2, pg_temp.u('92'), 0, 99);
  UPDATE journal_entries SET status = 'POSTED', entry_no = 1, posted_at = now() WHERE id = pg_temp.u('96') $q$);
SELECT pg_temp.must_fail('scf: overlapping periods refused', '23P01', $q$ INSERT INTO accounting_periods (tenant_id, dossier_id, id, fiscal_year_id, period_no, starts_on, ends_on) VALUES (pg_temp.u('a'), pg_temp.u('ad1'), uuidv7(), pg_temp.u('94'), 2, '2027-01-31', '2027-02-28') $q$);

-- ---------------------------------------------------------------------------------------
-- 7. Structure, checked on the catalog so that a new table cannot forget the rules
-- ---------------------------------------------------------------------------------------
RESET ROLE;
SELECT pg_temp.is_true('structure: RLS forced on every tenant table', count(*) = 0, string_agg(c.relname, ',')) FROM pg_class c
 WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace AND NOT (c.relrowsecurity AND c.relforcerowsecurity)
   AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped);
SELECT pg_temp.is_true('structure: every FK between tenant tables includes ' || col, count(k.oid) = 0, string_agg(k.conname, ','))
  FROM unnest(ARRAY['tenant_id', 'dossier_id']) col LEFT JOIN pg_constraint k ON k.contype = 'f' AND k.connamespace = 'public'::regnamespace
   AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = k.conrelid AND a.attname = col)
   AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = k.confrelid AND a.attname = col)
   AND NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = k.conrelid AND a.attname = col AND a.attnum = ANY (k.conkey))
 GROUP BY col;
SELECT pg_temp.is_true('structure: no float or money column', count(*) = 0, string_agg(table_name || '.' || column_name, ',')) FROM information_schema.columns
 WHERE table_schema = 'public' AND data_type IN ('real', 'double precision', 'money');

SELECT CASE WHEN ok THEN 'ok    ' ELSE 'FAILED' END || '  ' || name || CASE WHEN ok THEN '' ELSE '  -> ' || coalesce(detail, '') END FROM results ORDER BY n;
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed' FROM results;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM results WHERE NOT ok) THEN RAISE EXCEPTION 'invariant tests failed'; END IF; END $$;
ROLLBACK;
