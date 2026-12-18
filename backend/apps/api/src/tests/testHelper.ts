import bcrypt from 'bcryptjs';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import path from 'path';
import request from 'supertest';
import { createApp } from '../app';
import { syncAllModelIndexes } from '../config/db';
import { resetEnvCache } from '../config/env';
import { UserModel } from '../models';
import { getOrCreateSettings } from '../services/settingsService';

export interface TestContext {
  replSet: MongoMemoryReplSet;
  app: ReturnType<typeof createApp>;
  managerToken: string;
}

export async function setupTestDb(): Promise<TestContext> {
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'test-jwt-secret-must-be-long-enough-32chars';
  process.env.TEMP_UPLOAD_DIR = './tmp/test-uploads';
  process.env.MONGOMS_DOWNLOAD_DIR = path.resolve(__dirname, '../../.cache/mongodb-binaries');
  process.env.MONGOMS_VERSION = '7.0.14';
  resetEnvCache();

  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  const uri = replSet.getUri();
  process.env.MONGODB_URI = uri;
  await mongoose.connect(uri);

  // Ensure all unique & partial indexes exist before transaction tests
  await syncAllModelIndexes();

  const app = createApp();
  const managerToken = await createManagerAndLogin(app);
  return { replSet, app, managerToken };
}

export async function clearTestDb(): Promise<void> {
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
  await getOrCreateSettings();
}

export async function createManagerAndLogin(app: ReturnType<typeof createApp>): Promise<string> {
  await getOrCreateSettings();
  const email = 'test.manager@datastraw.local';
  const password = 'TestPassword123!';
  const hash = await bcrypt.hash(password, 8);
  await UserModel.findOneAndUpdate(
    { email },
    { $set: { name: 'Test Manager', passwordHash: hash, role: 'manager', isActive: true, tokenVersion: 0 } },
    { upsert: true, new: true },
  );
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  return res.body.data.token as string;
}

export async function teardownTestDb(replSet: MongoMemoryReplSet): Promise<void> {
  await mongoose.disconnect();
  await replSet.stop();
}
