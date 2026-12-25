-- Owner alerts: each fact is told once, channels are confirmed before use, and messages are
-- sent by the worker without losing or repeating any.

ALTER TABLE "alert_channels"
  ADD COLUMN "link_code_hash" CHAR(64),
  ADD COLUMN "link_expires_at" TIMESTAMPTZ(3),
  ADD COLUMN "link_attempts" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "alert_events" ADD COLUMN "dedupe_key" VARCHAR(200);
CREATE UNIQUE INDEX "alert_events_tenant_id_rule_id_dedupe_key_key" ON "alert_events" ("tenant_id", "rule_id", "dedupe_key");

CREATE UNIQUE INDEX "alert_rules_tenant_id_scope_dossier_id_code_key" ON "alert_rules" ("tenant_id", "scope_dossier_id", "code");

ALTER TABLE "alert_deliveries" ADD COLUMN "due_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now();
CREATE INDEX "alert_deliveries_status_due_at_idx" ON "alert_deliveries" ("status", "due_at");

-- The worker looks for work across customers, and gets their ids only. A customer with their
-- own server is served there: the copy in the cloud must not send a second time.
CREATE FUNCTION zaki_tenants_with_due_alerts(p_now timestamptz, p_limit int) RETURNS TABLE (tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT d.tenant_id FROM public.alert_deliveries d
    WHERE d.status = 'PENDING' AND d.due_at <= p_now
      AND NOT EXISTS (SELECT 1 FROM public.replication_tenants r WHERE r.tenant_id = d.tenant_id AND r.mode = 'REPLICA')
    GROUP BY d.tenant_id ORDER BY min(d.due_at) LIMIT p_limit $$;

CREATE FUNCTION zaki_companies_to_watch() RETURNS TABLE (tenant_id uuid, dossier_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT c.tenant_id, c.id FROM public.dossiers c JOIN public.tenants t ON t.id = c.tenant_id
    WHERE c.archived_at IS NULL AND t.status IN ('TRIAL', 'ACTIVE', 'PAST_DUE')
      AND NOT EXISTS (SELECT 1 FROM public.replication_tenants r WHERE r.tenant_id = c.tenant_id AND r.mode = 'REPLICA')
    ORDER BY c.tenant_id, c.id $$;

REVOKE EXECUTE ON FUNCTION zaki_tenants_with_due_alerts(timestamptz, int), zaki_companies_to_watch() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION zaki_tenants_with_due_alerts(timestamptz, int), zaki_companies_to_watch() TO zaki_app;
