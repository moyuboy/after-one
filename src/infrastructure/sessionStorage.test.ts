import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SESSION_KEY,
  SNAPSHOT_CACHE_KEY,
  createBrowserSessionStorage,
  createBrowserSnapshotCache,
} from './sessionStorage';
import type { RemoteSnapshot, SessionData } from '../application/ports';
import { makeLedger } from '../test/fixtures';

const TOKEN = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v';
const TOKEN2 = 'Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2H1g0F9e8D7c';

interface BrowserFaults {
  throwGet?: boolean;
  throwSet?: boolean;
  throwRemove?: boolean;
}

function stubBrowser(faults: BrowserFaults = {}) {
  const data = new Map<string, string>();
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const localStorage = {
    getItem(key: string): string | null {
      if (faults.throwGet) throw new Error('storage denied');
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      if (faults.throwSet) throw new Error('quota exceeded');
      data.set(key, String(value));
    },
    removeItem(key: string): void {
      if (faults.throwRemove) throw new Error('storage denied');
      data.delete(key);
    },
  };
  const fakeWindow = {
    localStorage,
    addEventListener(type: string, listener: (event: unknown) => void): void {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener(type: string, listener: (event: unknown) => void): void {
      listeners.get(type)?.delete(listener);
    },
  };
  vi.stubGlobal('window', fakeWindow);
  return {
    data,
    dispatchStorage(key: string | null): void {
      for (const listener of [...(listeners.get('storage') ?? [])]) listener({ key });
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('浏览器会话存储', () => {
  it('会话读写清洗无效字段；损坏 JSON 退回空会话', () => {
    const { data } = stubBrowser();
    const storage = createBrowserSessionStorage();
    storage.write({ token: TOKEN, playerId: 'moyu', pendingToken: TOKEN2 });
    expect(storage.read()).toEqual({ token: TOKEN, playerId: 'moyu', pendingToken: TOKEN2 });

    storage.write({
      token: 'short',
      playerId: 'nobody' as SessionData['playerId'],
      pendingToken: 'also-short',
    });
    expect(storage.read()).toEqual({ token: null, playerId: null, pendingToken: null });

    data.set(SESSION_KEY, '{broken');
    expect(storage.read()).toEqual({ token: null, playerId: null, pendingToken: null });
  });

  it('localStorage 读取/写入/删除抛错时保持内存路径可用且不向外抛错', () => {
    stubBrowser({ throwGet: true, throwSet: true, throwRemove: true });
    const storage = createBrowserSessionStorage();
    expect(storage.read()).toEqual({ token: null, playerId: null, pendingToken: null });
    expect(() => storage.write({ token: TOKEN, playerId: 'moyu', pendingToken: null })).not.toThrow();
    expect(() => createBrowserSnapshotCache().write(TOKEN, snapshot())).not.toThrow();
    expect(createBrowserSnapshotCache().read(TOKEN)).toBeNull();
    expect(() => createBrowserSnapshotCache().clear()).not.toThrow();
  });

  it('storage 事件只在会话键变化或 localStorage.clear 时通知，退订后不再通知', () => {
    const { dispatchStorage } = stubBrowser();
    const storage = createBrowserSessionStorage();
    let calls = 0;
    const off = storage.watch!(() => {
      calls += 1;
    });

    dispatchStorage('other-key');
    expect(calls).toBe(0);
    dispatchStorage(SESSION_KEY);
    expect(calls).toBe(1);
    dispatchStorage(null);
    expect(calls).toBe(2);
    off();
    dispatchStorage(SESSION_KEY);
    expect(calls).toBe(2);
  });
});

function snapshot(rev = 4): RemoteSnapshot {
  return { rev, updatedAt: '2026-12-25T00:00:00.000Z', data: makeLedger() };
}

describe('浏览器快照缓存', () => {
  it('只返回属于当前 token 的快照；损坏 JSON 忽略', () => {
    const { data } = stubBrowser();
    const cache = createBrowserSnapshotCache();
    cache.write(TOKEN, snapshot(4));
    expect(cache.read(TOKEN)).toMatchObject({ rev: 4 });
    expect(cache.read(TOKEN2)).toBeNull();

    data.set(SNAPSHOT_CACHE_KEY, '{broken');
    expect(cache.read(TOKEN)).toBeNull();
  });

  it('写入配额不足时静默失败；清除后旧缓存不再返回', () => {
    const env = stubBrowser();
    const cache = createBrowserSnapshotCache();
    cache.write(TOKEN, snapshot(4));
    expect(cache.read(TOKEN)).toMatchObject({ rev: 4 });

    cache.clear();
    expect(env.data.has(SNAPSHOT_CACHE_KEY)).toBe(false);
    expect(cache.read(TOKEN)).toBeNull();

    vi.stubGlobal('window', {
      ...(globalThis.window as unknown as Record<string, unknown>),
      localStorage: {
        getItem: () => null,
        setItem: () => {
          throw new Error('quota exceeded');
        },
        removeItem: () => undefined,
      },
    });
    expect(() => cache.write(TOKEN, snapshot(5))).not.toThrow();
    expect(cache.read(TOKEN)).toBeNull();
  });
});
