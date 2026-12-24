import * as dotenv from 'dotenv';
import * as os from 'os';
import * as path from 'path';

// Loaded via jest-e2e.json's "setupFiles" before any test module (and
// therefore before Nest's ConfigModule) runs. dotenv.config() never
// overwrites a variable already present in process.env, so pointing this at
// .env.test guarantees e2e runs hit the dedicated test database even though
// apps/api/.env also exists for local `npm run start:dev` use.
dotenv.config({ path: path.resolve(__dirname, '../.env.test') });

process.env.NODE_ENV = 'test';
// Expected 4xx responses are part of the suite; keep the output readable.
process.env.LOG_LEVEL ??= 'silent';

// Uploaded test media goes to a throwaway directory, never the repo.
process.env.UPLOAD_DIR ??= path.join(os.tmpdir(), 'snapdine-test-uploads');
process.env.STORAGE_DRIVER ??= 'local';
