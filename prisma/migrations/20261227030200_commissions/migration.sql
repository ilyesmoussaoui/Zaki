-- Commissions on collected cash. Nothing is stored while a month is open: rows are written
-- when it is validated.
ALTER TYPE commission_basis ADD VALUE 'COLLECTED_HT';
CREATE TYPE commission_tier_mode AS ENUM ('PROGRESSIVE', 'WHOLE');

ALTER TABLE sales_reps ADD COLUMN phone VARCHAR(40);
ALTER TABLE commission_plans ADD COLUMN tier_mode commission_tier_mode NOT NULL DEFAULT 'PROGRESSIVE';

-- `collected_on` decides the month a row belongs to. A payment that is undone belongs to the
-- month of the payment, and `occurred_on` says when it was undone.
ALTER TABLE commission_accruals
  ADD COLUMN occurred_on DATE NOT NULL,
  ADD COLUMN collected_amount DECIMAL(18, 4) NOT NULL,
  ADD COLUMN family_id UUID,
  ADD CONSTRAINT "commission_accruals_tenant_id_family_id_fkey"
    FOREIGN KEY (tenant_id, family_id) REFERENCES product_families (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT;
-- An avoir used on another invoice moves money between two documents, one invoice can hold
-- several product families, and a rep can be on two plans.
DROP INDEX "commission_accruals_tenant_id_dossier_id_allocation_id_key";
CREATE INDEX "commission_accruals_tenant_id_dossier_id_allocation_id_idx"
  ON commission_accruals (tenant_id, dossier_id, allocation_id);
CREATE INDEX "commission_accruals_tenant_id_family_id_idx" ON commission_accruals (tenant_id, family_id);
CREATE UNIQUE INDEX uq_commission_accruals_once
  ON commission_accruals (tenant_id, dossier_id, allocation_id, plan_id, sales_document_id, family_id)
  NULLS NOT DISTINCT;

ALTER TABLE commission_statements
  ADD COLUMN collected_amount DECIMAL(18, 4) NOT NULL,
  ADD COLUMN carried_in DECIMAL(18, 4) NOT NULL DEFAULT 0,
  ADD COLUMN correction_amount DECIMAL(18, 4) NOT NULL DEFAULT 0,
  ADD COLUMN correction_reason TEXT,
  ADD COLUMN target DECIMAL(18, 4),
  ADD COLUMN validated_by_id UUID,
  ADD COLUMN payroll_run_id UUID,
  ADD CONSTRAINT "commission_statements_tenant_id_validated_by_id_fkey"
    FOREIGN KEY (tenant_id, validated_by_id) REFERENCES users (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "commission_statements_tenant_id_dossier_id_payroll_run_id_fkey"
    FOREIGN KEY (tenant_id, dossier_id, payroll_run_id) REFERENCES payroll_runs (tenant_id, dossier_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT ck_commission_statements_carried CHECK (carried_in <= 0),
  ADD CONSTRAINT ck_commission_statements_correction CHECK (correction_amount = 0 OR correction_reason IS NOT NULL),
  ADD CONSTRAINT ck_commission_statements_paid_once CHECK (payment_id IS NULL OR payroll_run_id IS NULL);
CREATE INDEX "commission_statements_tenant_id_validated_by_id_idx" ON commission_statements (tenant_id, validated_by_id);
CREATE INDEX "commission_statements_tenant_id_dossier_id_payroll_run_id_idx"
  ON commission_statements (tenant_id, dossier_id, payroll_run_id);

CREATE TRIGGER trg_freeze BEFORE UPDATE OR DELETE ON commission_statements FOR EACH ROW
  EXECUTE FUNCTION zaki_freeze_final('VALIDATED,PAID', 'status', 'payment_id', 'payroll_run_id');
