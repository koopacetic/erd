import { useState } from 'react';

type Theme = 'auto' | 'light' | 'dark';
const KEY = 'erd-explorer:theme';
/** Fired on window after the theme changes, so canvases can restyle. */
export const THEME_EVENT = 'erd-themechange';

function current(): Theme {
  const t = document.documentElement.dataset.theme;
  return t === 'light' || t === 'dark' ? t : 'auto';
}

/** Auto / Light / Dark. Auto follows the OS; an explicit choice is remembered in localStorage. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(current);
  const pick = (t: Theme) => {
    if (t === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
    try {
      if (t === 'auto') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, t);
    } catch {
      /* storage blocked: the choice lasts for this page only */
    }
    setTheme(t);
    window.dispatchEvent(new Event(THEME_EVENT));
  };
  return (
    <fieldset className="theme-toggle" aria-label="Color theme">
      {(['auto', 'light', 'dark'] as Theme[]).map((t) => (
        <button
          type="button"
          key={t}
          className={theme === t ? 'on' : ''}
          aria-pressed={theme === t}
          onClick={() => pick(t)}
          title={{ auto: 'Follow the system setting', light: 'Light theme', dark: 'Dark theme' }[t]}
        >
          {{ auto: 'Auto', light: '☀ Light', dark: '☾ Dark' }[t]}
        </button>
      ))}
    </fieldset>
  );
}
