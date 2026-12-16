import mongoose from 'mongoose';
import { env } from './env.js';
import { logger } from '../utils/logger.js';

mongoose.set('strictQuery', true);

/**
 * Connect to MongoDB. Fails soft: if MONGODB_URI is not configured the caller
 * (server startup / readiness check) can still boot and report "disconnected",
 * so health checks and read-only tooling work without a database.
 */
export async function connectDB(): Promise<boolean> {
  if (!env.MONGODB_URI) {
    logger.warn('MONGODB_URI not configured — running without persistence');
    return false;
  }
  try {
    await mongoose.connect(env.MONGODB_URI, {
      serverSelectionTimeoutMS: 5000,
      // Keep the pool small; this service is API-first, not a DB farm.
      maxPoolSize: 10,
    });
    logger.info({ db: redactUri(env.MONGODB_URI) }, 'MongoDB connected');
    return true;
  } catch (err) {
    logger.error({ err }, 'MongoDB connection failed');
    throw err;
  }
}

/** Never log credentials embedded in the connection URI. */
function redactUri(uri: string): string {
  try {
    const u = new URL(uri);
    if (u.password) u.password = '***';
    return u.toString();
  } catch {
    return 'mongo://***';
  }
}

export function isDbConnected(): boolean {
  return mongoose.connection.readyState === 1;
}
