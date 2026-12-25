import { PERMISSIONS, type PermissionDefinition } from '@zaki/contracts';
import type pg from 'pg';

/**
 * Copies the permission list of this release into the database, after the migrations. Roles
 * and approvals point to these rows. A key that a release drops keeps its row, because old
 * approvals still refer to it.
 */
export async function syncReferenceData(client: Pick<pg.ClientBase, 'query'>): Promise<void> {
  const rows = Object.entries(PERMISSIONS).map(([key, p]: [string, PermissionDefinition]) => ({
    key,
    module_key: p.module,
    name_fr: p.fr,
    name_ar: p.ar,
    is_sensitive: p.sensitive ?? false,
  }));
  await client.query(
    `INSERT INTO permissions (key, module_key, name_fr, name_ar, is_sensitive)
     SELECT key, module_key, name_fr, name_ar, is_sensitive
       FROM jsonb_to_recordset($1::jsonb)
         AS r (key text, module_key text, name_fr text, name_ar text, is_sensitive boolean)
     ON CONFLICT (key) DO UPDATE
        SET module_key = excluded.module_key, name_fr = excluded.name_fr,
            name_ar = excluded.name_ar, is_sensitive = excluded.is_sensitive, updated_at = now()
      WHERE (permissions.module_key, permissions.name_fr, permissions.name_ar, permissions.is_sensitive)
         IS DISTINCT FROM (excluded.module_key, excluded.name_fr, excluded.name_ar, excluded.is_sensitive)`,
    [JSON.stringify(rows)],
  );
}
