import { useCallback, useEffect, useState } from 'react';

export type ThemeName = 'light' | 'dark';

const STORAGE_KEY = 'after-one.theme.v1';

function readStoredTheme(): ThemeName | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw === 'dark' || raw === 'light' ? raw : null;
  } catch {
    return null;
  }
}

function systemTheme(): ThemeName {
  try {
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function initialTheme(): ThemeName {
  return readStoredTheme() ?? systemTheme();
}

/**
 * “关灯 / 开灯”偏好：
 * - 未手动选择时跟随系统深色模式；
 * - 手动切换后写入 localStorage，下次打开保持；
 * - 同步写到 <html data-theme>、color-scheme 与 <meta name="theme-color">，避免浏览器顶部栏刺眼。
 */
export function useTheme(): { theme: ThemeName; toggleTheme: () => void; setTheme: (next: ThemeName) => void } {
  const [theme, setThemeState] = useState<ThemeName>(initialTheme);

  const applyTheme = useCallback((next: ThemeName, persist: boolean) => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = next;
      document.documentElement.style.colorScheme = next;
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', next === 'dark' ? '#141311' : '#f1e6cf');
    }
    if (persist) {
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // 隐私模式下写不进去不影响当前会话。
      }
    }
  }, []);

  useEffect(() => {
    applyTheme(theme, false);
  }, [theme, applyTheme]);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => {
      if (readStoredTheme()) return;
      setThemeState(event.matches ? 'dark' : 'light');
    };
    media.addEventListener?.('change', onChange);
    return () => media.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY && (event.newValue === 'dark' || event.newValue === 'light')) {
        setThemeState(event.newValue);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setTheme = useCallback((next: ThemeName) => {
    applyTheme(next, true);
    setThemeState(next);
  }, [applyTheme]);

  const toggleTheme = useCallback(() => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  }, [theme, setTheme]);

  return { theme, toggleTheme, setTheme };
}
