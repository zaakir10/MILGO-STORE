'use client';

import React, { createContext, useContext } from 'react';
import { useAuth, useUser } from '@clerk/nextjs';
import { CLERK_CONFIGURED } from '@/lib/env';

export interface SsomaAuthState {
  isConfigured: boolean;
  isLoaded: boolean;
  isSignedIn: boolean;
  userId: string | null;
  email: string | null;
  fullName: string | null;
  imageUrl: string | null;
  getToken: () => Promise<string | null>;
  signOut: () => Promise<void>;
}

const FallbackAuthContext = createContext<SsomaAuthState>({
  isConfigured: false,
  isLoaded: true,
  isSignedIn: false,
  userId: null,
  email: null,
  fullName: null,
  imageUrl: null,
  getToken: async () => null,
  signOut: async () => undefined,
});

function ClerkBridge({ children }: { children: React.ReactNode }) {
  const { isLoaded, isSignedIn, userId, getToken, signOut } = useAuth();
  const { user } = useUser();

  const value: SsomaAuthState = {
    isConfigured: true,
    isLoaded,
    isSignedIn: Boolean(isSignedIn),
    userId: userId ?? null,
    email: user?.primaryEmailAddress?.emailAddress ?? null,
    fullName: user?.fullName ?? null,
    imageUrl: user?.imageUrl ?? null,
    getToken: async () => {
      if (!isLoaded || !isSignedIn) return null;
      try {
        return await getToken();
      } catch {
        // Core 3 throws ClerkOfflineError if offline; degrade cleanly to null
        return null;
      }
    },
    signOut: async () => {
      await signOut({ redirectUrl: '/' });
    },
  };

  return <FallbackAuthContext.Provider value={value}>{children}</FallbackAuthContext.Provider>;
}

export function SsomaAuthProvider({ children }: { children: React.ReactNode }) {
  if (!CLERK_CONFIGURED) {
    return (
      <FallbackAuthContext.Provider
        value={{
          isConfigured: false,
          isLoaded: true,
          isSignedIn: false,
          userId: null,
          email: null,
          fullName: null,
          imageUrl: null,
          getToken: async () => null,
          signOut: async () => undefined,
        }}
      >
        {children}
      </FallbackAuthContext.Provider>
    );
  }

  return <ClerkBridge>{children}</ClerkBridge>;
}

export function useSsomaAuth(): SsomaAuthState {
  return useContext(FallbackAuthContext);
}
