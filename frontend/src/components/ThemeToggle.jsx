import { Moon, Sun } from 'lucide-react';

export default function ThemeToggle({ isDark, onToggle }) {
  const label = isDark ? 'Switch to light mode' : 'Switch to dark mode';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      aria-label="Dark mode"
      title={label}
      className="theme-toggle"
      onClick={onToggle}
    >
      <span className="theme-thumb" aria-hidden="true" />
      <Sun className="theme-icon sun" size={14} strokeWidth={2.1} aria-hidden="true" />
      <Moon className="theme-icon moon" size={14} strokeWidth={2.1} aria-hidden="true" />
      <span className="sr-only">{isDark ? 'Dark mode is on' : 'Light mode is on'}</span>
    </button>
  );
}
