// Applies all migrations to the e2e database named in .env.test (creating
// it if needed). Run once before `npm run test:e2e`, and again after adding
// a migration.
const { execSync } = require('child_process');
const path = require('path');

require('dotenv').config({
  path: path.resolve(__dirname, '../.env.test'),
  override: true,
});

execSync('npx prisma migrate deploy', { stdio: 'inherit', env: process.env });
