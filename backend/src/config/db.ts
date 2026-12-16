import mongoose from 'mongoose';
import { env, isPlaceholder } from './env.js';
import { logger } from '../utils/logger.js';

mongoose.set('strictQuery', true);

let connectInFlight: Promise<boolean> | null = null;
let lastConnectFailureAt = 0;
let missingUriWarned = false;
const SERVERLESS_RETRY_COOLDOWN_MS = 10_000;

/**
 * Connect to MongoDB. Fails soft if MONGODB_URI is not configured so health
 * checks and read-only tooling still work without a database. Reuses any
 * active or in-flight Mongoose connection safely across serverless warm starts.
 */
export async function connectDB(): Promise<boolean> {
  if (mongoose.connection.readyState === 1) {
    return true;
  }

  if (!env.MONGODB_URI || isPlaceholder(env.MONGODB_URI)) {
    if (!missingUriWarned) {
      missingUriWarned = true;
      logger.warn('MONGODB_URI not configured — running without persistence');
    }
    return false;
  }

  if (connectInFlight) {
    return connectInFlight;
  }

  connectInFlight = (async () => {
    try {
      await mongoose.connect(env.MONGODB_URI, {
        serverSelectionTimeoutMS: 5000,
        // Keep the pool small; this service is API-first, not a DB farm.
        maxPoolSize: 10,
      });
      lastConnectFailureAt = 0;
      logger.info({ db: redactUri(env.MONGODB_URI) }, 'MongoDB connected');
      return true;
    } catch (err) {
      lastConnectFailureAt = Date.now();
      logger.error({ err }, 'MongoDB connection failed');
      throw err;
    } finally {
      connectInFlight = null;
    }
  })();

  return connectInFlight;
}

/**
 * Non-throwing, cached MongoDB readiness check for serverless request handlers.
 * Never kills the worker process; applies a short backoff after transient failures
 * so health endpoints and clients receive fast, clean responses instead of timeouts.
 */
export async function ensureDbConnected(onConnected?: () => Promise<unknown>): Promise<boolean> {
  if (mongoose.connection.readyState === 1) {
    return true;
  }

  if (!env.MONGODB_URI || isPlaceholder(env.MONGODB_URI)) {
    if (!missingUriWarned) {
      missingUriWarned = true;
      logger.warn('MONGODB_URI not configured — running without persistence');
    }
    return false;
  }

  if (
    !connectInFlight &&
    lastConnectFailureAt > 0 &&
    Date.now() - lastConnectFailureAt < SERVERLESS_RETRY_COOLDOWN_MS
  ) {
    return false;
  }

  try {
    const ok = await connectDB();
    if (ok && onConnected) {
      try {
        await onConnected();
      } catch (migrationErr) {
        logger.error({ err: migrationErr }, 'Post-connect initialization failed');
      }
    }
    return ok;
  } catch {
    return false;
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
