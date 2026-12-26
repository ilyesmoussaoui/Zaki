-- The order portal: a wholesaler's own clients sign in, order at their prices and see their
-- account. An order is a BC of sales_documents, channel PORTAL. These tables hold the rest.
UPDATE modules SET availability = 'GA' WHERE key = 'b2b_order_portal';
INSERT INTO preset_modules (id, preset_id, module_key, enabled)
SELECT uuidv7(), id, 'b2b_order_portal', true FROM presets WHERE code = 'ENTERPRISE_SUR_MESURE'
ON CONFLICT (preset_id, module_key) DO NOTHING;

-- 1. People. The table was reserved in the first migration and nothing ever wrote to it, so a
-- mandatory column needs no default. They sign in with a phone or an e-mail address, and have no
-- password until they accept their invitation.
ALTER TABLE portal_users
  ADD COLUMN dossier_id UUID NOT NULL,
  ADD COLUMN phone VARCHAR(16),
  ADD COLUMN sees_account BOOLEAN NOT NULL DEFAULT true,
  ALTER COLUMN email DROP NOT NULL,
  ALTER COLUMN password_hash DROP NOT NULL,
  ADD CONSTRAINT portal_users_login_ck CHECK (phone IS NOT NULL OR email IS NOT NULL),
  ADD CONSTRAINT portal_users_phone_ck CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  ADD CONSTRAINT portal_users_email_ck CHECK (email = lower(email)),
  ADD CONSTRAINT portal_users_tenant_id_dossier_id_fkey FOREIGN KEY (tenant_id, dossier_id)
    REFERENCES dossiers (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT;
DROP INDEX portal_users_tenant_id_email_key;
CREATE UNIQUE INDEX portal_users_tenant_id_dossier_id_id_key ON portal_users (tenant_id, dossier_id, id);
CREATE UNIQUE INDEX portal_users_tenant_id_dossier_id_email_key ON portal_users (tenant_id, dossier_id, email);
CREATE UNIQUE INDEX portal_users_tenant_id_dossier_id_phone_key ON portal_users (tenant_id, dossier_id, phone);

-- 2. The link that lets a person choose a password, once. Only its hash is kept.
CREATE TABLE portal_invitations (
  tenant_id      UUID           NOT NULL,
  id             UUID           NOT NULL,
  portal_user_id UUID           NOT NULL,
  token_hash     CHAR(64)       NOT NULL,
  expires_at     TIMESTAMPTZ(3) NOT NULL,
  used_at        TIMESTAMPTZ(3),
  cancelled_at   TIMESTAMPTZ(3),
  created_by_id  UUID           NOT NULL,
  created_at     TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT portal_invitations_pkey PRIMARY KEY (tenant_id, id),
  CONSTRAINT portal_invitations_tenant_id_portal_user_id_fkey FOREIGN KEY (tenant_id, portal_user_id)
    REFERENCES portal_users (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT portal_invitations_tenant_id_created_by_id_fkey FOREIGN KEY (tenant_id, created_by_id)
    REFERENCES users (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX portal_invitations_tenant_id_token_hash_key ON portal_invitations (tenant_id, token_hash);
CREATE INDEX portal_invitations_tenant_id_portal_user_id_idx ON portal_invitations (tenant_id, portal_user_id);
CREATE INDEX portal_invitations_tenant_id_created_by_id_idx ON portal_invitations (tenant_id, created_by_id);

-- 3. Sessions belong to one installation, like those of the staff.
CREATE TABLE portal_sessions (
  tenant_id      UUID           NOT NULL,
  id             UUID           NOT NULL,
  portal_user_id UUID           NOT NULL,
  token_hash     CHAR(64)       NOT NULL,
  ip_address     VARCHAR(45),
  user_agent     VARCHAR(400),
  expires_at     TIMESTAMPTZ(3) NOT NULL,
  revoked_at     TIMESTAMPTZ(3),
  created_at     TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT portal_sessions_pkey PRIMARY KEY (tenant_id, id),
  CONSTRAINT portal_sessions_tenant_id_portal_user_id_fkey FOREIGN KEY (tenant_id, portal_user_id)
    REFERENCES portal_users (tenant_id, id) ON DELETE CASCADE ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX portal_sessions_token_hash_key ON portal_sessions (token_hash);
CREATE INDEX portal_sessions_tenant_id_portal_user_id_idx ON portal_sessions (tenant_id, portal_user_id);

-- 4. What a client asked for. The BC may change until it is validated; this does not.
CREATE TABLE portal_orders (
  tenant_id         UUID           NOT NULL,
  dossier_id        UUID           NOT NULL,
  id                UUID           NOT NULL,
  sales_document_id UUID           NOT NULL,
  portal_user_id    UUID           NOT NULL,
  asked             JSONB          NOT NULL,
  asked_ttc         DECIMAL(18, 4) NOT NULL,
  sent_at           TIMESTAMPTZ(3) NOT NULL,
  cancelled_at      TIMESTAMPTZ(3),
  created_at        TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT portal_orders_pkey PRIMARY KEY (tenant_id, id),
  CONSTRAINT portal_orders_tenant_id_dossier_id_fkey FOREIGN KEY (tenant_id, dossier_id)
    REFERENCES dossiers (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT portal_orders_tenant_id_dossier_id_sales_document_id_fkey FOREIGN KEY (tenant_id, dossier_id, sales_document_id)
    REFERENCES sales_documents (tenant_id, dossier_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT portal_orders_tenant_id_dossier_id_portal_user_id_fkey FOREIGN KEY (tenant_id, dossier_id, portal_user_id)
    REFERENCES portal_users (tenant_id, dossier_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX portal_orders_tenant_id_dossier_id_sales_document_id_key ON portal_orders (tenant_id, dossier_id, sales_document_id);
CREATE INDEX portal_orders_tenant_id_dossier_id_portal_user_id_idx ON portal_orders (tenant_id, dossier_id, portal_user_id);
CREATE INDEX portal_orders_tenant_id_dossier_id_sent_at_idx ON portal_orders (tenant_id, dossier_id, sent_at);

-- 5. How a company runs its portal. No row: the defaults.
CREATE TABLE portal_settings (
  tenant_id          UUID           NOT NULL,
  dossier_id         UUID           NOT NULL,
  accepts_orders     BOOLEAN        NOT NULL DEFAULT true,
  shows_availability BOOLEAN        NOT NULL DEFAULT true,
  minimum_order_ht   DECIMAL(18, 4),
  welcome_fr         VARCHAR(300),
  welcome_ar         VARCHAR(300),
  version            INTEGER        NOT NULL DEFAULT 1,
  created_at         TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT portal_settings_pkey PRIMARY KEY (tenant_id, dossier_id),
  CONSTRAINT portal_settings_minimum_ck CHECK (minimum_order_ht > 0),
  CONSTRAINT portal_settings_tenant_id_dossier_id_fkey FOREIGN KEY (tenant_id, dossier_id)
    REFERENCES dossiers (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE TABLE portal_hidden_families (
  tenant_id  UUID           NOT NULL,
  dossier_id UUID           NOT NULL,
  family_id  UUID           NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT portal_hidden_families_pkey PRIMARY KEY (tenant_id, dossier_id, family_id),
  CONSTRAINT portal_hidden_families_tenant_id_dossier_id_fkey FOREIGN KEY (tenant_id, dossier_id)
    REFERENCES dossiers (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT portal_hidden_families_tenant_id_family_id_fkey FOREIGN KEY (tenant_id, family_id)
    REFERENCES product_families (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX portal_hidden_families_tenant_id_family_id_idx ON portal_hidden_families (tenant_id, family_id);

ALTER TABLE portal_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_invitations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON portal_invitations TO zaki_app, zaki_platform, zaki_readonly
  USING (tenant_id = (SELECT zaki_current_tenant())) WITH CHECK (tenant_id = (SELECT zaki_current_tenant()));
CREATE POLICY owner_migrations ON portal_invitations TO CURRENT_USER USING (true) WITH CHECK (true);
REVOKE ALL ON portal_invitations FROM PUBLIC, zaki_app, zaki_platform, zaki_readonly;
GRANT SELECT, INSERT, UPDATE ON portal_invitations TO zaki_app;
ALTER TABLE portal_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON portal_sessions TO zaki_app, zaki_platform, zaki_readonly
  USING (tenant_id = (SELECT zaki_current_tenant())) WITH CHECK (tenant_id = (SELECT zaki_current_tenant()));
CREATE POLICY owner_migrations ON portal_sessions TO CURRENT_USER USING (true) WITH CHECK (true);
REVOKE ALL ON portal_sessions FROM PUBLIC, zaki_app, zaki_platform, zaki_readonly;
GRANT SELECT, INSERT, UPDATE, DELETE ON portal_sessions TO zaki_app;
ALTER TABLE portal_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_orders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON portal_orders TO zaki_app, zaki_platform, zaki_readonly
  USING (tenant_id = (SELECT zaki_current_tenant())) WITH CHECK (tenant_id = (SELECT zaki_current_tenant()));
CREATE POLICY owner_migrations ON portal_orders TO CURRENT_USER USING (true) WITH CHECK (true);
REVOKE ALL ON portal_orders FROM PUBLIC, zaki_app, zaki_platform, zaki_readonly;
GRANT SELECT, INSERT, UPDATE ON portal_orders TO zaki_app;
GRANT SELECT ON portal_orders TO zaki_readonly;
ALTER TABLE portal_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON portal_settings TO zaki_app, zaki_platform, zaki_readonly
  USING (tenant_id = (SELECT zaki_current_tenant())) WITH CHECK (tenant_id = (SELECT zaki_current_tenant()));
CREATE POLICY owner_migrations ON portal_settings TO CURRENT_USER USING (true) WITH CHECK (true);
REVOKE ALL ON portal_settings FROM PUBLIC, zaki_app, zaki_platform, zaki_readonly;
GRANT SELECT, INSERT, UPDATE ON portal_settings TO zaki_app;
GRANT SELECT ON portal_settings TO zaki_readonly;
ALTER TABLE portal_hidden_families ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_hidden_families FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON portal_hidden_families TO zaki_app, zaki_platform, zaki_readonly
  USING (tenant_id = (SELECT zaki_current_tenant())) WITH CHECK (tenant_id = (SELECT zaki_current_tenant()));
CREATE POLICY owner_migrations ON portal_hidden_families TO CURRENT_USER USING (true) WITH CHECK (true);
REVOKE ALL ON portal_hidden_families FROM PUBLIC, zaki_app, zaki_platform, zaki_readonly;
GRANT SELECT, INSERT, DELETE ON portal_hidden_families TO zaki_app;
GRANT SELECT ON portal_hidden_families TO zaki_readonly;

-- 6. Sessions stay on the server that opened them, and so does the time of the last sign-in. The
-- trigger is put back with the new rule when the migrations have run.
CREATE OR REPLACE FUNCTION zaki_replication_rule(p_table text, OUT travels boolean, OUT rows_allowed boolean, OUT own_columns text[])
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT
    p_table <> ALL (ARRAY[
      -- Written by the control plane, and sent down in the signed bundle.
      'tenants', 'subscriptions', 'subscription_payments', 'tenant_module_overrides', 'tenant_flag_overrides',
      'tenant_quota_overrides', 'entitlement_snapshots', 'licenses', 'publisher_commitments', 'impersonation_sessions',
      'platform_audit_logs', 'node_enrollments',
      -- Technical state of one installation.
      'quota_usages', 'user_sessions', 'portal_sessions', 'change_feed', 'outbox_events', 'idempotency_keys',
      'sync_envelopes', 'sync_anomalies', 'sync_cursors', 'replication_tenants', 'replication_log', 'replication_batches', 'replication_files']),
    p_table = ANY (ARRAY['audit_logs', 'dossiers', 'establishments', 'sync_nodes']),
    CASE p_table
      WHEN 'users' THEN ARRAY['failed_logins', 'locked_until', 'last_login_at']
      WHEN 'portal_users' THEN ARRAY['last_login_at']
      WHEN 'sync_nodes' THEN ARRAY['app_version', 'last_node_seq', 'last_seen_at', 'last_sync_at']
      -- The legal identity belongs to the control plane; the other settings to the company.
      WHEN 'dossiers' THEN ARRAY['code', 'legal_name', 'legal_name_ar', 'legal_form', 'tax_regime', 'rc', 'nif', 'nis', 'ai',
        'activity_label', 'share_capital', 'address', 'address_ar', 'commune_id', 'wilaya_id',
        'home_node_id', 'is_default', 'archived_at', 'version']
      ELSE '{}'::text[] END || ARRAY['updated_at', 'version']
$$;
DROP TRIGGER trg_00_replicate ON portal_users;
