const { spawnSync } = require('child_process');
const path = require('path');

/**
 * Recreates the dedicated test SQLite database from prisma/schema.prisma
 * before Jest starts running test files.
 */
module.exports = async () => {
  const rootDir = path.resolve(__dirname, '..');
  const prismaCli = path.join(rootDir, 'node_modules', 'prisma', 'build', 'index.js');

  const env = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: 'file:./test.db',
    JWT_ACCESS_SECRET: 'test-access-secret',
    JWT_ACCESS_TTL: '15m',
    JWT_REFRESH_SECRET: 'test-refresh-secret',
    JWT_REFRESH_TTL: '7d',
    BCRYPT_ROUNDS: '4',
  };

  const result = spawnSync(
    process.execPath,
    [prismaCli, 'db', 'push', '--force-reset', '--skip-generate'],
    {
      cwd: rootDir,
      env,
      stdio: 'inherit',
    }
  );

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    throw new Error(`prisma db push failed with exit code ${result.status}`);
  }
};
