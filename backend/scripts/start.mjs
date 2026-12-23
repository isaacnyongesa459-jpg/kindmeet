// Production startup for Render Free (no Pre-Deploy Command available).
// 1. Validate environment (clear missing-names error, exits before anything else).
// 2. Run `prisma migrate deploy` — idempotent: already-applied migrations are
//    skipped, so running it on every boot is safe and does not re-apply them.
// 3. Only then start the HTTP server. If migrations fail, exit non-zero and
//    never accept requests against an unmigrated database.
// Set SKIP_MIGRATIONS=1 for local development only.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Importing env.js runs validation; on failure it prints the missing variable
// names (never values) and exits with code 1.
await import('../src/config/env.js');

if (process.env.SKIP_MIGRATIONS === '1') {
  console.log('SKIP_MIGRATIONS=1 — skipping database migrations (local development only).');
} else {
  console.log('Running database migrations (prisma migrate deploy)…');
  try {
    await new Promise((resolve, reject) => {
      const child = spawn('npx', ['prisma', 'migrate', 'deploy'], {
        cwd: backendRoot,
        stdio: 'inherit',
        env: process.env,
        timeout: 5 * 60 * 1000,
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) resolve();
        else { const e = new Error(`prisma migrate deploy exited with code ${code}`); e.code = code; reject(e); }
      });
    });
    console.log('Database migrations are up to date.');
  } catch (error) {
    console.error(
      'KindMeet API cannot start: database migrations failed. ' +
        'Check DATABASE_URL points to your Render PostgreSQL Internal Database URL ' +
        'and that the database is available, then redeploy. ' +
        `(${error.code ? `exit ${error.code}` : error.message})`,
    );
    process.exit(1);
  }
}

await import('../src/app.js');
