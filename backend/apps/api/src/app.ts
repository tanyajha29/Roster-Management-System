import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import { getEnv } from './config/env';
import { logger } from './config/logger';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { requestIdMiddleware } from './middleware/requestId';
import { assignmentRouter } from './routes/assignmentRoutes';
import { auditRouter } from './routes/auditRoutes';
import { authRouter } from './routes/authRoutes';
import { availabilityRouter } from './routes/availabilityRoutes';
import { brandProcessRouter } from './routes/brandProcessRoutes';
import { brandRouter } from './routes/brandRoutes';
import { conflictRouter } from './routes/conflictRoutes';
import { employeeRouter } from './routes/employeeRoutes';
import { healthRouter } from './routes/healthRoutes';
import { holidayRouter } from './routes/holidayRoutes';
import { importRouter } from './routes/importRoutes';
import { leaveRouter } from './routes/leaveRoutes';
import { organizationRouter } from './routes/organizationRoutes';
import { podRouter } from './routes/podRoutes';
import { processRouter } from './routes/processRoutes';
import { reportRouter } from './routes/reportRoutes';
import { rosterRouter } from './routes/rosterRoutes';
import { settingsRouter } from './routes/settingsRoutes';
import { workingRuleRouter } from './routes/workingRuleRoutes';

export function createApp() {
  const env = getEnv();
  const app = express();

  app.set('trust proxy', 1);
  app.use(requestIdMiddleware);
  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(',').map((s) => s.trim()),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '2mb' }));

  if (env.NODE_ENV !== 'test') {
    app.use(
      pinoHttp({
        logger,
        genReqId: (req) => (req as express.Request).requestId,
      }),
    );
  }

  const v1 = express.Router();
  v1.use('/health', healthRouter);
  v1.use('/auth', authRouter);
  v1.use('/organizations', organizationRouter);
  v1.use('/settings', settingsRouter);
  v1.use('/employees', employeeRouter);
  v1.use('/pods', podRouter);
  v1.use('/brands', brandRouter);
  v1.use('/processes', processRouter);
  v1.use('/brand-processes', brandProcessRouter);
  v1.use('/assignments', assignmentRouter);
  v1.use('/working-rules', workingRuleRouter);
  v1.use('/availability', availabilityRouter);
  v1.use('/leaves', leaveRouter);
  v1.use('/holidays', holidayRouter);
  v1.use('/imports', importRouter);
  v1.use('/rosters', rosterRouter);
  v1.use('/conflicts', conflictRouter);
  v1.use('/reports', reportRouter);
  v1.use('/audit', auditRouter);

  app.use('/api/v1', v1);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
