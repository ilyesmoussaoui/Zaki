import { createApp } from './app.js';
import { createRuntime } from './runtime.js';

/**
 * Creates the first Super-Admin owner of a cloud installation, or lets a locked-out one
 * back in:  docker compose run --rm api node dist/create-owner.js <email> "<full name>"
 */
const [email, fullName] = process.argv.slice(2);
if (!email || !fullName) {
  process.stderr.write('Usage: node dist/create-owner.js <email> "<full name>"\n');
  process.exit(2);
}
const runtime = createRuntime();
if (runtime.config.role !== 'cloud')
  throw new Error('Only a cloud installation has these accounts');
const owner = await createApp(runtime).auth.restorePlatformOwner({ email, fullName }, new Date());
process.stdout.write(
  `Account: ${owner.email}\nTemporary password (valid 3 days, shown once): ${owner.temporaryPassword}\n`,
);
await Promise.all([runtime.db.close(), runtime.cache.close()]);
