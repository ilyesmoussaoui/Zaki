-- The code a driver types once on a new phone. Only its hash is kept.
CREATE TABLE van_device_invitations (
  tenant_id     UUID           NOT NULL,
  id            UUID           NOT NULL DEFAULT uuidv7(),
  node_id       UUID           NOT NULL,
  code_hash     CHAR(64)       NOT NULL,
  expires_at    TIMESTAMPTZ(3) NOT NULL,
  used_at       TIMESTAMPTZ(3),
  cancelled_at  TIMESTAMPTZ(3),
  created_by_id UUID           NOT NULL,
  created_at    TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT van_device_invitations_pkey PRIMARY KEY (tenant_id, id),
  CONSTRAINT van_device_invitations_tenant_id_node_id_fkey FOREIGN KEY (tenant_id, node_id)
    REFERENCES sync_nodes (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT van_device_invitations_tenant_id_created_by_id_fkey FOREIGN KEY (tenant_id, created_by_id)
    REFERENCES users (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX van_device_invitations_tenant_id_code_hash_key ON van_device_invitations (tenant_id, code_hash);
CREATE INDEX van_device_invitations_tenant_id_node_id_idx ON van_device_invitations (tenant_id, node_id);
CREATE INDEX van_device_invitations_tenant_id_created_by_id_idx ON van_device_invitations (tenant_id, created_by_id);

ALTER TABLE van_device_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE van_device_invitations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON van_device_invitations TO zaki_app, zaki_platform, zaki_readonly
  USING (tenant_id = (SELECT zaki_current_tenant())) WITH CHECK (tenant_id = (SELECT zaki_current_tenant()));
CREATE POLICY owner_migrations ON van_device_invitations TO CURRENT_USER USING (true) WITH CHECK (true);
REVOKE ALL ON van_device_invitations FROM PUBLIC, zaki_app, zaki_platform, zaki_readonly;
GRANT SELECT, INSERT, UPDATE ON van_device_invitations TO zaki_app;
