/**
 * Changes a user's role from the command line.
 * Usage: npm run set-role -- user@example.com ADMIN
 * Roles: USER | MODERATOR | ADMIN
 */
const config = require('../src/config');
const prisma = require('../src/lib/prisma');
const { roles } = require('../src/validation/user');

async function main() {
  const [emailArg, roleArg] = process.argv.slice(2);
  const email = (emailArg || '').trim().toLowerCase();
  const role = (roleArg || '').trim().toUpperCase();

  if (!email || !roles.includes(role)) {
    console.error('Usage: npm run set-role -- <email> <USER|MODERATOR|ADMIN>');
    process.exitCode = 1;
    return;
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    console.error(`User with email "${email}" was not found. Register the user first.`);
    process.exitCode = 1;
    return;
  }

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { role },
    select: { id: true, email: true, role: true },
  });

  console.log(`Role updated: ${updated.email} (id=${updated.id}) -> ${updated.role} (${config.nodeEnv})`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
