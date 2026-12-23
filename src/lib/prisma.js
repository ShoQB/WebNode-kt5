// Requiring config first loads .env and sets the default DATABASE_URL.
require('../config');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

module.exports = prisma;
