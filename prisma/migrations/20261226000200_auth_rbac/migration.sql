-- Authentication and RBAC.

-- 1. Users and administrators ------------------------------------------------------------
-- Set when someone else chose the password (invitation or reset). It stops working then.
ALTER TABLE users ADD COLUMN temp_password_expires_at TIMESTAMPTZ(3);
ALTER TABLE users ADD CONSTRAINT ck_users_username_lower CHECK (username = lower(username));

ALTER TABLE platform_users
  ADD COLUMN temp_password_expires_at TIMESTAMPTZ(3),
  -- Last accepted TOTP time step. A code cannot be used twice.
  ADD COLUMN mfa_last_step BIGINT,
  -- Addresses or CIDR blocks. Empty: any address.
  ADD COLUMN ip_allowlist VARCHAR(50)[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT ck_platform_users_email_lower CHECK (email = lower(email));

-- 2. Supervisor approvals ----------------------------------------------------------------
-- A supervisor's PIN lets one requester do one action once.
CREATE TABLE supervisor_approvals (
  tenant_id        UUID           NOT NULL,
  id               UUID           NOT NULL,
  scope_dossier_id UUID,
  requested_by_id  UUID           NOT NULL,
  approved_by_id   UUID           NOT NULL,
  permission_key   VARCHAR(120)   NOT NULL,
  subject_type     VARCHAR(80)    NOT NULL,
  subject_id       UUID           NOT NULL,
  facts            JSONB          NOT NULL,
  reason           TEXT,
  expires_at       TIMESTAMPTZ(3) NOT NULL,
  consumed_at      TIMESTAMPTZ(3),
  created_at       TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT supervisor_approvals_pkey PRIMARY KEY (tenant_id, id),
  CONSTRAINT ck_supervisor_approvals_two_people CHECK (requested_by_id <> approved_by_id),
  CONSTRAINT supervisor_approvals_tenant_id_fkey FOREIGN KEY (tenant_id)
    REFERENCES tenants (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT supervisor_approvals_tenant_id_scope_dossier_id_fkey FOREIGN KEY (tenant_id, scope_dossier_id)
    REFERENCES dossiers (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT supervisor_approvals_tenant_id_requested_by_id_fkey FOREIGN KEY (tenant_id, requested_by_id)
    REFERENCES users (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT supervisor_approvals_tenant_id_approved_by_id_fkey FOREIGN KEY (tenant_id, approved_by_id)
    REFERENCES users (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT supervisor_approvals_permission_key_fkey FOREIGN KEY (permission_key)
    REFERENCES permissions (key) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX supervisor_approvals_tenant_id_scope_dossier_id_idx ON supervisor_approvals (tenant_id, scope_dossier_id);
CREATE INDEX supervisor_approvals_tenant_id_requested_by_id_idx ON supervisor_approvals (tenant_id, requested_by_id);
CREATE INDEX supervisor_approvals_tenant_id_approved_by_id_idx ON supervisor_approvals (tenant_id, approved_by_id);
CREATE INDEX supervisor_approvals_permission_key_idx ON supervisor_approvals (permission_key);

ALTER TABLE supervisor_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE supervisor_approvals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON supervisor_approvals TO zaki_app, zaki_platform, zaki_readonly
  USING (tenant_id = (SELECT zaki_current_tenant())) WITH CHECK (tenant_id = (SELECT zaki_current_tenant()));
CREATE POLICY owner_migrations ON supervisor_approvals TO CURRENT_USER USING (true) WITH CHECK (true);

-- 3. Grants ------------------------------------------------------------------------------
REVOKE ALL ON supervisor_approvals FROM PUBLIC, zaki_app, zaki_platform, zaki_readonly;
GRANT SELECT, INSERT ON supervisor_approvals TO zaki_app;
-- Using an approval is the only change it can undergo.
GRANT UPDATE (consumed_at) ON supervisor_approvals TO zaki_app;
GRANT SELECT ON supervisor_approvals TO zaki_platform, zaki_readonly;
-- A role that nobody holds may be deleted. The foreign key from user_roles protects the others.
GRANT DELETE ON roles TO zaki_app;

-- 4. Permissions: packages/contracts/src/permissions.ts -------------------------------------
INSERT INTO permissions (key, module_key, name_fr, name_ar, is_sensitive) VALUES
  ('auth.user.read', 'wholesale_core', 'Voir les utilisateurs', 'عرض المستخدمين', false),
  ('auth.user.manage', 'wholesale_core', 'Gérer les utilisateurs', 'إدارة المستخدمين', true),
  ('auth.role.read', 'wholesale_core', 'Voir les rôles', 'عرض الأدوار', false),
  ('auth.role.manage', 'wholesale_core', 'Gérer les rôles', 'إدارة الأدوار', true),
  ('company.dossier.read', 'wholesale_core', 'Voir les informations de la société', 'عرض معلومات الشركة', false),
  ('company.dossier.manage', 'wholesale_core', 'Modifier les informations de la société', 'تعديل معلومات الشركة', true),
  ('audit.log.read', 'wholesale_core', 'Consulter le journal d''audit', 'الاطلاع على سجل التدقيق', false);
