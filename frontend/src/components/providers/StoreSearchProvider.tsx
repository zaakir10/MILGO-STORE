'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';

interface StoreSearchContextValue {
  searchQuery: string;
  setSearchQuery: (value: string) => void;
  isSearching: boolean;
  setIsSearching: (active: boolean) => void;
  submitPulse: number;
  triggerImmediateSearch: () => void;
}

const StoreSearchContext = createContext<StoreSearchContextValue>({
  searchQuery: '',
  setSearchQuery: () => undefined,
  isSearching: false,
  setIsSearching: () => undefined,
  submitPulse: 0,
  triggerImmediateSearch: () => undefined,
});

export function useStoreSearch() {
  return useContext(StoreSearchContext);
}

export function StoreSearchProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/';
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [submitPulse, setSubmitPulse] = useState(0);

  // Never leave a lingering search spinner when navigating across routes
  useEffect(() => {
    setIsSearching(false);
  }, [pathname]);

  const triggerImmediateSearch = useCallback(() => {
    setSubmitPulse((n) => n + 1);
  }, []);

  return (
    <StoreSearchContext.Provider
      value={{
        searchQuery,
        setSearchQuery,
        isSearching,
        setIsSearching,
        submitPulse,
        triggerImmediateSearch,
      }}
    >
      {children}
    </StoreSearchContext.Provider>
  );
}
