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
    "started_xid" xid8 NOT NULL DEFAULT pg_current_xact_id(),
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
    "payload" TEXT,
    "payload_hash" CHAR(64) NOT NULL,
    "prev_hash" CHAR(64) NOT NULL,
    "batch_hash" CHAR(64) NOT NULL,
    "signature" TEXT NOT NULL,
    "change_count" INTEGER NOT NULL,
    "sealed_at" TIMESTAMPTZ(3) NOT NULL,
    "acknowledged_at" TIMESTAMPTZ(3),

    CONSTRAINT "replication_batches_pkey" PRIMARY KEY ("tenant_id","node_id","node_seq")
);
CREATE TABLE "replication_files" (
    "tenant_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "replication_files_pkey" PRIMARY KEY ("tenant_id","file_id")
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
    "replaced_seq" BIGINT,
    "replaced_hash" CHAR(64),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "node_enrollments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "node_enrollments_code_hash_key" ON "node_enrollments"("code_hash");
CREATE INDEX "node_enrollments_tenant_id_node_id_idx" ON "node_enrollments"("tenant_id", "node_id");
CREATE INDEX "node_enrollments_created_by_id_idx" ON "node_enrollments"("created_by_id");
ALTER TABLE "replication_tenants" ADD CONSTRAINT "replication_tenants_tenant_id_node_id_fkey" FOREIGN KEY ("tenant_id", "node_id") REFERENCES "sync_nodes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "replication_batches" ADD CONSTRAINT "replication_batches_tenant_id_node_id_fkey" FOREIGN KEY ("tenant_id", "node_id") REFERENCES "sync_nodes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "replication_files" ADD CONSTRAINT "replication_files_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "node_enrollments" ADD CONSTRAINT "node_enrollments_tenant_id_node_id_fkey" FOREIGN KEY ("tenant_id", "node_id") REFERENCES "sync_nodes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "node_enrollments" ADD CONSTRAINT "node_enrollments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "platform_users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE replication_log ADD CONSTRAINT ck_replication_log_operation CHECK (operation IN ('I', 'U', 'D'));

-- Security --------------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['replication_tenants', 'replication_log', 'replication_batches', 'replication_files', 'node_enrollments'] LOOP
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
GRANT SELECT, INSERT, DELETE ON replication_files TO zaki_app;
GRANT DELETE ON replication_files TO zaki_platform;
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
      'sync_envelopes', 'sync_anomalies', 'sync_cursors', 'replication_tenants', 'replication_log', 'replication_batches', 'replication_files']),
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

-- 3. Sealing ----------------------------------------------------------------------------
-- Takes the oldest changes out of the log as the text of one batch, or null when none is ready.
-- A batch holds whole transactions only, because the cloud applies it in one, and it never
-- overtakes a change it may depend on:
--   * a transaction still running, or one that ended after the oldest running one began, waits;
--   * so does everything logged after its first change;
--   * a transaction with changes on both sides of the limit moves the limit before its first.
-- `p_max` is a wish: one transaction with more changes than that travels alone.
CREATE FUNCTION zaki_seal_changes(p_tenant uuid, p_max int, OUT payload text, OUT change_count int) LANGUAGE plpgsql AS $$
DECLARE oldest xid8 := pg_snapshot_xmin(pg_current_snapshot()); ready bigint; stop bigint; earlier bigint; size bigint := p_max;
BEGIN
  SELECT min(seq) INTO ready FROM replication_log WHERE tenant_id = p_tenant AND xid >= oldest;
  LOOP
    SELECT seq INTO stop FROM replication_log WHERE tenant_id = p_tenant ORDER BY seq OFFSET size LIMIT 1;
    EXIT WHEN stop IS NULL AND ready IS NULL;
    stop := least(stop, ready);
    LOOP
      SELECT min(a.seq) INTO earlier FROM replication_log a
       WHERE a.tenant_id = p_tenant AND a.seq < stop
         AND EXISTS (SELECT 1 FROM replication_log b WHERE b.tenant_id = p_tenant AND b.xid = a.xid AND b.seq >= stop);
      EXIT WHEN earlier IS NULL;
      stop := earlier;
    END LOOP;
    EXIT WHEN EXISTS (SELECT 1 FROM replication_log WHERE tenant_id = p_tenant AND seq < stop);
    -- Nothing whole fits. Either the first transaction is larger than the wish, or it is not ready.
    IF NOT EXISTS (SELECT 1 FROM replication_log WHERE tenant_id = p_tenant OFFSET size) THEN RETURN; END IF;
    size := size * 4;
  END LOOP;
  WITH taken AS (
    DELETE FROM replication_log WHERE tenant_id = p_tenant AND xid < oldest AND (stop IS NULL OR seq < stop)
    RETURNING seq, table_name, operation, row_data
  )
  SELECT '[' || string_agg(jsonb_build_object('s', seq, 't', table_name, 'o', operation, 'r', row_data)::text, ',' ORDER BY seq) || ']', count(*)
    INTO payload, change_count FROM taken;
END $$;
CREATE INDEX replication_log_tenant_id_xid_idx ON replication_log (tenant_id, xid);

-- 4. Replaying ---------------------------------------------------------------------------
-- Applies changes in order, as the caller's own role: row-level security and every fiscal
-- trigger apply. `p_changes` is [{"s": seq, "t": table, "o": "I"|"U"|"D", "r": row}, …].
-- Only columns that this release knows and the row contains are written, so an older server can
-- send to a newer cloud. A column unknown here is an error: update the cloud first.
CREATE FUNCTION zaki_apply_changes(p_tenant uuid, p_changes jsonb) RETURNS int LANGUAGE plpgsql AS $$
DECLARE c jsonb; r jsonb; t text; rule record; cols text; keys text; unknown text; n int := 0; hit int;
BEGIN
  PERFORM set_config('app.replicating', 'on', true);
  FOR c IN SELECT value FROM jsonb_array_elements(p_changes) LOOP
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

-- 5. Vendor rows, sent down in the signed bundle ------------------------------------------
-- `row_list` is [{"t": table, "r": row}, …], parents first. `basis` is the part that a change of
-- the vendor alters: a bundle is sent again only when it differs.
CREATE FUNCTION zaki_vendor_rows(p_tenant uuid, OUT row_list text, OUT basis text) LANGUAGE sql STABLE AS $$
  SELECT '[' || string_agg(jsonb_build_object('t', t, 'r', r)::text, ',' ORDER BY rank, r ->> 'id') || ']',
         string_agg(CASE WHEN t = 'establishments' THEN r ->> 'id' ELSE (r - 'updated_at')::text END, ',' ORDER BY rank, r ->> 'id') FROM (
    -- The vendor's own notes and price plan stay with the vendor.
    SELECT 1 AS rank, 'tenants' AS t, to_jsonb(x) - ARRAY['preset_id', 'internal_notes'] AS r FROM tenants x WHERE id = p_tenant
    UNION ALL
    SELECT 2, 'sync_nodes', to_jsonb(x) - (zaki_replication_rule('sync_nodes')).own_columns - 'license_id'
      FROM sync_nodes x WHERE tenant_id = p_tenant AND kind <> 'VAN_DEVICE'
    UNION ALL
    SELECT 3, 'dossiers', (SELECT jsonb_object_agg(k.key, k.value) FROM jsonb_each(to_jsonb(x)) k
                            WHERE k.key = ANY ((zaki_replication_rule('dossiers')).own_columns || ARRAY['id', 'tenant_id', 'created_at'])
                              AND k.key <> ALL (ARRAY['version', 'updated_at']))
      FROM dossiers x WHERE tenant_id = p_tenant
    UNION ALL
    SELECT 4, 'establishments', to_jsonb(x) - ARRAY['version', 'updated_at'] FROM establishments x WHERE tenant_id = p_tenant
    UNION ALL
    SELECT 5, 'publisher_commitments', to_jsonb(x) || '{"issued_by_id": null}' FROM publisher_commitments x WHERE tenant_id = p_tenant
  ) rows
$$;
CREATE FUNCTION zaki_ruleset_texts() RETURNS SETOF text LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('legal_rulesets', to_jsonb(h) || '{"published_by_id": null}',
           'legal_tva_rates', (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM legal_tva_rates x WHERE ruleset_id = h.id),
           'legal_stamp_brackets', (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM legal_stamp_brackets x WHERE ruleset_id = h.id),
           'legal_irg_brackets', (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM legal_irg_brackets x WHERE ruleset_id = h.id),
           'legal_contribution_rates', (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM legal_contribution_rates x WHERE ruleset_id = h.id),
           'legal_parameters', (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM legal_parameters x WHERE ruleset_id = h.id),
           'legal_payment_modes', (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM legal_payment_modes x WHERE ruleset_id = h.id),
           'legal_g50_lines', (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM legal_g50_lines x WHERE ruleset_id = h.id))::text
    FROM legal_rulesets h WHERE status <> 'DRAFT'
   -- A replaced ruleset gives up its dates before its successor takes them.
   ORDER BY status = 'PUBLISHED', effective_from, version
$$;

-- The caller has checked the signature. Runs as zaki_platform.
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

-- 6. Published rulesets -------------------------------------------------------------------
-- `p_ruleset`, one of the texts above, is {"legal_rulesets": row, "legal_tva_rates": [rows], …}. A draft that came with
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

-- 7. First filling of an empty server ----------------------------------------------------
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

-- One page of a table in the order of its key, for the above. `p_after` is the key of the last
-- row received. A page stops near 2 MB, but always holds at least one row.
CREATE FUNCTION zaki_read_rows(p_tenant uuid, p_table text, p_after jsonb, OUT row_list text, OUT last_key jsonb) LANGUAGE plpgsql STABLE AS $$
DECLARE keys text;
BEGIN
  IF NOT (zaki_replication_rule(p_table)).travels OR to_regclass(format('public.%I', p_table)) IS NULL THEN
    RAISE EXCEPTION 'Table % is not replicated here', p_table USING ERRCODE = 'ZK041';
  END IF;
  keys := (SELECT string_agg(quote_ident(k), ', ') FROM unnest(zaki_key_columns(p_table)) k);
  EXECUTE format('
    WITH page AS (
      SELECT r, n, sum(length(r::text)) OVER (ORDER BY n) AS size FROM (
        SELECT to_jsonb(x) AS r, row_number() OVER (ORDER BY %2$s) AS n FROM %1$I x
         WHERE tenant_id = $1 AND ($2 IS NULL OR (%2$s) > (SELECT %2$s FROM jsonb_populate_record(NULL::%1$I, $2)))
         ORDER BY %2$s LIMIT 2000) x)
    SELECT ''['' || string_agg(r::text, '','' ORDER BY n) || '']'', (array_agg(r ORDER BY n DESC))[1] FROM page WHERE n = 1 OR size < 2000000', p_table, keys)
    INTO row_list, last_key USING p_tenant, p_after;
  last_key := (SELECT jsonb_object_agg(k, last_key -> k) FROM unnest(zaki_key_columns(p_table)) k WHERE last_key IS NOT NULL);
END $$;
CREATE FUNCTION zaki_replicated_tables() RETURNS SETOF text LANGUAGE sql STABLE AS $$
  SELECT c.relname::text FROM pg_class c JOIN pg_trigger g ON g.tgrelid = c.oid AND g.tgname = 'trg_00_replicate' ORDER BY 1
$$;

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

REVOKE EXECUTE ON FUNCTION zaki_replication_rule(text), zaki_key_columns(text), zaki_replicate(), zaki_install_replication(), zaki_apply_changes(uuid, jsonb),
  zaki_seal_changes(uuid, int), zaki_vendor_rows(uuid), zaki_ruleset_texts(), zaki_read_rows(uuid, text, jsonb), zaki_replicated_tables(),
  zaki_apply_vendor_rows(uuid, jsonb), zaki_apply_ruleset(jsonb), zaki_load_rows(uuid, text, jsonb), zaki_broken_links(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION zaki_replication_rule(text), zaki_key_columns(text), zaki_replicate(), zaki_broken_links(uuid), zaki_replicated_tables() TO zaki_app, zaki_platform, zaki_readonly;
GRANT EXECUTE ON FUNCTION zaki_apply_changes(uuid, jsonb), zaki_seal_changes(uuid, int), zaki_read_rows(uuid, text, jsonb) TO zaki_app;
GRANT EXECUTE ON FUNCTION zaki_vendor_rows(uuid), zaki_ruleset_texts(), zaki_apply_vendor_rows(uuid, jsonb), zaki_apply_ruleset(jsonb), zaki_load_rows(uuid, text, jsonb) TO zaki_platform;
