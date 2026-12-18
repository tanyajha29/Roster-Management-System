import mongoose from 'mongoose';
import { logger } from './logger';

export async function connectDatabase(uri: string): Promise<typeof mongoose> {
  mongoose.set('strictQuery', true);
  const conn = await mongoose.connect(uri, {
    maxPoolSize: 20,
    serverSelectionTimeoutMS: 10000,
  });
  logger.info({ host: conn.connection.host, name: conn.connection.name }, 'Connected to MongoDB');
  return conn;
}

export async function syncAllModelIndexes(): Promise<void> {
  const {
    PodModel,
    EmployeeModel,
    BrandModel,
    ProcessModel,
    BrandProcessModel,
    AssignmentModel,
    WorkingRuleModel,
    AvailabilityModel,
    LeaveModel,
    HolidayModel,
    RosterModel,
    RosterEntryModel,
    ConflictModel,
    AuditEventModel,
    SettingsModel,
    UserModel,
    OrganizationModel,
    InvitationModel,
    ImportJobModel,
    ImportBatchModel,
  } = await import('../models');

  await Promise.all([
    PodModel.syncIndexes(),
    EmployeeModel.syncIndexes(),
    BrandModel.syncIndexes(),
    ProcessModel.syncIndexes(),
    BrandProcessModel.syncIndexes(),
    AssignmentModel.syncIndexes(),
    WorkingRuleModel.syncIndexes(),
    AvailabilityModel.syncIndexes(),
    LeaveModel.syncIndexes(),
    HolidayModel.syncIndexes(),
    RosterModel.syncIndexes(),
    RosterEntryModel.syncIndexes(),
    ConflictModel.syncIndexes(),
    AuditEventModel.syncIndexes(),
    SettingsModel.syncIndexes(),
    UserModel.syncIndexes(),
    OrganizationModel.syncIndexes(),
    InvitationModel.syncIndexes(),
    ImportJobModel.syncIndexes(),
    ImportBatchModel.syncIndexes(),
  ]);
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    logger.info('Disconnected from MongoDB');
  }
}

export async function withTransaction<T>(
  fn: (session: mongoose.ClientSession) => Promise<T>,
): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}
