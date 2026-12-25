-- A payslip line may only recover an advance of its own company.
CREATE UNIQUE INDEX salary_advances_tenant_id_dossier_id_id_key ON salary_advances (tenant_id, dossier_id, id);
ALTER TABLE payslip_lines
  DROP CONSTRAINT payslip_lines_tenant_id_salary_advance_id_fkey,
  ADD CONSTRAINT payslip_lines_tenant_id_dossier_id_salary_advance_id_fkey
    FOREIGN KEY (tenant_id, dossier_id, salary_advance_id)
    REFERENCES salary_advances (tenant_id, dossier_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT;
DROP INDEX payslip_lines_tenant_id_salary_advance_id_idx;
CREATE INDEX payslip_lines_tenant_id_dossier_id_salary_advance_id_idx
  ON payslip_lines (tenant_id, dossier_id, salary_advance_id);
