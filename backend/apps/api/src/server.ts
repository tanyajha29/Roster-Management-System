import { createApp } from './app';
import { connectDatabase, disconnectDatabase, syncAllModelIndexes } from './config/db';
import { getEnv } from './config/env';
import { logger } from './config/logger';
import { getOrCreateSettings } from './services/settingsService';

async function main() {
  const env = getEnv();
  await connectDatabase(env.MONGODB_URI);
  await syncAllModelIndexes();
  await getOrCreateSettings();

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'DataStraw API server listening');
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Graceful shutdown initiated');
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.fatal({ err }, 'Failed to start DataStraw API server');
  process.exit(1);
});
