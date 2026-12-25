-- SCF accounting: the queue of facts waiting to be posted, entry numbering and dates.

-- 1. New origins of an entry -------------------------------------------------------------
-- TAX_FILING: a filed G50. OPENING: the balances brought forward into a new year.
ALTER TYPE posting_source ADD VALUE 'TAX_FILING';
ALTER TYPE posting_source ADD VALUE 'OPENING';

CREATE TYPE accounting_fact_status AS ENUM ('PENDING', 'FAILED', 'POSTED', 'SKIPPED');

-- 2. Accounts and entries ----------------------------------------------------------------
-- Each cashbox and bank account has its own ledger account, so both can be compared.
ALTER TABLE gl_accounts ADD COLUMN treasury_account_id UUID;
ALTER TABLE gl_accounts ADD CONSTRAINT gl_accounts_tenant_id_dossier_id_treasury_account_id_fkey
  FOREIGN KEY (tenant_id, dossier_id, treasury_account_id)
  REFERENCES treasury_accounts (tenant_id, dossier_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE UNIQUE INDEX gl_accounts_tenant_id_dossier_id_treasury_account_id_key
  ON gl_accounts (tenant_id, dossier_id, treasury_account_id);
ALTER TABLE gl_accounts ADD CONSTRAINT ck_gl_accounts_code CHECK (code ~ '^[1-7][0-9]{0,19}$');

-- Date of the supporting document, when its month was already closed and the entry went to
-- the next open one.
ALTER TABLE journal_entries ADD COLUMN document_date DATE;
-- An entry is reversed once.
CREATE UNIQUE INDEX uq_journal_entries_reverses ON journal_entries (tenant_id, reverses_id)
  WHERE reverses_id IS NOT NULL AND status = 'POSTED';
-- Reports read an account over a range of dates.
CREATE INDEX ix_journal_entries_posted ON journal_entries (tenant_id, dossier_id, entry_date, id)
  WHERE status = 'POSTED';

-- 3. Entry numbers -----------------------------------------------------------------------
-- One row per journal and period, locked by the transaction that posts.
CREATE TABLE journal_counters (
  tenant_id  UUID           NOT NULL,
  dossier_id UUID           NOT NULL,
  id         UUID           NOT NULL,
  journal_id UUID           NOT NULL,
  period_id  UUID           NOT NULL,
  last_no    BIGINT         NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT journal_counters_pkey PRIMARY KEY (tenant_id, id),
  CONSTRAINT journal_counters_tenant_id_dossier_id_fkey FOREIGN KEY (tenant_id, dossier_id)
    REFERENCES dossiers (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT journal_counters_tenant_id_dossier_id_journal_id_fkey FOREIGN KEY (tenant_id, dossier_id, journal_id)
    REFERENCES journals (tenant_id, dossier_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT journal_counters_tenant_id_dossier_id_period_id_fkey FOREIGN KEY (tenant_id, dossier_id, period_id)
    REFERENCES accounting_periods (tenant_id, dossier_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX journal_counters_tenant_id_dossier_id_journal_id_period_id_key
  ON journal_counters (tenant_id, dossier_id, journal_id, period_id);
CREATE INDEX journal_counters_tenant_id_dossier_id_period_id_idx
  ON journal_counters (tenant_id, dossier_id, period_id);

-- 4. Facts -------------------------------------------------------------------------------
-- What the other modules announced, kept whether or not accounting is switched on. A company
-- that buys the module in June finds its January sales waiting to be posted.
CREATE TABLE accounting_facts (
  tenant_id      UUID                   NOT NULL,
  dossier_id     UUID                   NOT NULL,
  -- The id of the outbox event: a repeated delivery finds its row.
  id             UUID                   NOT NULL,
  source         posting_source         NOT NULL,
  source_id      UUID                   NOT NULL,
  event_type     VARCHAR(160)           NOT NULL,
  fact_date      DATE                   NOT NULL,
  reference      VARCHAR(120),
  label          VARCHAR(240)           NOT NULL,
  payload        JSONB                  NOT NULL,
  status         accounting_fact_status NOT NULL DEFAULT 'PENDING',
  problem_code   VARCHAR(80),
  problem_params JSONB,
  reason         TEXT,
  entry_id       UUID,
  settled_at     TIMESTAMPTZ(3),
  created_at     TIMESTAMPTZ(3)         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMPTZ(3)         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT accounting_facts_pkey PRIMARY KEY (tenant_id, id),
  CONSTRAINT ck_accounting_facts_entry CHECK ((status = 'POSTED') = (entry_id IS NOT NULL)),
  CONSTRAINT ck_accounting_facts_problem CHECK (status <> 'FAILED' OR problem_code IS NOT NULL),
  CONSTRAINT accounting_facts_tenant_id_dossier_id_fkey FOREIGN KEY (tenant_id, dossier_id)
    REFERENCES dossiers (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT accounting_facts_tenant_id_dossier_id_entry_id_fkey FOREIGN KEY (tenant_id, dossier_id, entry_id)
    REFERENCES journal_entries (tenant_id, dossier_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX accounting_facts_tenant_id_dossier_id_status_fact_date_idx
  ON accounting_facts (tenant_id, dossier_id, status, fact_date);
CREATE INDEX accounting_facts_tenant_id_dossier_id_source_source_id_idx
  ON accounting_facts (tenant_id, dossier_id, source, source_id);
CREATE INDEX accounting_facts_tenant_id_dossier_id_entry_id_idx
  ON accounting_facts (tenant_id, dossier_id, entry_id);
CREATE TRIGGER trg_freeze BEFORE UPDATE OR DELETE ON accounting_facts
  FOR EACH ROW EXECUTE FUNCTION zaki_freeze_final('POSTED,SKIPPED');
CREATE TRIGGER trg_no_truncate BEFORE TRUNCATE ON accounting_facts
  FOR EACH STATEMENT EXECUTE FUNCTION zaki_no_truncate();

-- 5. Tenant isolation and rights ---------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['journal_counters', 'accounting_facts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO zaki_app, zaki_platform, zaki_readonly
      USING (tenant_id = (SELECT zaki_current_tenant())) WITH CHECK (tenant_id = (SELECT zaki_current_tenant()))', t);
    EXECUTE format('CREATE POLICY owner_migrations ON %I TO CURRENT_USER USING (true) WITH CHECK (true)', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC, zaki_app, zaki_platform, zaki_readonly', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO zaki_app', t);
    EXECUTE format('GRANT SELECT ON %I TO zaki_readonly', t);
  END LOOP;
END $$;
-- A draft entry may be thrown away. trg_freeze still refuses it once posted.
GRANT DELETE ON journal_entries TO zaki_app;
