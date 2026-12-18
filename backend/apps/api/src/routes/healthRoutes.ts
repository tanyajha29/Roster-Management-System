import { Router } from 'express';
import mongoose from 'mongoose';
import { sendSuccess } from '../utils/response';

export const healthRouter = Router();

healthRouter.get('/', (_req, res) => {
  const dbReady = mongoose.connection.readyState === 1;
  res.status(dbReady ? 200 : 503);
  sendSuccess(res, {
    status: dbReady ? 'ok' : 'degraded',
    database: dbReady ? 'connected' : 'disconnected',
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});
