import { CssBaseline, ThemeProvider, createTheme, useMediaQuery, type Theme } from '@mui/material';
import { createContext, useContext, useMemo, useState } from 'react';
import { dark, light, type Tokens } from './tokens';

export const THEME_MODES = ['light', 'dark', 'system'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

declare module '@mui/material/styles' {
  interface Theme { tokens: Tokens }
  interface ThemeOptions { tokens?: Tokens }
}

/** Remembers a choice on this device only. */
export function useStored<T extends string>(key: string, options: readonly T[], fallback: T) {
  const [value, setValue] = useState<T>(() => {
    const saved = localStorage.getItem(key) as T | null;
    return saved && options.includes(saved) ? saved : fallback;
  });
  return [value, (next: T) => { localStorage.setItem(key, next); setValue(next); }] as const;
}

function build(mode: 'light' | 'dark'): Theme {
  const c = mode === 'dark' ? dark : light;
  const soft = (kind: 'success' | 'warning' | 'error' | 'info') => ({ main: c[kind], contrastText: mode === 'dark' ? '#10191D' : '#FFFFFF' });
  return createTheme({
    tokens: c,
    palette: {
      mode,
      primary: { main: c.primary, contrastText: c.onPrimary },
      success: soft('success'), warning: soft('warning'), error: soft('error'), info: soft('info'),
      background: { default: c.page, paper: c.card },
      text: { primary: c.text, secondary: c.muted },
      divider: c.border,
    },
    shape: { borderRadius: 8 },
    typography: {
      // Fonts of Windows and Android that cover Latin and Devanagari; nothing is downloaded.
      fontFamily: '"Segoe UI", "Nirmala UI", Roboto, "Noto Sans Devanagari", "Noto Sans", system-ui, sans-serif',
      button: { textTransform: 'none', fontWeight: 600 },
      h1: { fontSize: '1.25rem', fontWeight: 650 },
      h2: { fontSize: '1.5rem', fontWeight: 650, lineHeight: 1.35 },
      h3: { fontSize: '1.0625rem', fontWeight: 650, lineHeight: 1.45 },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          '@media (prefers-reduced-motion: reduce)': { '*, *::before, *::after': { animationDuration: '0.01ms !important', transitionDuration: '0.01ms !important' } },
        },
      },
      MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: { root: { '&.Mui-focusVisible': { outline: `3px solid ${c.primary}`, outlineOffset: 2 }, '@media (pointer: coarse)': { minHeight: 44 } } },
      },
      MuiButtonBase: { styleOverrides: { root: { '&.Mui-focusVisible': { outline: `3px solid ${c.primary}`, outlineOffset: -3 } } } },
      MuiTab: { styleOverrides: { root: { textTransform: 'none', fontWeight: 600 } } },
      MuiDialog: { styleOverrides: { paper: { borderRadius: 12 } } },
      MuiTableHead: { styleOverrides: { root: { '& .MuiTableCell-root': { color: c.muted, fontWeight: 600, backgroundColor: mode === 'dark' ? '#1D2C34' : '#F8FAFC' } } } },
      MuiTableCell: { styleOverrides: { root: { borderColor: c.border } } },
      MuiAlert: {
        styleOverrides: {
          root: {
            borderRadius: 10,
            ...Object.fromEntries((['success', 'warning', 'error', 'info'] as const).map((k) => [
              `&.MuiAlert-color${k[0].toUpperCase()}${k.slice(1)}`, { backgroundColor: c[`${k}Soft`], color: c[k], '& .MuiAlert-icon': { color: c[k] } },
            ])),
          },
        },
      },
    },
  });
}

const ModeContext = createContext<{ mode: ThemeMode; setMode(m: ThemeMode): void }>({ mode: 'system', setMode: () => {} });
export const useThemeMode = () => useContext(ModeContext);

export function AppTheme({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useStored('theme', THEME_MODES, 'system');
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)', { noSsr: true });
  const shown = mode === 'system' ? (systemDark ? 'dark' : 'light') : mode;
  const theme = useMemo(() => build(shown), [shown]);
  return (
    <ModeContext.Provider value={{ mode, setMode }}>
      <ThemeProvider theme={theme}>
        <CssBaseline enableColorScheme />
        {children}
      </ThemeProvider>
    </ModeContext.Provider>
  );
}
export const usePhone = () => useMediaQuery('(max-width: 800px)', { noSsr: true });
