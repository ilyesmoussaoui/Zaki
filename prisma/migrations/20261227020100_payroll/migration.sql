-- Payroll and HR (payroll_hr).

-- 1. What the CNAS and CACOBATPH annual declarations ask about a worker ------------------
ALTER TABLE employees
  ADD COLUMN sex CHAR(1),
  ADD COLUMN birth_date_presumed BOOLEAN NOT NULL DEFAULT false,
  -- Code of the CACOBATPH nationality list. 004 is Algeria.
  ADD COLUMN nationality_code CHAR(3) NOT NULL DEFAULT '004',
  ADD COLUMN birth_certificate_no VARCHAR(10),
  ADD COLUMN father_first_name VARCHAR(80),
  ADD COLUMN mother_last_name VARCHAR(80),
  ADD COLUMN mother_first_name VARCHAR(80),
  ADD COLUMN city VARCHAR(80),
  ADD COLUMN postal_code VARCHAR(5),
  ADD COLUMN email VARCHAR(254),
  ADD COLUMN ccp_account VARCHAR(20),
  ADD CONSTRAINT ck_employees_sex CHECK (sex IN ('M', 'F')),
  ADD CONSTRAINT ck_employees_dates CHECK (left_on IS NULL OR left_on >= hired_on),
  ADD CONSTRAINT ck_employees_children CHECK (dependent_children BETWEEN 0 AND 30);
-- Two workers with one badge would share their hours. The expression hides it from Prisma.
CREATE UNIQUE INDEX uq_employees_badge ON employees (tenant_id, dossier_id, (upper(biometric_id)))
  WHERE biometric_id IS NOT NULL AND left_on IS NULL;

-- 2. Rubriques ---------------------------------------------------------------------------
CREATE TYPE "pay_item_irg_rule" AS ENUM ('NONE', 'MONTHLY', 'OCCASIONAL', 'BACK_PAY');
ALTER TABLE pay_items
  ADD COLUMN applies_to_all BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN irg_rule "pay_item_irg_rule" NOT NULL DEFAULT 'NONE';
UPDATE pay_items SET irg_rule = 'MONTHLY' WHERE is_taxable;
ALTER TABLE pay_items
  ADD CONSTRAINT ck_pay_items_taxable CHECK (is_taxable = (irg_rule <> 'NONE')),
  ADD CONSTRAINT ck_pay_items_bases CHECK (kind = 'EARNING' OR (NOT is_taxable AND NOT is_contributory));
-- Quantity of the month: units of a bonus, or months covered by arrears.
ALTER TABLE employee_pay_items
  ADD COLUMN units NUMERIC(18, 4),
  ADD CONSTRAINT ck_employee_pay_items_dates CHECK (valid_to IS NULL OR valid_to >= valid_from);

-- 3. Advances ----------------------------------------------------------------------------
ALTER TABLE salary_advances
  ADD COLUMN cancelled_at TIMESTAMPTZ(3),
  ADD CONSTRAINT ck_salary_advances_terms CHECK (amount > 0 AND instalments BETWEEN 1 AND 60);
ALTER TABLE payslip_lines
  ADD COLUMN label_ar VARCHAR(200),
  -- What has been recovered from an advance is the sum of these lines on validated runs.
  ADD COLUMN salary_advance_id UUID,
  ADD CONSTRAINT payslip_lines_tenant_id_salary_advance_id_fkey FOREIGN KEY (tenant_id, salary_advance_id)
    REFERENCES salary_advances (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE INDEX payslip_lines_tenant_id_salary_advance_id_idx ON payslip_lines (tenant_id, salary_advance_id);

-- 4. Payslips keep what they were computed from ------------------------------------------
ALTER TABLE payslips
  -- Name, code, social security number, job title and account on that day.
  ADD COLUMN identity JSONB NOT NULL DEFAULT '{}',
  -- Variables, contributions and steps of the tax, to explain the slip years later.
  ADD COLUMN computation JSONB NOT NULL DEFAULT '{}';
-- One ordinary run per month. Later changes go through runs that correct it.
CREATE UNIQUE INDEX uq_payroll_runs_ordinary ON payroll_runs
  (tenant_id, dossier_id, period_year, period_month, (corrects_id IS NULL))
  WHERE corrects_id IS NULL AND status <> 'DISCARDED';

-- 5. Attendance --------------------------------------------------------------------------
ALTER TABLE attendance_records
  -- `MISSING_PUNCH`: one punch only. The day is paid in full until somebody corrects it.
  ADD COLUMN anomaly VARCHAR(20),
  ADD CONSTRAINT ck_attendance_records_hours CHECK (
    worked_hours BETWEEN 0 AND 24 AND overtime50 >= 0 AND overtime75 >= 0 AND overtime100 >= 0
    AND absence_hours BETWEEN 0 AND 24),
  ADD CONSTRAINT ck_attendance_records_anomaly CHECK (anomaly IN ('MISSING_PUNCH'));

CREATE TABLE payroll_settings (
  tenant_id              UUID           NOT NULL,
  dossier_id             UUID           NOT NULL,
  -- ISO weekdays: 5 is Friday, 6 is Saturday.
  rest_days              INTEGER[]      NOT NULL DEFAULT '{5,6}',
  break_minutes          INTEGER        NOT NULL DEFAULT 60,
  late_tolerance_minutes INTEGER        NOT NULL DEFAULT 10,
  -- Which overtime premium applies: 50, 75 or 100 percent. The law sets 50 as the minimum.
  overtime_weekday       INTEGER        NOT NULL DEFAULT 50,
  overtime_night         INTEGER        NOT NULL DEFAULT 75,
  overtime_rest_day      INTEGER        NOT NULL DEFAULT 100,
  holidays               DATE[]         NOT NULL DEFAULT '{}',
  cnas_payment_centre    VARCHAR(5),
  -- Columns of the last attendance file, offered again for the next one.
  attendance_layout      JSONB,
  version                INTEGER        NOT NULL DEFAULT 1,
  created_at             TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at             TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT payroll_settings_pkey PRIMARY KEY (tenant_id, dossier_id),
  CONSTRAINT payroll_settings_tenant_id_dossier_id_fkey FOREIGN KEY (tenant_id, dossier_id)
    REFERENCES dossiers (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_payroll_settings_values CHECK (
    rest_days <@ '{1,2,3,4,5,6,7}' AND break_minutes BETWEEN 0 AND 240
    AND late_tolerance_minutes BETWEEN 0 AND 120
    AND overtime_weekday IN (50, 75, 100) AND overtime_night IN (50, 75, 100)
    AND overtime_rest_day IN (50, 75, 100))
);
ALTER TABLE payroll_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payroll_settings TO zaki_app, zaki_platform, zaki_readonly
  USING (tenant_id = (SELECT zaki_current_tenant())) WITH CHECK (tenant_id = (SELECT zaki_current_tenant()));
CREATE POLICY owner_migrations ON payroll_settings TO CURRENT_USER USING (true) WITH CHECK (true);
REVOKE ALL ON payroll_settings FROM PUBLIC, zaki_app, zaki_platform, zaki_readonly;
GRANT SELECT, INSERT, UPDATE ON payroll_settings TO zaki_app;
GRANT SELECT ON payroll_settings TO zaki_platform, zaki_readonly;

-- 6. Legal parameters of the payroll, on drafts only -------------------------------------
INSERT INTO legal_parameters (id, ruleset_id, key, value_numeric, value_text, legal_reference, confidence)
SELECT uuidv7(), r.id, v.key, v.num, v.txt, v.ref, v.confidence::legal_confidence
  FROM legal_rulesets r CROSS JOIN (VALUES
    ('irg_occasional_rate', 10, NULL, 'LF 2022, art. 31 ; art. 104-II-3-b CIDTA', 'A'),
    -- Whether the 0.375 % of the CACOBATPH also reduces taxable pay is for an accountant.
    ('irg_deductible_schemes', NULL, 'CNAS', 'Art. 73 CIDTA', 'C'),
    ('annual_leave_days_per_month', 2.5, NULL, 'Loi 90-11, art. 41', 'B'),
    -- Contributions of a month, and the annual declaration, after the end of the period.
    ('social_due_days', 30, NULL, 'Loi 83-14, art. 14 et 21', 'B')
  ) AS v (key, num, txt, ref, confidence)
 WHERE r.status = 'DRAFT'
ON CONFLICT DO NOTHING;
