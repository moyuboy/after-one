import { useCallback, useEffect, useSyncExternalStore } from 'react';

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

/**
 * 主题是整页共享状态：入席页、认座页和主界面可能同时挂着多个 useTheme 实例
 * （AppView 始终挂载，门页另有自己的切换按钮）。若每个实例各存一份 state，
 * 在门页关灯后进入主界面，主界面的图标/文案仍是旧值，第一次点击只会“纠正”内部状态而页面不变。
 * 这里用一个模块级外部 store + useSyncExternalStore 让所有实例订阅同一份主题。
 */
let currentTheme: ThemeName | null = null;
const listeners = new Set<() => void>();
let globalsBound = false;

function getTheme(): ThemeName {
  if (currentTheme === null) currentTheme = readStoredTheme() ?? systemTheme();
  return currentTheme;
}

function applyTheme(next: ThemeName, persist: boolean): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = next;
    document.documentElement.style.colorScheme = next;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'dark' ? '#17162a' : '#f7e7c4');
  }
  if (persist) {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // 隐私模式下写不进去不影响当前会话。
    }
  }
}

function publishTheme(next: ThemeName, persist: boolean): void {
  currentTheme = next;
  applyTheme(next, persist);
  for (const listener of Array.from(listeners)) listener();
}

/** 系统外观变化与跨标签页同步只绑定一次；任一实例切换后其余实例立即收到同一快照。 */
function bindGlobals(): void {
  if (globalsBound || typeof window === 'undefined') return;
  globalsBound = true;
  if (typeof window.matchMedia === 'function') {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => {
      if (readStoredTheme()) return;
      publishTheme(event.matches ? 'dark' : 'light', false);
    };
    media.addEventListener?.('change', onChange);
  }
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    if (event.newValue === 'dark' || event.newValue === 'light') {
      publishTheme(event.newValue, false);
    } else if (event.newValue === null) {
      publishTheme(systemTheme(), false);
    }
  });
}

function subscribe(listener: () => void): () => void {
  bindGlobals();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getServerTheme(): ThemeName {
  return 'light';
}

/**
 * “关灯 / 开灯”偏好：
 * - 未手动选择时跟随系统深色模式；
 * - 手动切换后写入 localStorage，下次打开保持；
 * - 同步写到 <html data-theme>、color-scheme 与 <meta name="theme-color">，避免浏览器顶部栏刺眼。
 */
export function useTheme(): { theme: ThemeName; toggleTheme: () => void; setTheme: (next: ThemeName) => void } {
  const theme = useSyncExternalStore(subscribe, getTheme, getServerTheme);

  // 首帧后把共享主题落到 DOM；门页与主界面任一实例切换时都会立即走 publishTheme。
  useEffect(() => {
    applyTheme(getTheme(), false);
  }, [theme]);

  const setTheme = useCallback((next: ThemeName) => {
    publishTheme(next, true);
  }, []);

  const toggleTheme = useCallback(() => {
    publishTheme(getTheme() === 'dark' ? 'light' : 'dark', true);
  }, []);

  return { theme, toggleTheme, setTheme };
}
