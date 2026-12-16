import pino from 'pino';
import { env } from '../config/env.js';

/**
 * A single, redacting logger. Secrets such as `GG_SOMA_API_KEY`,
 * `BOT_BACKEND_SHARED_SECRET`, `CLERK_SECRET_KEY`, and signed request headers
 * are never logged.
 */
export const logger = pino({
  level: env.LOG_LEVEL,
  redact: [
    'req.headers.authorization',
    'req.headers.cookie',
    'req.headers["x-ssoma-bot-signature"]',
    'req.headers["x-ssoma-bot-secret"]',
    'req.headers["x-evc-signature"]',
    'req.headers["binancepay-signature"]',
    'apiKey',
    'api_key',
    'secret',
    'sharedSecret',
    'botSecret',
    'BOT_BACKEND_SHARED_SECRET',
    'token',
    'password',
    'privateKey',
    '*.session',
  ],
  base: { service: 'ssoma-backend' },
});

export type Log = pino.Logger;
