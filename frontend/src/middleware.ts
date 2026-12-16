import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server';
import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';
import { isRealClerkPublishableKey } from './lib/env';

const isProtectedRoute = createRouteMatcher([
  '/products(.*)',
  '/dashboard(.*)',
  '/profile(.*)',
  '/checkout(.*)',
  '/admin(.*)',
]);

const clerkSecret = process.env.CLERK_SECRET_KEY ?? '';

const clerkActive =
  isRealClerkPublishableKey(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) &&
  clerkSecret.length > 0 &&
  !clerkSecret.includes('replace_with_');

const activeClerkHandler = clerkActive
  ? clerkMiddleware(async (auth, req) => {
      if (isProtectedRoute(req)) {
        const { userId, redirectToSignIn } = await auth();
        if (!userId) {
          return redirectToSignIn({ returnBackUrl: req.url });
        }
      }
    })
  : null;

export default function middleware(req: NextRequest, evt: NextFetchEvent) {
  if (activeClerkHandler) {
    // Delegate to official Clerk Core 3 Next.js App Router middleware
    return activeClerkHandler(req, evt);
  }
  // When Clerk keys are unconfigured placeholders, let pages render explicit setup guidance
  return NextResponse.next();
}

export const config = {
  matcher: [
    '/((?!_next|sw\\.js|offline|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/(api|trpc)(.*)',
  ],
};
