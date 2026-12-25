-- Wilayas and communes were seeded with random ids, different on every installation. A company
-- that moves between the cloud and a customer's server must find the same rows on both sides,
-- so their id now derives from their code.

-- A UUID version 8 (RFC 9562) made from a name. Every later seed uses it.
CREATE FUNCTION zaki_reference_id(kind text, code text) RETURNS uuid LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS
$$ SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-8' || substr(h, 14, 3) || '-a' || substr(h, 18, 3) || '-' || substr(h, 21, 12))::uuid
     FROM (SELECT encode(sha256(convert_to('zaki:' || kind || ':' || code, 'UTF8')), 'hex') AS h) s $$;
REVOKE EXECUTE ON FUNCTION zaki_reference_id(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION zaki_reference_id(text, text) TO zaki_app, zaki_platform, zaki_readonly;

DO $$
DECLARE f record;
BEGIN
  CREATE TEMP TABLE new_ids ON COMMIT DROP AS
    SELECT 'wilayas'::regclass AS source, id AS old_id, zaki_reference_id('wilaya', code) AS new_id FROM wilayas
    UNION ALL
    SELECT 'communes'::regclass, c.id, zaki_reference_id('commune', w.code || ':' || c.name_fr)
      FROM communes c JOIN wilayas w ON w.id = c.wilaya_id;

  CREATE TEMP TABLE links ON COMMIT DROP AS
    SELECT c.conrelid::regclass AS child, c.confrelid::regclass AS parent, c.conname, a.attname, pg_get_constraintdef(c.oid) AS definition
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
     WHERE c.contype = 'f' AND c.confrelid IN ('wilayas'::regclass, 'communes'::regclass);

  -- The keys are ON UPDATE RESTRICT, so they are removed and put back in this transaction.
  FOR f IN SELECT * FROM links LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', f.child, f.conname);
  END LOOP;
  UPDATE wilayas t SET id = n.new_id FROM new_ids n WHERE n.source = 'wilayas'::regclass AND n.old_id = t.id;
  UPDATE communes t SET id = n.new_id FROM new_ids n WHERE n.source = 'communes'::regclass AND n.old_id = t.id;
  FOR f IN SELECT * FROM links LOOP
    EXECUTE format('UPDATE %s t SET %I = n.new_id FROM new_ids n WHERE n.source = %L::regclass AND n.old_id = t.%I', f.child, f.attname, f.parent, f.attname);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', f.child, f.conname, f.definition);
  END LOOP;
END $$;
