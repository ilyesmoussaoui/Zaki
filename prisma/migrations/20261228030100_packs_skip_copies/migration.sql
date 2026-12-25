-- A customer with their own server makes their export packs there. The copy in the cloud holds the
-- same waiting row, and would try every five seconds to build what it may not write.
CREATE OR REPLACE FUNCTION zaki_tenants_with_queued_packs() RETURNS TABLE (tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT e.tenant_id FROM public.audit_exports e
   WHERE (e.status = 'QUEUED' OR (e.status = 'RUNNING' AND e.updated_at < now() - interval '30 minutes'))
     AND NOT EXISTS (SELECT 1 FROM public.replication_tenants r WHERE r.tenant_id = e.tenant_id AND r.mode = 'REPLICA')
$$;
