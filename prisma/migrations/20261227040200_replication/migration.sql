-- Replication between a customer's own server and the cloud. Design: docs/spec/on-premise.md.
--
-- On the customer's server (mode SOURCE) a trigger logs each change of a business row. The
-- worker turns the log into signed batches. The cloud (mode REPLICA) replays each batch in one
-- transaction, so its own triggers check every number, total and hash again. The same trigger
-- refuses any other change to those rows in the cloud. A cloud-only tenant has no row here, and
-- the trigger does nothing.

CREATE TYPE "replication_mode" AS ENUM ('SOURCE', 'REPLICA');

CREATE TABLE "replication_tenants" (
    "tenant_id" UUID NOT NULL,
    "mode" "replication_mode" NOT NULL,
    "node_id" UUID NOT NULL,
    "last_seq" BIGINT NOT NULL DEFAULT 0,
    "last_hash" CHAR(64) NOT NULL,
    "bundle_hash" CHAR(64),
    "last_contact_at" TIMESTAMPTZ(3),
    "report" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "replication_tenants_pkey" PRIMARY KEY ("tenant_id")
);
CREATE TABLE "replication_log" (
    "tenant_id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "xid" xid8 NOT NULL DEFAULT pg_current_xact_id(),
    "table_name" VARCHAR(63) NOT NULL,
    "operation" CHAR(1) NOT NULL,
    "row_data" JSONB NOT NULL,

    CONSTRAINT "replication_log_pkey" PRIMARY KEY ("tenant_id","seq")
);
CREATE TABLE "replication_batches" (
    "tenant_id" UUID NOT NULL,
    "node_id" UUID NOT NULL,
    "node_seq" BIGINT NOT NULL,
    "payload" TEXT NOT NULL,
    "payload_hash" CHAR(64) NOT NULL,
    "prev_hash" CHAR(64) NOT NULL,
    "batch_hash" CHAR(64) NOT NULL,
    "signature" TEXT NOT NULL,
    "change_count" INTEGER NOT NULL,
    "sealed_at" TIMESTAMPTZ(3) NOT NULL,
    "acknowledged_at" TIMESTAMPTZ(3),

    CONSTRAINT "replication_batches_pkey" PRIMARY KEY ("tenant_id","node_id","node_seq")
);
CREATE TABLE "node_enrollments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "node_id" UUID NOT NULL,
    "code_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "license_days" INTEGER NOT NULL,
    "grace_days" INTEGER NOT NULL,
    "replaces_node_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "node_enrollments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "node_enrollments_code_hash_key" ON "node_enrollments"("code_hash");
CREATE INDEX "node_enrollments_tenant_id_node_id_idx" ON "node_enrollments"("tenant_id", "node_id");
CREATE INDEX "node_enrollments_created_by_id_idx" ON "node_enrollments"("created_by_id");
ALTER TABLE "replication_tenants" ADD CONSTRAINT "replication_tenants_tenant_id_node_id_fkey" FOREIGN KEY ("tenant_id", "node_id") REFERENCES "sync_nodes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "replication_batches" ADD CONSTRAINT "replication_batches_tenant_id_node_id_fkey" FOREIGN KEY ("tenant_id", "node_id") REFERENCES "sync_nodes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "node_enrollments" ADD CONSTRAINT "node_enrollments_tenant_id_node_id_fkey" FOREIGN KEY ("tenant_id", "node_id") REFERENCES "sync_nodes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "node_enrollments" ADD CONSTRAINT "node_enrollments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "platform_users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE replication_log ADD CONSTRAINT ck_replication_log_operation CHECK (operation IN ('I', 'U', 'D'));

-- Security --------------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['replication_tenants', 'replication_log', 'replication_batches', 'node_enrollments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO zaki_app, zaki_platform, zaki_readonly
      USING (tenant_id = (SELECT zaki_current_tenant())) WITH CHECK (tenant_id = (SELECT zaki_current_tenant()))', t);
    EXECUTE format('CREATE POLICY owner_migrations ON %I TO %I USING (true) WITH CHECK (true)', t, current_user);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC, zaki_app, zaki_platform, zaki_readonly', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO zaki_platform', t);
  END LOOP;
END $$;
CREATE POLICY platform_all ON node_enrollments TO zaki_platform USING (true) WITH CHECK (true);
CREATE POLICY platform_read ON replication_tenants FOR SELECT TO zaki_platform USING (true);
GRANT SELECT, INSERT, UPDATE ON replication_tenants, replication_batches TO zaki_app;
GRANT SELECT, INSERT, DELETE ON replication_log TO zaki_app;
GRANT DELETE ON replication_batches TO zaki_app;
GRANT INSERT, DELETE ON replication_log TO zaki_platform;
GRANT USAGE, SELECT ON SEQUENCE replication_log_seq_seq TO zaki_app, zaki_platform;
GRANT SELECT ON replication_tenants TO zaki_readonly;

-- 1. What travels ------------------------------------------------------------------------
-- Every tenant table does, unless it is listed here, so a new module is covered without a
-- thought. Null means the table stays where it is.
--   rows_allowed   the cloud may also insert rows of its own, for example its login journal
--   own_columns    each side keeps its own value: not sent, and free to change in the cloud
CREATE FUNCTION zaki_replication_rule(p_table text, OUT travels boolean, OUT rows_allowed boolean, OUT own_columns text[])
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT
    p_table <> ALL (ARRAY[
      -- Written by the control plane, and sent down in the signed bundle.
      'tenants', 'subscriptions', 'subscription_payments', 'tenant_module_overrides', 'tenant_flag_overrides',
      'tenant_quota_overrides', 'entitlement_snapshots', 'licenses', 'publisher_commitments', 'impersonation_sessions',
      'platform_audit_logs', 'node_enrollments',
      -- Technical state of one installation.
      'quota_usages', 'user_sessions', 'change_feed', 'outbox_events', 'idempotency_keys',
      'sync_envelopes', 'sync_anomalies', 'sync_cursors', 'replication_tenants', 'replication_log', 'replication_batches']),
    p_table = ANY (ARRAY['audit_logs', 'dossiers', 'establishments', 'sync_nodes']),
    CASE p_table
      WHEN 'users' THEN ARRAY['failed_logins', 'locked_until', 'last_login_at']
      WHEN 'sync_nodes' THEN ARRAY['app_version', 'last_node_seq', 'last_seen_at', 'last_sync_at']
      -- The legal identity belongs to the control plane; the other settings to the company.
      WHEN 'dossiers' THEN ARRAY['code', 'legal_name', 'legal_name_ar', 'legal_form', 'tax_regime', 'rc', 'nif', 'nis', 'ai',
        'activity_label', 'share_capital', 'address', 'address_ar', 'commune_id', 'wilaya_id',
        'home_node_id', 'is_default', 'archived_at', 'version']
      ELSE '{}'::text[] END || ARRAY['updated_at', 'version']
$$;

-- The columns of a table's primary key, in order.
CREATE FUNCTION zaki_key_columns(p_table text) RETURNS text[] LANGUAGE sql STABLE STRICT AS $$
  SELECT array_agg(a.attname::text ORDER BY k.i)
    FROM pg_constraint c CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY k (no, i)
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.no
   WHERE c.conrelid = to_regclass(format('public.%I', p_table)) AND c.contype = 'p'
$$;

-- 2. The trigger -------------------------------------------------------------------------
-- Its name sorts first: an AFTER trigger that writes elsewhere (the chain head) must come
-- after the change that caused it, or the replay would meet the effect before the cause.
CREATE FUNCTION zaki_replicate() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r jsonb; o jsonb; tenant uuid; how replication_mode; own text[] := TG_ARGV[1]::text[];
BEGIN
  -- Migrations run on both sides, each on its own rows.
  IF current_user = 'zaki_owner' OR current_setting('app.replicating', true) = 'on' THEN RETURN NULL; END IF;
  tenant := CASE TG_OP WHEN 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
  SELECT mode INTO how FROM replication_tenants WHERE tenant_id = tenant;
  IF how IS NULL THEN RETURN NULL; END IF;

  r := CASE TG_OP WHEN 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  IF TG_OP = 'UPDATE' THEN
    o := to_jsonb(OLD);
    IF o - own = r - own THEN RETURN NULL; END IF;
  END IF;
  IF how = 'REPLICA' THEN
    IF TG_OP = 'INSERT' AND TG_ARGV[0] = 'rows_allowed' THEN RETURN NULL; END IF;
    RAISE EXCEPTION '% refused on %: this company is managed by its own server', TG_OP, TG_TABLE_NAME USING ERRCODE = 'ZK040';
  END IF;
  -- `version` and `updated_at` follow the row, they only never travel alone.
  INSERT INTO replication_log (tenant_id, table_name, operation, row_data)
  VALUES (tenant, TG_TABLE_NAME, left(TG_OP, 1),
    CASE TG_OP
      WHEN 'INSERT' THEN r
      WHEN 'UPDATE' THEN r - (own[1 : cardinality(own) - 2])
      ELSE (SELECT jsonb_object_agg(k, r -> k) FROM unnest(TG_ARGV[2]::text[]) k) END);
  RETURN NULL;
END $$;

-- Adds the trigger where it is missing. migrate.js calls it after the migrations of a release.
CREATE FUNCTION zaki_install_replication() RETURNS void LANGUAGE plpgsql AS $$
DECLARE t record; rule record;
BEGIN
  FOR t IN
    SELECT c.oid, c.relname, zaki_key_columns(c.relname) AS key
      FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
       AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
     ORDER BY c.relname
  LOOP
    rule := zaki_replication_rule(t.relname);
    CONTINUE WHEN NOT rule.travels OR EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = t.oid AND g.tgname = 'trg_00_replicate');
    IF t.key[1] IS DISTINCT FROM 'tenant_id' THEN
      RAISE EXCEPTION 'The primary key of table % must start with tenant_id to be replicated', t.relname;
    END IF;
    -- The control plane owns the rows of servers. Only the vans belong to the customer's own server.
    EXECUTE format('CREATE TRIGGER trg_00_replicate AFTER INSERT OR UPDATE %s FOR EACH ROW %s EXECUTE FUNCTION zaki_replicate(%L, %L, %L)',
      CASE t.relname WHEN 'sync_nodes' THEN 'ON sync_nodes' ELSE format('OR DELETE ON %I', t.relname) END,
      CASE t.relname WHEN 'sync_nodes' THEN 'WHEN (NEW.kind = ''VAN_DEVICE'')' ELSE '' END, CASE WHEN rule.rows_allowed THEN 'rows_allowed' ELSE 'closed' END, rule.own_columns::text, t.key::text);
  END LOOP;
END $$;
SELECT zaki_install_replication();

-- 3. Replaying ---------------------------------------------------------------------------
-- Applies changes in order, as the caller's own role: row-level security and every fiscal
-- trigger apply. `p_changes` is [{"s": seq, "t": table, "o": "I"|"U"|"D", "r": row}, …].
-- Only columns that this release knows and the row contains are written, so an older server can
-- send to a newer cloud. A column unknown here is an error: update the cloud first.
CREATE FUNCTION zaki_apply_changes(p_tenant uuid, p_changes jsonb, p_skip bigint[] DEFAULT '{}') RETURNS int LANGUAGE plpgsql AS $$
DECLARE c jsonb; r jsonb; t text; rule record; cols text; keys text; unknown text; n int := 0; hit int;
BEGIN
  PERFORM set_config('app.replicating', 'on', true);
  FOR c IN SELECT value FROM jsonb_array_elements(p_changes) LOOP
    CONTINUE WHEN (c ->> 's')::bigint = ANY (p_skip);
    t := c ->> 't'; r := c -> 'r';
    rule := zaki_replication_rule(t);
    IF NOT rule.travels OR to_regclass(format('public.%I', t)) IS NULL THEN
      RAISE EXCEPTION 'Table % is not replicated here', t USING ERRCODE = 'ZK041';
    END IF;
    IF (r ->> 'tenant_id')::uuid IS DISTINCT FROM p_tenant THEN
      RAISE EXCEPTION 'A change of another tenant' USING ERRCODE = 'ZK042';
    END IF;
    SELECT string_agg(k.key, ', ') FILTER (WHERE a.attname IS NULL),
           string_agg(quote_ident(k.key), ', ') FILTER (WHERE a.attname IS NOT NULL)
      INTO unknown, cols
      FROM jsonb_object_keys(r) k (key)
      LEFT JOIN pg_attribute a ON a.attrelid = format('public.%I', t)::regclass AND a.attname = k.key AND a.attnum > 0 AND NOT a.attisdropped;
    IF unknown IS NOT NULL THEN
      RAISE EXCEPTION 'Unknown columns in %: %', t, unknown USING ERRCODE = 'ZK041';
    END IF;
    keys := (SELECT string_agg(quote_ident(k), ', ') FROM unnest(zaki_key_columns(t)) k);
    IF c ->> 'o' = 'I' THEN
      EXECUTE format('INSERT INTO %1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::%1$I, $1)', t, cols) USING r;
    ELSIF c ->> 'o' = 'U' THEN
      EXECUTE format('UPDATE %1$I SET (%2$s) = (SELECT %2$s FROM jsonb_populate_record(NULL::%1$I, $1)) WHERE (%3$s) = (SELECT %3$s FROM jsonb_populate_record(NULL::%1$I, $1))', t, cols, keys)
        USING r;
      GET DIAGNOSTICS hit = ROW_COUNT;
      IF hit <> 1 THEN RAISE EXCEPTION 'Change % needs a row of % that is missing', c ->> 's', t USING ERRCODE = 'ZK043'; END IF;
    ELSE
      EXECUTE format('DELETE FROM %1$I WHERE (%2$s) = (SELECT %2$s FROM jsonb_populate_record(NULL::%1$I, $1))', t, keys) USING r;
      GET DIAGNOSTICS hit = ROW_COUNT;
      IF hit <> 1 THEN RAISE EXCEPTION 'Change % needs a row of % that is missing', c ->> 's', t USING ERRCODE = 'ZK043'; END IF;
    END IF;
    n := n + 1;
  END LOOP;
  -- Constraints that wait for the commit run now, so a refusal names this batch.
  SET CONSTRAINTS ALL IMMEDIATE;
  PERFORM set_config('app.replicating', 'off', true);
  RETURN n;
END $$;

-- 4. Vendor rows, sent down in the signed bundle ------------------------------------------
-- The caller has checked the signature. Runs as zaki_platform.
-- `p_rows` is [{"t": table, "r": row}, …], parents first.
CREATE FUNCTION zaki_apply_vendor_rows(p_tenant uuid, p_rows jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c jsonb; r jsonb; t text; cols text; changes text; owned text[];
BEGIN
  PERFORM set_config('app.replicating', 'on', true);
  FOR c IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    t := c ->> 't'; r := c -> 'r';
    IF t <> ALL (ARRAY['tenants', 'sync_nodes', 'dossiers', 'establishments', 'publisher_commitments']) THEN
      RAISE EXCEPTION 'Table % is not part of a bundle', t USING ERRCODE = 'ZK041';
    END IF;
    IF (r ->> CASE WHEN t = 'tenants' THEN 'id' ELSE 'tenant_id' END)::uuid IS DISTINCT FROM p_tenant THEN
      RAISE EXCEPTION 'A row of another tenant' USING ERRCODE = 'ZK042';
    END IF;
    owned := CASE t
      WHEN 'dossiers' THEN (zaki_replication_rule(t)).own_columns
      -- A place of business is created with its company, then managed by the customer.
      WHEN 'establishments' THEN '{}'
      ELSE ARRAY(SELECT jsonb_object_keys(r)) END;
    SELECT string_agg(quote_ident(k.key), ', '),
           string_agg(format('%1$I = excluded.%1$I', k.key), ', ') FILTER (WHERE k.key = ANY (owned) AND k.key NOT IN ('id', 'tenant_id', 'created_at', 'version', 'updated_at'))
      INTO cols, changes
      FROM jsonb_object_keys(r) k (key)
      JOIN pg_attribute a ON a.attrelid = format('public.%I', t)::regclass AND a.attname = k.key AND a.attnum > 0 AND NOT a.attisdropped;
    IF t = 'publisher_commitments' THEN changes := NULL; END IF;
    EXECUTE format('INSERT INTO %1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::%1$I, $1) ON CONFLICT (%3$s) %4$s', t, cols,
      CASE WHEN t IN ('tenants', 'publisher_commitments') THEN 'id' ELSE 'tenant_id, id' END,
      CASE WHEN changes IS NULL THEN 'DO NOTHING' ELSE 'DO UPDATE SET ' || changes END) USING r;
  END LOOP;
  PERFORM set_config('app.replicating', 'off', true);
END $$;

-- 5. Published rulesets -------------------------------------------------------------------
-- `p_ruleset` is {"legal_rulesets": row, "legal_tva_rates": [rows], …}. A draft that came with
-- the migrations gives way to the published text of the same law and version.
CREATE FUNCTION zaki_apply_ruleset(p_ruleset jsonb) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE head jsonb := p_ruleset -> 'legal_rulesets'; known legal_rulesets; t text;
BEGIN
  SELECT * INTO known FROM legal_rulesets WHERE code = head ->> 'code' AND version = (head ->> 'version')::int FOR NO KEY UPDATE;
  IF known.status <> 'DRAFT' THEN
    IF known.id <> (head ->> 'id')::uuid OR known.content_sha256 IS DISTINCT FROM head ->> 'content_sha256' THEN
      RAISE EXCEPTION 'Ruleset % v% differs from the one published here', known.code, known.version USING ERRCODE = 'ZK003';
    END IF;
    UPDATE legal_rulesets SET status = (head ->> 'status')::legal_ruleset_status, effective_to = (head ->> 'effective_to')::date, updated_at = now()
     WHERE id = known.id AND (status::text, effective_to) IS DISTINCT FROM (head ->> 'status', (head ->> 'effective_to')::date);
    RETURN FOUND;
  END IF;
  DELETE FROM legal_rulesets WHERE id = known.id;
  INSERT INTO legal_rulesets SELECT (jsonb_populate_record(NULL::legal_rulesets, head || '{"status": "DRAFT"}')).*;
  FOREACH t IN ARRAY ARRAY['legal_tva_rates', 'legal_stamp_brackets', 'legal_irg_brackets', 'legal_contribution_rates',
    'legal_parameters', 'legal_payment_modes', 'legal_g50_lines'] LOOP
    EXECUTE format('INSERT INTO %1$I SELECT (jsonb_populate_record(NULL::%1$I, value)).* FROM jsonb_array_elements($1)', t)
      USING coalesce(p_ruleset -> t, '[]');
  END LOOP;
  UPDATE legal_rulesets SET status = (head ->> 'status')::legal_ruleset_status WHERE id = (head ->> 'id')::uuid;
  RETURN true;
END $$;

-- 6. First filling of an empty server ----------------------------------------------------
-- Copies rows as they are, history included, with the triggers off: they check how a row comes
-- to life, not how it looks at the end. It therefore works only for an installation that holds
-- no other customer and does not replicate yet, and the caller verifies every chain afterwards.
CREATE FUNCTION zaki_load_rows(p_tenant uuid, p_table text, p_rows jsonb) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int; cols text; unknown text; changes text := 'DO NOTHING';
BEGIN
  IF EXISTS (SELECT 1 FROM replication_tenants) OR EXISTS (SELECT 1 FROM tenants WHERE id <> p_tenant) THEN
    RAISE EXCEPTION 'This installation is already in use' USING ERRCODE = 'ZK044';
  END IF;
  IF NOT (zaki_replication_rule(p_table)).travels OR to_regclass(format('public.%I', p_table)) IS NULL THEN
    RAISE EXCEPTION 'Table % is not replicated here', p_table USING ERRCODE = 'ZK041';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_rows) x WHERE (x.value ->> 'tenant_id')::uuid IS DISTINCT FROM p_tenant) THEN
    RAISE EXCEPTION 'A row of another tenant' USING ERRCODE = 'ZK042';
  END IF;
  SELECT string_agg(k.key, ', ') FILTER (WHERE a.attname IS NULL),
         string_agg(quote_ident(k.key), ', ') FILTER (WHERE a.attname IS NOT NULL)
    INTO unknown, cols
    FROM jsonb_object_keys(p_rows -> 0) k (key)
    LEFT JOIN pg_attribute a ON a.attrelid = format('public.%I', p_table)::regclass AND a.attname = k.key AND a.attnum > 0 AND NOT a.attisdropped;
  IF unknown IS NOT NULL THEN RAISE EXCEPTION 'Unknown columns in %: %', p_table, unknown USING ERRCODE = 'ZK041'; END IF;
  -- The bundle created these rows with the vendor's columns only. The company's own come now.
  IF p_table IN ('dossiers', 'establishments') THEN
    SELECT 'DO UPDATE SET ' || string_agg(format('%1$I = excluded.%1$I', k.key), ', ') INTO changes FROM jsonb_object_keys(p_rows -> 0) k (key);
  END IF;
  PERFORM set_config('session_replication_role', 'replica', true);
  EXECUTE format('INSERT INTO %1$I (%2$s) SELECT %2$s FROM jsonb_populate_recordset(NULL::%1$I, $1) ON CONFLICT (%3$s) %4$s', p_table, cols,
    (SELECT string_agg(quote_ident(k), ', ') FROM unnest(zaki_key_columns(p_table)) k), changes) USING p_rows;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('session_replication_role', 'origin', true);
  RETURN n;
END $$;

-- Foreign keys were not checked during the load. Returns the ones that lead nowhere.
CREATE FUNCTION zaki_broken_links(p_tenant uuid) RETURNS TABLE (constraint_name text, missing bigint)
LANGUAGE plpgsql STABLE AS $$
DECLARE f record; n bigint;
BEGIN
  FOR f IN
    SELECT c.conname, c.conrelid::regclass AS child, c.confrelid::regclass AS parent,
           string_agg(format('p.%I = x.%I', fa.attname, ca.attname), ' AND ' ORDER BY k.i) AS same,
           string_agg(format('x.%I IS NOT NULL', ca.attname), ' AND ' ORDER BY k.i) AS filled
      FROM pg_constraint c
      CROSS JOIN LATERAL unnest(c.conkey, c.confkey) WITH ORDINALITY k (child_no, parent_no, i)
      JOIN pg_attribute ca ON ca.attrelid = c.conrelid AND ca.attnum = k.child_no
      JOIN pg_attribute fa ON fa.attrelid = c.confrelid AND fa.attnum = k.parent_no
      JOIN pg_class t ON t.oid = c.conrelid
     WHERE c.contype = 'f' AND t.relnamespace = 'public'::regnamespace AND (zaki_replication_rule(t.relname)).travels
       AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = t.oid AND a.attname = 'tenant_id')
     GROUP BY c.oid, c.conname, c.conrelid, c.confrelid
  LOOP
    EXECUTE format('SELECT count(*) FROM %s x WHERE x.tenant_id = $1 AND %s AND NOT EXISTS (SELECT 1 FROM %s p WHERE %s)', f.child, f.filled, f.parent, f.same)
      INTO n USING p_tenant;
    IF n > 0 THEN constraint_name := f.conname; missing := n; RETURN NEXT; END IF;
  END LOOP;
END $$;

REVOKE EXECUTE ON FUNCTION zaki_replication_rule(text), zaki_key_columns(text), zaki_replicate(), zaki_install_replication(), zaki_apply_changes(uuid, jsonb, bigint[]),
  zaki_apply_vendor_rows(uuid, jsonb), zaki_apply_ruleset(jsonb), zaki_load_rows(uuid, text, jsonb), zaki_broken_links(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION zaki_replication_rule(text), zaki_key_columns(text), zaki_replicate(), zaki_broken_links(uuid) TO zaki_app, zaki_platform, zaki_readonly;
GRANT EXECUTE ON FUNCTION zaki_apply_changes(uuid, jsonb, bigint[]) TO zaki_app;
GRANT EXECUTE ON FUNCTION zaki_apply_vendor_rows(uuid, jsonb), zaki_apply_ruleset(jsonb), zaki_load_rows(uuid, text, jsonb) TO zaki_platform;
