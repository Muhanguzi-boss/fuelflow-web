import { execSync } from 'node:child_process';
import path from 'node:path';
import dotenv from 'dotenv';

/** Applies migrations to the TEST database only. Refuses to run against anything not named *_test. */
export default function setup() {
  dotenv.config({ path: path.resolve(__dirname, '../.env.test'), override: true });
  const url = process.env.DATABASE_URL ?? '';
  const dbName = new URL(url).pathname.replace('/', '');
  if (!dbName.endsWith('_test')) {
    throw new Error(`Refusing to run tests: DATABASE_URL points at "${dbName}", which is not a *_test database.`);
  }
  execSync('npx prisma migrate deploy', {
    cwd: path.resolve(__dirname, '..'),
    stdio: 'pipe',
    env: { ...process.env, DATABASE_URL: url },
  });
}
