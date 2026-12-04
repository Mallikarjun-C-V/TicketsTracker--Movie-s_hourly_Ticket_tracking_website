import { useCallback, useEffect, useState } from 'react';

const STORAGE_KEY = 'ticketstracker-theme';
const THEME_COLORS = { light: '#f5f7f8', dark: '#0e1316' };

function readSavedTheme() {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return saved === 'light' || saved === 'dark' ? saved : null;
  } catch {
    // Storage can be blocked (private mode, strict browser settings).
    return null;
  }
}

function getSystemTheme() {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(theme, animate) {
  const root = document.documentElement;
  if (animate) {
    root.classList.add('theme-switching');
    window.setTimeout(() => root.classList.remove('theme-switching'), 380);
  }
  root.setAttribute('data-theme', theme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[theme]);
}

/**
 * Light / dark theme with persistence.
 * - First visit: follows the operating-system setting.
 * - Once the person uses the toggle, their choice is saved and always wins.
 * - index.html sets the same attribute before React loads, so there is no flash.
 */
export default function useTheme() {
  const [theme, setTheme] = useState(() => readSavedTheme() || getSystemTheme());

  // Keep the DOM in sync with state (first render does not animate).
  useEffect(() => {
    applyTheme(theme, false);
  }, [theme]);

  // Follow live changes to the OS theme until the person picks one themselves.
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!media) return undefined;
    const onChange = (event) => {
      if (readSavedTheme()) return;
      const next = event.matches ? 'dark' : 'light';
      applyTheme(next, true);
      setTheme(next);
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  // Stay in step if the theme is changed in another tab.
  useEffect(() => {
    const onStorage = (event) => {
      if (event.key !== STORAGE_KEY) return;
      const next = event.newValue === 'dark' || event.newValue === 'light' ? event.newValue : getSystemTheme();
      applyTheme(next, true);
      setTheme(next);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setAndSave = useCallback((next) => {
    applyTheme(next, true);
    setTheme(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* the choice still applies for this visit */
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setAndSave(theme === 'dark' ? 'light' : 'dark');
  }, [theme, setAndSave]);

  return { theme, isDark: theme === 'dark', setTheme: setAndSave, toggleTheme };
}
