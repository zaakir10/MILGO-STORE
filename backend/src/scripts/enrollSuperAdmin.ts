import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { env, readiness } from '../config/env.js';
import { getClerkClient } from '../middleware/auth.js';
import { ensureUserFromClerk } from '../services/userService.js';
import { issueTelegramLinkToken } from '../services/telegramService.js';

/**
 * Secure Initial SUPER_ADMIN Telegram Enrollment Helper.
 *
 * Security Invariants:
 *  - Reads `INITIAL_SUPER_ADMIN_CLERK_ID` and `CLERK_SECRET_KEY` strictly from backend/.env.
 *  - Verifies the user exists in Clerk via official Clerk Backend API (`users.getUser`).
 *  - Provisions/confirms the MongoDB User record with `role: 'SUPER_ADMIN'`.
 *  - Issues a single-use, 10-minute, SHA-256 hashed enrollment token (optionally locked
 *    to `--tg-id=<numericId>`) rather than blindly pre-authorizing a Telegram ID without
 *    interactive verification inside Telegram.
 */
async function main() {
  const tgArg = process.argv.find((a) => a.startsWith('--tg-id='));
  const expectedTgUserId = tgArg ? tgArg.slice('--tg-id='.length).trim() : undefined;

  if (expectedTgUserId && !/^\d{5,20}$/.test(expectedTgUserId)) {
    console.error('Error: --tg-id must be a numeric Telegram user ID.');
    process.exit(1);
  }

  if (!env.INITIAL_SUPER_ADMIN_CLERK_ID) {
    console.error(
      'Error: INITIAL_SUPER_ADMIN_CLERK_ID is not set in backend/.env. Set your Clerk userId first.',
    );
    process.exit(1);
  }

  if (!readiness.clerk()) {
    console.error('Error: CLERK_SECRET_KEY is not configured in backend/.env.');
    process.exit(1);
  }

  const clerk = getClerkClient();
  if (!clerk) {
    console.error('Error: Unable to initialize Clerk client.');
    process.exit(1);
  }

  // Verify the Clerk account actually exists in Clerk before provisioning SUPER_ADMIN
  const clerkUser = await clerk.users.getUser(env.INITIAL_SUPER_ADMIN_CLERK_ID);
  const primaryEmail =
    clerkUser.emailAddresses.find((e) => e.id === clerkUser.primaryEmailAddressId)
      ?.emailAddress ?? clerkUser.emailAddresses[0]?.emailAddress;
  const fullName = [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(' ').trim();

  const connected = await connectDB();
  if (!connected) {
    console.error('Error: MONGODB_URI is not configured in backend/.env.');
    process.exit(1);
  }

  try {
    const dbUser = await ensureUserFromClerk(clerkUser.id, {
      email: primaryEmail,
      fullName: fullName || undefined,
      avatarUrl: clerkUser.imageUrl,
    });

    const issued = await issueTelegramLinkToken(dbUser.clerkUserId, {
      expectedTgUserId,
      purpose: 'ADMIN_ENROLL',
    });

    console.info('\n=== SSoma Secure SUPER_ADMIN Enrollment ===');
    console.info(`Verified Clerk User ID : ${dbUser.clerkUserId}`);
    console.info(`Assigned Backend Role  : ${dbUser.role}`);
    console.info(
      `Bound Telegram ID      : ${issued.expectedTgUserId ?? 'Unbound (first verified /link claimer)'}`,
    );
    console.info(`Expires At             : ${issued.expiresAt.toISOString()} (10 minutes)`);
    console.info('\nSend this exact command in a PRIVATE 1-on-1 chat with your SSoma Admin Bot:');
    console.info(`\n  /link ${issued.token}\n`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error('Enrollment failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
