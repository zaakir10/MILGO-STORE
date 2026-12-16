'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';

interface ThemeContextValue {
  theme: ThemeMode;
  resolvedTheme: 'light' | 'dark';
  setTheme: (next: ThemeMode) => void;
  toggleTheme: () => void;
}

const STORAGE_KEY = 'ssoma_theme_v1';
const LEGACY_DASH_KEY = 'ssoma_dash_theme_v1';

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'light',
  resolvedTheme: 'light',
  setTheme: () => undefined,
  toggleTheme: () => undefined,
});

function resolveMode(mode: ThemeMode): 'light' | 'dark' {
  return mode === 'dark' ? 'dark' : 'light';
}

function applyRootClass(resolved: 'light' | 'dark') {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (resolved === 'dark') {
    root.classList.add('dark');
    root.style.colorScheme = 'dark';
  } else {
    root.classList.remove('dark');
    root.style.colorScheme = 'light';
  }
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', resolved === 'dark' ? '#0B1120' : '#FFFFFF');
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>('light');
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>('light');

  const syncMode = useCallback((mode: ThemeMode) => {
    const resolved = resolveMode(mode);
    setResolvedTheme(resolved);
    applyRootClass(resolved);
  }, []);

  useEffect(() => {
    let initial: 'light' | 'dark' = 'light';
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'dark') {
        initial = 'dark';
      } else if (saved === 'light') {
        initial = 'light';
      } else {
        const legacy = window.localStorage.getItem(LEGACY_DASH_KEY);
        if (legacy === 'dark') {
          initial = 'dark';
          window.localStorage.setItem(STORAGE_KEY, 'dark');
        }
      }
    } catch {
      // Ignore storage access errors; keep Light Mode default
    }
    setThemeState(initial);
    syncMode(initial);
  }, [syncMode]);

  const setTheme = useCallback(
    (next: ThemeMode) => {
      const explicit: 'light' | 'dark' = next === 'dark' ? 'dark' : 'light';
      setThemeState(explicit);
      syncMode(explicit);
      try {
        window.localStorage.setItem(STORAGE_KEY, explicit);
        window.localStorage.setItem(LEGACY_DASH_KEY, explicit);
      } catch {
        // Ignore storage quota errors
      }
    },
    [syncMode],
  );

  const toggleTheme = useCallback(() => {
    const target: 'light' | 'dark' = resolvedTheme === 'dark' ? 'light' : 'dark';
    setTheme(target);
  }, [resolvedTheme, setTheme]);

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
