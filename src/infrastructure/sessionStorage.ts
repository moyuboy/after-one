import type {
  RemoteSnapshot,
  SessionData,
  SessionStorage,
  SnapshotCache,
} from '../application/ports';
import { isPlausibleInviteToken } from '../application/invite';
import { isPlayerId } from '../domain/model';

export const SESSION_KEY = 'after-one.session.v1';
export const SNAPSHOT_CACHE_KEY = 'after-one.snapshot-cache.v1';

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // 隐私模式下写不进去时仍保留内存会话，只是刷新后需要重新入座。
  }
}

function safeRemove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // 忽略不可用的存储。
  }
}

export function createBrowserSessionStorage(): SessionStorage {
  return {
    read(): SessionData {
      const raw = safeGet(SESSION_KEY);
      if (!raw) return { token: null, playerId: null, pendingToken: null };
      try {
        const value = JSON.parse(raw) as Record<string, unknown>;
        return {
          token: isPlausibleInviteToken(value.token) ? value.token : null,
          playerId: isPlayerId(value.playerId) ? value.playerId : null,
          pendingToken: isPlausibleInviteToken(value.pendingToken) ? value.pendingToken : null,
        };
      } catch {
        return { token: null, playerId: null, pendingToken: null };
      }
    },
    write(session: SessionData): void {
      safeSet(
        SESSION_KEY,
        JSON.stringify({
          token: isPlausibleInviteToken(session.token) ? session.token : null,
          playerId: isPlayerId(session.playerId) ? session.playerId : null,
          pendingToken: isPlausibleInviteToken(session.pendingToken) ? session.pendingToken : null,
        }),
      );
    },
    watch(listener: () => void): () => void {
      const onStorage = (event: StorageEvent) => {
        // key === null 表示其他标签页执行了 localStorage.clear()。
        if (event.key === null || event.key === SESSION_KEY) listener();
      };
      window.addEventListener('storage', onStorage);
      return () => window.removeEventListener('storage', onStorage);
    },
  };
}

export function createBrowserSnapshotCache(): SnapshotCache {
  return {
    read(token: string): unknown {
      const raw = safeGet(SNAPSHOT_CACHE_KEY);
      if (!raw) return null;
      try {
        const value = JSON.parse(raw) as Record<string, unknown>;
        if (value.owner !== token) return null;
        return value.snapshot ?? null;
      } catch {
        return null;
      }
    },
    write(token: string, snapshot: RemoteSnapshot): void {
      safeSet(SNAPSHOT_CACHE_KEY, JSON.stringify({ owner: token, snapshot }));
    },
    clear(): void {
      safeRemove(SNAPSHOT_CACHE_KEY);
    },
  };
}
