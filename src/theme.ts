// Colour themes. Each one is a set of CSS variables in themes.css, chosen per device.
export const THEMES = { paper: 'Paper', 'rose-pine': 'Rosé Pine', 'rose-pine-dawn': 'Rosé Pine Dawn', sketch: 'Doodle', cyberpunk: 'Cyberpunk' };
export type Theme = keyof typeof THEMES;

const STORE = 'sbys-theme';

export function savedTheme(): Theme {
  const saved = localStorage.getItem(STORE);
  return saved && Object.hasOwn(THEMES, saved) ? (saved as Theme) : 'paper';
}

export function setTheme(theme: Theme) {
  localStorage.setItem(STORE, theme);
  document.documentElement.dataset.theme = theme;
}
