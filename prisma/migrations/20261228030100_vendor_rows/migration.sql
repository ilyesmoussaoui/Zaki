-- The customer has root on their own server and can sign any batch with its key. Before this
-- release the cloud applied whatever such a batch said, so a modified server could rewrite the
-- legal identity of its company or add a server, and the vendor would then have signed the result
-- in the next bundle. The copy in the cloud now refuses what only the control plane decides.
CREATE OR REPLACE FUNCTION zaki_apply_changes(p_tenant uuid, p_changes jsonb) RETURNS int LANGUAGE plpgsql AS $$
DECLARE c jsonb; r jsonb; t text; rule record; cols text; keys text; unknown text; foreign_columns text[]; n int := 0; hit int;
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
    -- An honest server never sends these, see zaki_replicate and zaki_install_replication.
    foreign_columns := CASE WHEN c ->> 'o' = 'U'
      THEN ARRAY(SELECT k FROM unnest(rule.own_columns[1 : cardinality(rule.own_columns) - 2]) k WHERE r ? k) ELSE '{}' END;
    IF cardinality(foreign_columns) > 0
      OR (t = 'dossiers' AND c ->> 'o' <> 'U')
      OR (t = 'sync_nodes' AND (c ->> 'o' = 'D' OR r ->> 'kind' IS DISTINCT FROM 'VAN_DEVICE' OR EXISTS (
           SELECT 1 FROM sync_nodes x WHERE x.tenant_id = p_tenant AND x.id = (r ->> 'id')::uuid AND x.kind <> 'VAN_DEVICE')))
    THEN
      RAISE EXCEPTION 'The control plane decides on %, not the server of the customer', t || coalesce('.' || array_to_string(foreign_columns, ', '), '') USING ERRCODE = 'ZK044';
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
