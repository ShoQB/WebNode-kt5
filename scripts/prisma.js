/**
 * Cross-platform Prisma CLI wrapper.
 * Loads .env (if present) and applies the same default DATABASE_URL as the
 * application, so Prisma commands work even when no .env file exists.
 *
 * Usage: node scripts/prisma.js <prisma args>
 * Examples: node scripts/prisma.js generate
 *           node scripts/prisma.js migrate deploy
 */
const { spawnSync } = require('child_process');
const path = require('path');
require('../src/config');

const rootDir = path.resolve(__dirname, '..');
const prismaCli = path.join(rootDir, 'node_modules', 'prisma', 'build', 'index.js');

const result = spawnSync(process.execPath, [prismaCli, ...process.argv.slice(2)], {
  cwd: rootDir,
  env: process.env,
  stdio: 'inherit',
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}

process.exit(result.status === null ? 1 : result.status);
