import { connectDatabase, disconnectDatabase } from '../config/db';
import { getEnv } from '../config/env';
import { logger } from '../config/logger';
import { runIdempotentSeed } from './seedData';

async function main() {
  const env = getEnv();
  await connectDatabase(env.MONGODB_URI);
  try {
    const summary = await runIdempotentSeed();
    logger.info(summary, 'Seed completed successfully');
    console.log('Seed completed:', JSON.stringify(summary, null, 2));
  } finally {
    await disconnectDatabase();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
