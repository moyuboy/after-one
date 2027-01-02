import { describe, expect, it, vi } from 'vitest';
import { createLedgerStore } from './ledgerStore';
import type { MealDetailsInput } from './ports';
import { selectMissedNights } from './selectors';
import {
  fail,
  ok,
  type EvidenceUpload,
  type LedgerGateway,
  type RemoteSnapshot,
  type Result,
  type SessionData,
  type SessionStorage,
  type SnapshotCache,
} from './ports';
import type { LedgerData, PlayerId } from '../domain/model';
import { clone, makeLedger, makeRecord, makeRound } from '../test/fixtures';
import { parseLedgerDocument } from '../infrastructure/schema';

const TOKEN = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v';
const TOKEN2 = 'Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2H1g0F9e8D7c';
const TOKEN3 = 'M1n2B3v4C5x6Z7l8K9j0H1g2F3d4S5a6P7o8I9u0Y1t2R3e4W5q6';

class MemorySession implements SessionStorage {
  data: SessionData;
  writes = 0;
  private readonly watchers = new Set<() => void>();
  constructor(data: SessionData = { token: null, playerId: null }) {
    this.data = data;
  }
  read(): SessionData {
    return { ...this.data };
  }
  write(session: SessionData): void {
    this.data = { ...session, pendingToken: session.pendingToken ?? null };
    this.writes += 1;
  }
  watch(listener: () => void): () => void {
    this.watchers.add(listener);
    return () => {
      this.watchers.delete(listener);
    };
  }
  /** 模拟另一个标签页改写共享 localStorage 后浏览器派发的 storage 事件。 */
  externalWrite(session: SessionData): void {
    this.data = { ...session, pendingToken: session.pendingToken ?? null };
    for (const listener of [...this.watchers]) listener();
  }
}

class MemoryCache implements SnapshotCache {
  entries = new Map<string, unknown>();
  clears = 0;
  read(token: string): unknown {
    return this.entries.has(token) ? clone(this.entries.get(token)) : null;
  }
  write(token: string, snapshot: RemoteSnapshot): void {
    this.entries.set(token, clone(snapshot));
  }
  clear(): void {
    this.entries.clear();
    this.clears += 1;
  }
}

type GatewayHandlers = Partial<Record<keyof LedgerGateway, (...args: any[]) => Promise<any>>>;

function snapshotWith(overrides: Partial<RemoteSnapshot> = {}): RemoteSnapshot {
  return {
    rev: 3,
    updatedAt: '2026-12-24T02:00:00.000Z',
    data: makeLedger(),
    ...overrides,
  };
}

function makeGateway(handlers: GatewayHandlers = {}, initial: RemoteSnapshot = snapshotWith()) {
  const calls: Array<{ method: keyof LedgerGateway; args: unknown[] }> = [];
  const defaultHandlers: LedgerGateway = {
    getState: async () => ok(initial),
    submitEvidence: async (_token, _input) => ok(initial),
    updateEvidenceTime: async () => ok(initial),
    deleteEvidence: async () => ok(initial),
    play: async () => ok(initial),
    rotateInvite: async () => ok({ token: TOKEN2, snapshot: initial }),
    getEvidenceUrl: async () => ok({ url: 'https://example.test/temp.jpg', expiresIn: 600 }),
  };
  const gateway = {} as LedgerGateway;
  for (const method of Object.keys(defaultHandlers) as Array<keyof LedgerGateway>) {
    (gateway as any)[method] = async (...args: unknown[]) => {
      calls.push({ method, args });
      const handler = handlers[method];
      if (handler) return handler(...args);
      return (defaultHandlers[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    };
  }
  return { gateway, calls };
}

function makeStore(options: {
  gateway?: LedgerGateway;
  session?: MemorySession;
  cache?: MemoryCache;
  hash?: string;
  token?: string | null;
  playerId?: PlayerId | null;
  generateToken?: () => string;
}) {
  const session = options.session ?? new MemorySession({
    token: options.token ?? null,
    playerId: options.playerId ?? null,
  });
  const cache = options.cache ?? new MemoryCache();
  let consumed = 0;
  const { gateway, calls } = options.gateway ? { gateway: options.gateway, calls: [] } : makeGateway();
  const store = createLedgerStore({
    gateway,
    sessionStorage: session,
    cache,
    hash: options.hash ?? '',
    generateToken: options.generateToken ?? (() => TOKEN2),
    onHashConsumed: () => {
      consumed += 1;
    },
  });
  return { store, session, cache, calls, consumed: () => consumed };
}

async function waitUntil(check: () => boolean, label: string, timeout = 1000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`等待超时：${label}`);
}

function validData(): LedgerData {
  return makeLedger({
    records: [
      makeRecord({
        id: 'rec-1',
        roundId: 'r1',
        playerId: 'moyu',
        nightDate: '2026-12-23',
        sleptAt: '2026-12-24T01:26',
      }),
    ],
  });
}

const IMAGE = { bytes: new ArrayBuffer(8), width: 1170, height: 2532 };
const EVIDENCE_INPUT = { roundId: 'r1', playerId: 'owen' as PlayerId, nightDate: '2026-12-23', clock: '01:26', image: IMAGE } satisfies EvidenceUpload;

describe('入座：邀请链接与会话', () => {
  it('没有 session 也没有 hash 时停在邀请页，不发任何请求', async () => {
    const { store, calls } = makeStore({});
    expect(store.getState()).toMatchObject({ phase: 'invite', token: null, sync: 'idle' });
    await store.bootstrap();
    expect(calls).toHaveLength(0);
  });

  it('从 #k= 入座：立刻抹掉地址栏 fragment，加载成功后写缓存', async () => {
    const { store, session, cache, calls, consumed } = makeStore({ hash: `#k=${TOKEN}` });
    expect(consumed()).toBe(1);
    expect(store.getState()).toMatchObject({ phase: 'loading', token: TOKEN, playerId: null });
    expect(session.data.token).toBe(TOKEN);

    const result = await store.bootstrap();
    expect(result.ok).toBe(true);
    expect(store.getState()).toMatchObject({ phase: 'ready', sync: 'synced', token: TOKEN });
    expect(store.getState().snapshot?.rev).toBe(3);
    expect(calls.map((call) => call.method)).toEqual(['getState']);
    expect(cache.entries.get(TOKEN)).toBeTruthy();
  });

  it('已入座的 session 自动续用，localStorage 里没有明文 token 以外的秘密', async () => {
    const { store, calls } = makeStore({ token: TOKEN, playerId: 'owen' });
    expect(store.getState()).toMatchObject({ phase: 'loading', playerId: 'owen', token: TOKEN });
    await store.bootstrap();
    expect(store.getState().phase).toBe('ready');
    expect(calls[0].args[0]).toBe(TOKEN);
  });

  it('粘贴整条邀请链接和直接贴邀请码都能入座；无效输入不发请求', async () => {
    const { store, calls } = makeStore({});
    const invalid = await store.submitInvite('随便写的');
    expect(invalid.ok).toBe(false);
    expect(store.getState().message).toContain('没认出邀请链接');
    expect(calls).toHaveLength(0);

    const result = await store.submitInvite(`快入座 https://moyuboy.github.io/after-one/#k=${TOKEN}`);
    expect(result.ok).toBe(true);
    expect(store.getState()).toMatchObject({ phase: 'ready', token: TOKEN });
    expect(calls).toHaveLength(1);
  });

  it('无效或已失效的邀请函返回邀请页，清掉失效 token 与缓存，并保留座位选择', async () => {
    const cache = new MemoryCache();
    cache.write(TOKEN, snapshotWith());
    const { gateway } = makeGateway({
      getState: async () => fail('UNAUTHORIZED', '这张邀请函失效了。'),
    });
    const { store, session } = makeStore({ gateway, token: TOKEN, playerId: 'moyu', cache });
    await store.bootstrap();
    expect(store.getState()).toMatchObject({
      phase: 'invite',
      token: null,
      snapshot: null,
      playerId: 'moyu',
    });
    expect(store.getState().message).toContain('邀请函失效');
    expect(session.data.token).toBeNull();
    expect(cache.entries.size).toBe(0);
  });

  it('旧 #k= 链接已失效：回退到已保存的新会话，不丢 token、缓存与座位', async () => {
    const cache = new MemoryCache();
    cache.write(TOKEN2, snapshotWith({ rev: 6 }));
    const fresh = snapshotWith({ rev: 7 });
    const { gateway, calls } = makeGateway({
      getState: async (requestToken: string) =>
        requestToken === TOKEN2 ? ok(fresh) : fail('UNAUTHORIZED', '旧邀请函已失效'),
    });
    const session = new MemorySession({ token: TOKEN2, playerId: 'moyu', pendingToken: null });
    const { store, consumed } = makeStore({
      gateway,
      session,
      cache,
      token: TOKEN2,
      playerId: 'moyu',
      hash: `#k=${TOKEN}`,
    });
    // 尚未验证 hash 之前，不覆盖已保存会话与缓存。
    expect(session.data.token).toBe(TOKEN2);
    expect(cache.read(TOKEN2)).toMatchObject({ rev: 6 });
    expect(consumed()).toBe(1);

    const first = await store.bootstrap();
    expect(first.ok).toBe(false);
    await waitUntil(
      () => store.getState().token === TOKEN2 && store.getState().phase === 'ready',
      '旧 hash 失效后回退已保存会话',
    );
    expect(store.getState()).toMatchObject({
      token: TOKEN2,
      phase: 'ready',
      sync: 'synced',
      playerId: 'moyu',
      snapshot: { rev: 7 },
    });
    expect(session.data).toEqual({ token: TOKEN2, playerId: 'moyu', pendingToken: null });
    expect(cache.read(TOKEN2)).toMatchObject({ rev: 7 });
    expect(calls.filter((call) => call.method === 'getState').map((call) => call.args[0])).toEqual([
      TOKEN,
      TOKEN2,
    ]);
  });

  it('已入座时打开新的有效 #k=：验证成功后再切换会话并清掉旧缓存', async () => {
    const cache = new MemoryCache();
    cache.write(TOKEN, snapshotWith({ rev: 9 }));
    const { gateway } = makeGateway({
      getState: async (requestToken: string) =>
        ok(snapshotWith({ rev: requestToken === TOKEN2 ? 5 : 9 })),
    });
    const session = new MemorySession({ token: TOKEN, playerId: 'owen', pendingToken: null });
    const { store } = makeStore({
      gateway,
      session,
      cache,
      token: TOKEN,
      playerId: 'owen',
      hash: `#k=${TOKEN2}`,
    });
    expect(session.data.token).toBe(TOKEN);

    const result = await store.bootstrap();
    expect(result.ok).toBe(true);
    expect(store.getState()).toMatchObject({
      token: TOKEN2,
      phase: 'ready',
      playerId: 'owen',
      snapshot: { rev: 5 },
    });
    expect(session.data).toEqual({ token: TOKEN2, playerId: 'owen', pendingToken: null });
    expect(cache.read(TOKEN)).toBeNull();
    expect(cache.read(TOKEN2)).toMatchObject({ rev: 5 });
  });
});

describe('同步：缓存、离线与并发', () => {
  it('有本地缓存时先显示上次内容，即使网络失败也能看账本（无法提交）', async () => {
    const cache = new MemoryCache();
    const cached = snapshotWith({ rev: 5, data: validData() });
    cache.write(TOKEN, cached);
    const { gateway, calls } = makeGateway({
      getState: async () => fail('NETWORK', '连不上'),
    });
    const { store } = makeStore({ gateway, token: TOKEN, cache });
    expect(store.getState()).toMatchObject({ phase: 'ready', sync: 'syncing', snapshot: { rev: 5 } });

    await store.bootstrap();
    expect(calls).toHaveLength(1);
    expect(store.getState()).toMatchObject({ phase: 'ready', sync: 'offline' });
    expect(store.getState().snapshot?.data.records).toHaveLength(1);
    expect(store.getState().message).toContain('先看上次同步的内容');
  });

  it('网络恢复后的静默刷新会覆盖旧缓存并清除离线提示', async () => {
    const cache = new MemoryCache();
    cache.write(TOKEN, snapshotWith({ rev: 4 }));
    let online = false;
    const latest = snapshotWith({ rev: 6, data: validData() });
    const { gateway } = makeGateway({
      getState: async () => (online ? ok(latest) : fail('NETWORK', '连不上')),
    });
    const { store } = makeStore({ gateway, token: TOKEN, cache });
    await store.bootstrap();
    expect(store.getState().sync).toBe('offline');

    online = true;
    const result = await store.refresh({ silent: true });
    expect(result.ok).toBe(true);
    expect(store.getState()).toMatchObject({ phase: 'ready', sync: 'synced', message: null, snapshot: { rev: 6 } });
  });

  it('第一次入座没有缓存又断网时进入错误页，不伪装成空账本', async () => {
    const { gateway } = makeGateway({
      getState: async () => fail('NETWORK', '连不上'),
    });
    const { store } = makeStore({ gateway, token: TOKEN });
    await store.bootstrap();
    expect(store.getState()).toMatchObject({ phase: 'error', snapshot: null, sync: 'idle' });
    expect(store.getState().message).toContain('第一次入座需要联网');
  });

  it('并发 refresh 会合并成一个请求；结束后可再次请求', async () => {
    let resolveFetch!: (value: Result<RemoteSnapshot>) => void;
    let calls = 0;
    const { gateway } = makeGateway({
      getState: async () => {
        calls += 1;
        return new Promise<Result<RemoteSnapshot>>((resolve) => { resolveFetch = resolve; });
      },
    });
    const { store } = makeStore({ gateway, token: TOKEN });
    const first = store.refresh();
    const second = store.refresh();
    expect(calls).toBe(1);
    resolveFetch(ok(snapshotWith({ rev: 8 })));
    await Promise.all([first, second]);
    expect(store.getState()).toMatchObject({ phase: 'ready', sync: 'synced', snapshot: { rev: 8 } });

    const third = store.refresh({ silent: true });
    expect(calls).toBe(2);
    resolveFetch(ok(snapshotWith({ rev: 9 })));
    await third;
    expect(store.getState().snapshot?.rev).toBe(9);
  });

  it('服务端返回脏数据时当作服务错误，不污染现有快照', async () => {
    const bad = { rev: 9, updatedAt: '2026-12-24T02:00:00.000Z', data: { schemaVersion: 1 } };
    const { gateway } = makeGateway({
      getState: async () => ok(bad as unknown as RemoteSnapshot),
    });
    const cache = new MemoryCache();
    cache.write(TOKEN, snapshotWith({ rev: 2 }));
    const { store } = makeStore({ gateway, token: TOKEN, cache });
    await store.bootstrap();
    expect(store.getState().phase).toBe('ready');
    expect(store.getState().sync).toBe('offline');
    expect(store.getState().snapshot).toMatchObject({ rev: 2 });

    // 没有缓存时，同样的脏响应只能进入错误页，绝不显示成空账本。
    const second = makeStore({
      gateway: makeGateway({ getState: async () => ok(bad as unknown as RemoteSnapshot) }).gateway,
      token: TOKEN,
    });
    await second.store.bootstrap();
    expect(second.store.getState().phase).toBe('error');
    expect(second.store.getState().snapshot).toBeNull();
  });
});

describe('身份与提交凭证', () => {
  async function readyStore(playerId: PlayerId | null = 'moyu') {
    const env = makeStore({ token: TOKEN, playerId });
    await env.store.bootstrap();
    return env;
  }

  it('setPlayerId 只改本地座位并持久化，不调用后端', async () => {
    const { store, session, calls } = await readyStore('moyu');
    store.setPlayerId('owen');
    expect(store.getState().playerId).toBe('owen');
    expect(session.data.playerId).toBe('owen');
    expect(calls).toHaveLength(1);
  });

  it('没认领座位时不能交凭证，也不会调用网络', async () => {
    const { store, calls } = await readyStore(null);
    const result = await store.submitEvidence('r1', '2026-12-23', '01:26', IMAGE);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toContain('认领座位');
    expect(calls).toHaveLength(1);
  });

  it('交凭证成功：带上当前身份、局与图片元数据，写回新快照和缓存', async () => {
    const next = snapshotWith({ rev: 4, data: validData() });
    const { gateway, calls } = makeGateway({
      submitEvidence: async () => ok(next),
    });
    const cache = new MemoryCache();
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'owen', cache });
    await store.bootstrap();
    const result = await store.submitEvidence('r1', '2026-12-23', '01:26', IMAGE);
    expect(result.ok).toBe(true);
    const call = calls.find((item) => item.method === 'submitEvidence')!;
    expect(call.args).toEqual([TOKEN, EVIDENCE_INPUT]);
    expect(store.getState()).toMatchObject({ phase: 'ready', sync: 'synced', snapshot: { rev: 4 } });
    expect(cache.read(TOKEN)).toMatchObject({ rev: 4 });
  });

  it('只改时间：调用 updateEvidenceTime 并带上本机 playerId 与最新 baseRev，成功写回新快照', async () => {
    const beforeData = validData();
    const originalEvidence = beforeData.records[0].evidence;
    const nextData: LedgerData = {
      ...beforeData,
      records: [{ ...beforeData.records[0], sleptAt: '2026-12-24T00:50' }],
    };
    const { gateway, calls } = makeGateway({
      getState: async () => ok(snapshotWith({ rev: 4, data: beforeData })),
      updateEvidenceTime: async () => ok(snapshotWith({ rev: 5, data: nextData })),
    });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    const result = await store.updateEvidenceTime('2026-12-23', '00:50');
    expect(result.ok).toBe(true);
    expect(calls.find((c) => c.method === 'updateEvidenceTime')?.args).toEqual([
      TOKEN,
      { playerId: 'moyu', nightDate: '2026-12-23', clock: '00:50', baseRev: 4 },
    ]);
    const saved = store.getState().snapshot?.data.records[0];
    expect(saved?.sleptAt).toBe('2026-12-24T00:50');
    expect(saved?.evidence).toEqual(originalEvidence);
    expect(saved?.evidence?.submittedAt).toBe(originalEvidence?.submittedAt);
  });

  it('只改时间遇 409：自动刷新并提示重试，不误写旧快照', async () => {
    const { gateway } = makeGateway({
      getState: async () => ok(snapshotWith({ rev: 9 })),
      updateEvidenceTime: async () => fail('CONFLICT', '冲突'),
    });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    const result = await store.updateEvidenceTime('2026-12-23', '00:50');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('CONFLICT');
    expect(store.getState().snapshot?.rev).toBe(9);
  });

  it('交凭证遇 409 CONFLICT：先刷新到最新 rev 再提示重交，不留下过期的“已刷新”', async () => {
    const { gateway, calls } = makeGateway({
      getState: async () => ok(snapshotWith({ rev: 9 })),
      submitEvidence: async () => fail('CONFLICT', '账本刚被对方更新过，请刷新后再试。'),
    });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    const result = await store.submitEvidence('r1', '2026-12-23', '01:26', IMAGE);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('CONFLICT');
      expect(result.error.message).toContain('已经刷新到最新内容');
      expect(result.error.message).toContain('请再交一次');
    }
    expect(store.getState()).toMatchObject({ phase: 'ready', sync: 'synced', snapshot: { rev: 9 } });
    expect(calls.filter((call) => call.method === 'getState')).toHaveLength(2);
  });

  it('交凭证断网：保留表单结果交给调用方提示，账本标记离线', async () => {
    const { gateway } = makeGateway({
      submitEvidence: async () => fail('NETWORK', '断网了'),
    });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    const result = await store.submitEvidence('r1', '2026-12-23', '01:26', IMAGE);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('NETWORK');
    expect(store.getState()).toMatchObject({ phase: 'ready', sync: 'offline' });
  });

  it('交凭证时邀请函失效：送回邀请页', async () => {
    const { gateway } = makeGateway({
      submitEvidence: async () => fail('UNAUTHORIZED', '失效'),
    });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    const result = await store.submitEvidence('r1', '2026-12-23', '01:26', IMAGE);
    expect(result.ok).toBe(false);
    expect(store.getState()).toMatchObject({ phase: 'invite', token: null, snapshot: null });
  });

  it('撤回凭证成功更新快照；409 冲突会先刷新再提示重试', async () => {
    const next = snapshotWith({ rev: 8, data: makeLedger() });
    let rejectConflict = true;
    const refreshed = snapshotWith({ rev: 7, data: validData() });
    const { gateway, calls } = makeGateway({
      deleteEvidence: async () =>
        rejectConflict
          ? fail('CONFLICT', '对方刚更新了')
          : ok(next),
      getState: async () => ok(refreshed),
    });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'owen' });
    await store.bootstrap();
    const conflict = await store.deleteEvidence('2026-12-22');
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) {
      expect(conflict.error.code).toBe('CONFLICT');
      expect(conflict.error.message).toContain('已经刷新');
    }
    expect(store.getState().snapshot?.rev).toBe(7);

    rejectConflict = false;
    const result = await store.deleteEvidence('2026-12-22');
    expect(result.ok).toBe(true);
    expect(store.getState().snapshot?.rev).toBe(8);
    const deleteCalls = calls.filter((call) => call.method === 'deleteEvidence');
    expect(deleteCalls[1].args[1]).toEqual({ playerId: 'owen', nightDate: '2026-12-22', baseRev: 7 });
  });
});

describe('轮换邀请函与本地退出', () => {
  it('换邀请函成功：新 token 写入 session，旧 token 的缓存清空，后续请求使用新 token', async () => {
    const nextSnapshot = snapshotWith({ rev: 5 });
    const { gateway, calls } = makeGateway({
      rotateInvite: async () => ok({ token: TOKEN2, snapshot: nextSnapshot }),
      getState: async () => ok(snapshotWith({ rev: 6 })),
    });
    const { store, session, cache } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    const rotated = await store.rotateInvite();
    expect(rotated).toEqual({ ok: true, value: TOKEN2 });
    const rotateCall = calls.find((call) => call.method === 'rotateInvite');
    expect(rotateCall?.args).toEqual([TOKEN, 6, TOKEN2]);
    expect(session.data.token).toBe(TOKEN2);
    expect(session.data.pendingToken).toBeNull();
    expect(store.getState().token).toBe(TOKEN2);
    expect(cache.read(TOKEN)).toBeNull();
    expect(cache.read(TOKEN2)).toMatchObject({ rev: 5 });

    await store.refresh({ silent: true });
    expect(calls[calls.length - 1].args[0]).toBe(TOKEN2);
  });

  it('换邀请函遇到 409 会刷新并返回重试提示，不更换本地 token', async () => {
    const { gateway } = makeGateway({
      rotateInvite: async () => fail('CONFLICT', '更新了'),
      getState: async () => ok(snapshotWith({ rev: 9 })),
    });
    const { store, session } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    const rotated = await store.rotateInvite();
    expect(rotated.ok).toBe(false);
    if (!rotated.ok) expect(rotated.error.code).toBe('CONFLICT');
    expect(store.getState().token).toBe(TOKEN);
    expect(session.data.token).toBe(TOKEN);
    expect(store.getState().snapshot?.rev).toBe(9);
  });

  it('轮换响应丢了但服务端其实已提交：用预先落盘的 nextToken 探测并恢复，旧 token 不被清空', async () => {
    const nextSnapshot = snapshotWith({ rev: 7 });
    const { gateway, calls } = makeGateway({
      rotateInvite: async () => fail('NETWORK', '响应丢了'),
      getState: async (requestToken: string) =>
        requestToken === TOKEN2 ? ok(nextSnapshot) : ok(snapshotWith({ rev: 3 })),
    });
    const { store, session, cache } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    expect(store.getState()).toMatchObject({ phase: 'ready', sync: 'synced', snapshot: { rev: 3 } });
    const rotated = await store.rotateInvite();
    expect(rotated).toEqual({ ok: true, value: TOKEN2 });
    expect(calls.find((call) => call.method === 'rotateInvite')?.args).toEqual([TOKEN, 3, TOKEN2]);
    expect(calls.filter((call) => call.method === 'getState').map((call) => call.args[0])).toContain(TOKEN2);
    expect(store.getState()).toMatchObject({ token: TOKEN2, phase: 'ready', sync: 'synced', snapshot: { rev: 7 } });
    expect(session.data).toEqual({ token: TOKEN2, playerId: 'moyu', pendingToken: null });
    expect(cache.read(TOKEN2)).toMatchObject({ rev: 7 });
  });

  it('轮换请求与探测都断网：保留 pendingToken，旧 token 下次 401 时自动采用新 token 重载', async () => {
    let phase: 'offline' | 'switched' = 'offline';
    const { gateway } = makeGateway({
      rotateInvite: async () => fail('NETWORK', '响应丢了'),
      getState: async (requestToken: string) => {
        if (phase === 'offline') return fail('NETWORK', '还是断网');
        if (requestToken === TOKEN) return fail('UNAUTHORIZED', '旧邀请函已失效');
        return ok(snapshotWith({ rev: 8 }));
      },
    });
    const cache = new MemoryCache();
    cache.write(TOKEN, snapshotWith({ rev: 3 }));
    const { store, session } = makeStore({ gateway, token: TOKEN, playerId: 'moyu', cache });
    await store.bootstrap();
    expect(store.getState()).toMatchObject({ phase: 'ready', sync: 'offline', snapshot: { rev: 3 } });
    const rotated = await store.rotateInvite();
    expect(rotated.ok).toBe(false);
    expect(store.getState().token).toBe(TOKEN);
    expect(session.data).toMatchObject({ token: TOKEN, pendingToken: TOKEN2 });

    phase = 'switched';
    await store.refresh({ silent: true });
    await waitUntil(() => store.getState().token === TOKEN2 && store.getState().phase === 'ready', '采用 pendingToken 重载');
    expect(store.getState()).toMatchObject({ token: TOKEN2, phase: 'ready', snapshot: { rev: 8 } });
    expect(session.data).toEqual({ token: TOKEN2, playerId: 'moyu', pendingToken: null });
    expect(cache.read(TOKEN2)).toMatchObject({ rev: 8 });
  });

  it('多标签页：旧标签页的 401 不会清掉另一标签页刚轮换的新 token，而是换用新 token 继续', async () => {
    const fresh = snapshotWith({ rev: 11 });
    let rotatedAway = false;
    const { gateway } = makeGateway({
      getState: async (requestToken: string) => {
        if (requestToken === TOKEN2) return ok(fresh);
        return rotatedAway ? fail('UNAUTHORIZED', '旧邀请函已失效') : ok(snapshotWith({ rev: 5 }));
      },
    });
    const { store, session } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    await waitUntil(() => store.getState().phase === 'ready', '旧 token 初始加载');

    // 模拟另一个标签页已完成轮换并把新 session 写进 localStorage。
    rotatedAway = true;
    session.data = { token: TOKEN2, playerId: 'moyu', pendingToken: null };
    await store.refresh({ silent: true });
    await waitUntil(() => store.getState().token === TOKEN2 && store.getState().phase === 'ready', '旧标签页采用新 token');
    expect(store.getState()).toMatchObject({ token: TOKEN2, snapshot: { rev: 11 }, phase: 'ready' });
    expect(session.data.token).toBe(TOKEN2);
  });

  it('换邀请函期间旧 refresh 仍在途：新 token 启动独立请求，不会被旧请求的 CONFLICT 卡在 loading', async () => {
    let releaseOld!: (value: Result<RemoteSnapshot>) => void;
    const oldPending = new Promise<Result<RemoteSnapshot>>((resolve) => { releaseOld = resolve; });
    const fresh = snapshotWith({ rev: 12 });
    const { gateway } = makeGateway({
      getState: async (requestToken: string) => (requestToken === TOKEN2 ? ok(fresh) : oldPending),
    });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    const oldRefresh = store.refresh();
    const invited = await store.submitInvite(`https://moyuboy.github.io/after-one/#k=${TOKEN2}`);
    expect(invited.ok).toBe(true);
    expect(store.getState()).toMatchObject({ token: TOKEN2, phase: 'ready', snapshot: { rev: 12 } });
    releaseOld(ok(snapshotWith({ rev: 2 })));
    const oldResult = await oldRefresh;
    expect(oldResult.ok).toBe(false);
    expect(store.getState()).toMatchObject({ token: TOKEN2, snapshot: { rev: 12 }, phase: 'ready' });
  });

  it('获取凭证原图链接：成功透传；401 时回邀请页；不把图片写进缓存', async () => {
    const { gateway, calls } = makeGateway();
    const cache = new MemoryCache();
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu', cache });
    await store.bootstrap();
    const result = await store.getEvidenceUrl('ev-1');
    expect(result).toEqual({ ok: true, value: 'https://example.test/temp.jpg' });
    expect(calls.find((call) => call.method === 'getEvidenceUrl')?.args).toEqual([TOKEN, 'ev-1']);
    expect(JSON.stringify([...cache.entries.values()])).not.toContain('example.test');
  });

  it('退出本机清掉本机 token、缓存、座位与待定轮换；不影响云端', async () => {
    const { store, session, cache } = makeStore({ token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    cache.write(TOKEN, snapshotWith());
    store.signOutLocal();
    expect(store.getState()).toMatchObject({ phase: 'invite', token: null, snapshot: null, playerId: null });
    expect(session.data).toEqual({ token: null, playerId: null, pendingToken: null });
    expect(cache.entries.size).toBe(0);
  });
});

describe('写请求收到 ROUND（服务端已自动跨周）的恢复', () => {
  it('submitEvidence 收到 ROUND 后立即强制刷新到当前周快照并返回换周提示，不误判离线或普通重交', async () => {
    const latestData = makeLedger({
      activeRoundId: 'r2',
      rounds: [makeRound({ id: 'r1', number: 1, closedAt: '2026-12-27T10:00:00.000Z', startNight: '2026-12-20' }), makeRound({ id: 'r2', number: 2, startNight: '2026-12-27' })],
      records: [],
    });
    let gets = 0;
    const { gateway } = makeGateway({
      submitEvidence: async () => fail('ROUND', '已进入新的一周，请刷新后交到当前这一周'),
      getState: async () => {
        gets += 1;
        return ok(snapshotWith({ rev: 9, data: latestData }));
      },
    });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    const beforeGets = gets;

    const result = await store.submitEvidence('r1', '2026-12-23', '01:00', undefined);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('ROUND');
      expect(result.error.message).toContain('已进入新的一周，已刷新到当前周');
    }
    expect(gets).toBe(beforeGets + 1);
    expect(store.getState().snapshot?.rev).toBe(9);
    expect(store.getState().snapshot?.data.activeRoundId).toBe('r2');
    expect(store.getState().sync).toBe('synced');
  });

  it('强制刷新本身失败时不谎报已刷新，返回刷新结果错误并保留原快照', async () => {
    let online = true;
    const { gateway } = makeGateway({
      deleteEvidence: async () => fail('ROUND', '跨周'),
      getState: async () => online ? ok(snapshotWith({ rev: 4 })) : fail('NETWORK', '断网'),
    });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    online = false;
    const result = await store.deleteEvidence('2026-12-23');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('NETWORK');
    expect(store.getState().snapshot?.rev).toBe(4);
  });
});

describe('支线互动：乱序响应、冲突语义与服务端对时', () => {
  it('贴纸保存成功后，写入前发出的旧轮询回包不得覆盖状态、缓存或离线提示', async () => {
    const cache = new MemoryCache();
    const oldSnapshot = snapshotWith({ rev: 7 });
    const savedData = makeLedger({
      rounds: [makeRound({ id: 'r1', number: 1, play: { stickers: { moyu: 'wait-you' } } })],
    });
    const savedSnapshot = snapshotWith({ rev: 8, data: savedData });
    cache.write(TOKEN, oldSnapshot);
    let releaseOld!: (value: Result<RemoteSnapshot>) => void;
    const oldPending = new Promise<Result<RemoteSnapshot>>((resolve) => { releaseOld = resolve; });
    let reads = 0;
    const { gateway } = makeGateway({
      getState: async () => {
        reads += 1;
        return reads === 1 ? oldPending : ok(savedSnapshot);
      },
      play: async () => ok(savedSnapshot),
    });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu', cache });

    const oldRefresh = store.refresh({ silent: true });
    const saved = await store.setSticker('wait-you');
    expect(saved.ok).toBe(true);
    expect(store.getState()).toMatchObject({
      sync: 'synced',
      snapshot: { rev: 8, data: { rounds: [{ play: { stickers: { moyu: 'wait-you' } } }] } },
    });

    // 写成功后新的刷新不能复用写入前发出的旧请求。
    const newer = await store.refresh({ silent: true });
    expect(newer.ok).toBe(true);
    expect(reads).toBe(2);
    releaseOld(ok(oldSnapshot));
    const stale = await oldRefresh;
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.message).toContain('旧快照已忽略');
    expect(store.getState().snapshot?.rev).toBe(8);
    expect(store.getState().snapshot?.data.rounds[0].play?.stickers?.moyu).toBe('wait-you');
    expect(cache.read(TOKEN)).toMatchObject({ rev: 8 });
  });

  it('写入前发出的旧轮询晚到且断网，不得把已同步的新快照标成离线', async () => {
    const cache = new MemoryCache();
    cache.write(TOKEN, snapshotWith({ rev: 7 }));
    let releaseOld!: (value: Result<RemoteSnapshot>) => void;
    const oldPending = new Promise<Result<RemoteSnapshot>>((resolve) => { releaseOld = resolve; });
    const savedSnapshot = snapshotWith({
      rev: 8,
      data: makeLedger({ rounds: [makeRound({ id: 'r1', number: 1, play: { goals: { moyu: 'full-week' } } })] }),
    });
    const { gateway } = makeGateway({
      getState: async () => oldPending,
      play: async () => ok(savedSnapshot),
    });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu', cache });
    const oldRefresh = store.refresh({ silent: true });
    expect((await store.setGoal('full-week')).ok).toBe(true);
    releaseOld(fail('NETWORK', '旧请求断网'));
    expect((await oldRefresh).ok).toBe(false);
    expect(store.getState()).toMatchObject({ sync: 'synced', snapshot: { rev: 8 } });
    expect(cache.read(TOKEN)).toMatchObject({ rev: 8 });
  });

  it('刷新后看到自己已封票：改押返回明确封票说明，不再让用户徒劳重试', async () => {
    const original = snapshotWith({ rev: 3 });
    const sealed = snapshotWith({
      rev: 4,
      data: makeLedger({ rounds: [makeRound({ id: 'r1', number: 1, play: { predictions: { moyu: 'moyu' } } })] }),
    });
    let initial = true;
    const { gateway } = makeGateway({
      getState: async () => ok(initial ? original : sealed),
      play: async () => fail('CONFLICT', '本周预言已经封票，不能再改了；周末封账后揭晓。'),
    });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    initial = false;
    const changed = await store.setPrediction('owen');
    expect(changed.ok).toBe(false);
    if (!changed.ok) {
      expect(changed.error.message).toContain('已经封票');
      expect(changed.error.message).not.toContain('请再点一次');
    }
    expect(store.getState().snapshot?.rev).toBe(4);
    expect(store.getState().snapshot?.data.rounds[0].play?.predictions?.moyu).toBe('moyu');
  });

  it('普通版本冲突刷新后仍提示重试；服务端时间只用于校准，不写入离线缓存', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-25T09:59:50.000Z'));
    try {
      let initial = true;
      const refreshed = snapshotWith({ rev: 5, serverNow: '2026-12-25T10:00:00.000Z' });
      const { gateway } = makeGateway({
        getState: async () => ok(initial ? snapshotWith({ rev: 3 }) : refreshed),
        play: async () => fail('CONFLICT', '账本刚被对方更新过，请刷新后再试。'),
      });
      const cache = new MemoryCache();
      const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu', cache });
      await store.bootstrap();
      initial = false;
      const changed = await store.setPrediction('moyu');
      expect(changed.ok).toBe(false);
      if (!changed.ok) expect(changed.error.message).toContain('请再点一次');
      expect(store.getState()).toMatchObject({ snapshot: { rev: 5 }, serverOffsetMs: 10_000 });
      expect(cache.read(TOKEN)).toMatchObject({ rev: 5 });
      expect(cache.read(TOKEN)).not.toHaveProperty('serverNow');
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('畸形 serverNow 不污染已有快照、缓存或校准值', async () => {
    const cache = new MemoryCache();
    const cached = snapshotWith({ rev: 3 });
    cache.write(TOKEN, cached);
    const { gateway } = makeGateway({
      getState: async () => ok(snapshotWith({ rev: 4, serverNow: '0' })),
    });
    const { store } = makeStore({ gateway, token: TOKEN, cache });
    expect((await store.bootstrap()).ok).toBe(false);
    expect(store.getState()).toMatchObject({ sync: 'offline', serverOffsetMs: 0, snapshot: { rev: 3 } });
    expect(cache.read(TOKEN)).toMatchObject({ rev: 3 });
  });
});

describe('缓存容错', () => {
  it('损坏或版本过高的缓存被忽略，回到 loading 等网络，而不是崩掉', () => {
    const cache = new MemoryCache();
    cache.entries.set(TOKEN, { rev: 2, updatedAt: 'x', data: { schemaVersion: 99 } });
    const { store } = makeStore({ token: TOKEN, cache });
    expect(store.getState()).toMatchObject({ phase: 'loading', snapshot: null });
  });

  it('缓存数据必须通过同一套 schema 校验', () => {
    const cache = new MemoryCache();
    const invalid = clone(snapshotWith().data) as any;
    invalid.activeRoundId = 'ghost';
    cache.entries.set(TOKEN, { rev: 2, updatedAt: '2026-12-24T00:00:00.000Z', data: invalid });
    const { store } = makeStore({ token: TOKEN, cache });
    expect(store.getState().phase).toBe('loading');
    expect(parseLedgerDocument(invalid).ok).toBe(false);
  });
});

describe('可选截图：提交只含时间的记录', () => {
  it('submitEvidence 不传 image 时仍调用网关并接受 evidence=null 的新快照', async () => {
    let received: EvidenceUpload | undefined;
    const noPhotoData = makeLedger({
      records: [makeRecord({
        id: 'rec-no-photo',
        roundId: 'r1',
        playerId: 'moyu',
        nightDate: '2026-12-23',
        sleptAt: '2026-12-24T00:40',
        evidence: null,
      })],
    });
    const next = snapshotWith({ rev: 4, data: noPhotoData });
    const gateway: LedgerGateway = {
      ...makeGateway({ submitEvidence: async (_token, input) => {
        received = input;
        return ok(next);
      } }).gateway,
    };
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();

    const result = await store.submitEvidence('r1', '2026-12-23', '00:40', undefined);
    expect(result.ok).toBe(true);
    expect(received).toMatchObject({
      roundId: 'r1',
      playerId: 'moyu',
      nightDate: '2026-12-23',
      clock: '00:40',
    });
    expect(received?.image).toBeUndefined();
    expect(store.getState()).toMatchObject({
      snapshot: { rev: 4, data: { records: [{ evidence: null, sleptAt: '2026-12-24T00:40' }] } },
    });
  });
});

describe('轮换恢复与 pendingToken 保护', () => {
  it('首次已提交 T2 但响应/探测断网，再次调用会先探测并恢复 T2 而非邀请页', async () => {
    let serverToken = TOKEN;
    let rev = 3;
    let networkDown = false;
    let generated = 0;
    const rotateCalls: Array<[string, number, string]> = [];
    const { gateway } = makeGateway({
      getState: async (requestToken: string) => {
        if (networkDown) return fail('NETWORK', '断网');
        return requestToken === serverToken ? ok(snapshotWith({ rev })) : fail('UNAUTHORIZED', '邀请函失效');
      },
      rotateInvite: async (requestToken: string, baseRev: number, nextToken: string) => {
        rotateCalls.push([requestToken, baseRev, nextToken]);
        if (requestToken !== serverToken) return fail('UNAUTHORIZED', '邀请函失效');
        if (baseRev !== rev) return fail('CONFLICT', '版本冲突');
        serverToken = nextToken;
        rev += 1;
        return fail('NETWORK', '响应丢了');
      },
    });
    const { store, session, cache } = makeStore({
      gateway,
      token: TOKEN,
      playerId: 'moyu',
      generateToken: () => {
        generated += 1;
        return generated === 1 ? TOKEN2 : TOKEN3;
      },
    });
    await store.bootstrap();
    expect(store.getState().snapshot?.rev).toBe(3);

    networkDown = true;
    const first = await store.rotateInvite();
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.error.code).toBe('NETWORK');
    expect(rotateCalls).toHaveLength(1);
    expect(rotateCalls[0]).toEqual([TOKEN, 3, TOKEN2]);
    expect(serverToken).toBe(TOKEN2);
    expect(session.data).toMatchObject({ token: TOKEN, pendingToken: TOKEN2 });

    networkDown = false;
    const recovered = await store.rotateInvite();
    expect(recovered).toEqual({ ok: true, value: TOKEN2 });
    expect(rotateCalls).toHaveLength(1);
    expect(generated).toBe(1);
    expect(store.getState()).toMatchObject({
      token: TOKEN2,
      phase: 'ready',
      sync: 'synced',
      snapshot: { rev: 4 },
    });
    expect(session.data).toEqual({ token: TOKEN2, playerId: 'moyu', pendingToken: null });
    expect(cache.read(TOKEN2)).toMatchObject({ rev: 4 });
    expect(cache.read(TOKEN)).toBeNull();
  });

  it('旧 pending 被服务端确认失效后才生成并提交新 token', async () => {
    let serverToken = TOKEN;
    let rev = 3;
    let networkDown = false;
    let firstRotateRequest = true;
    let generated = 0;
    const events: string[] = [];
    const rotateCalls: Array<{ token: string; baseRev: number; nextToken: string }> = [];
    const { gateway } = makeGateway({
      getState: async (requestToken: string) => {
        events.push(requestToken === TOKEN2 ? 'probe-pending' : 'get');
        if (networkDown) return fail('NETWORK', '断网');
        return requestToken === serverToken ? ok(snapshotWith({ rev })) : fail('UNAUTHORIZED', '邀请函失效');
      },
      rotateInvite: async (requestToken: string, baseRev: number, nextToken: string) => {
        events.push('rotate');
        rotateCalls.push({ token: requestToken, baseRev, nextToken });
        if (requestToken !== serverToken) return fail('UNAUTHORIZED', '邀请函失效');
        if (baseRev !== rev) return fail('CONFLICT', '版本冲突');
        if (firstRotateRequest) {
          firstRotateRequest = false;
          networkDown = true; // 请求没有提交，响应也丢了
          return fail('NETWORK', '响应丢了');
        }
        serverToken = nextToken;
        rev += 1;
        return ok({ token: nextToken, snapshot: snapshotWith({ rev }) });
      },
    });
    const { store, session } = makeStore({
      gateway,
      token: TOKEN,
      playerId: 'moyu',
      generateToken: () => {
        events.push('generate');
        generated += 1;
        return generated === 1 ? TOKEN2 : TOKEN3;
      },
    });
    await store.bootstrap();

    const first = await store.rotateInvite();
    expect(first.ok).toBe(false);
    expect(serverToken).toBe(TOKEN);
    expect(session.data).toMatchObject({ token: TOKEN, pendingToken: TOKEN2 });

    networkDown = false;
    const mark = events.length;
    const second = await store.rotateInvite();
    expect(second).toEqual({ ok: true, value: TOKEN3 });
    expect(events.slice(mark, mark + 3)).toEqual(['probe-pending', 'generate', 'rotate']);
    expect(generated).toBe(2);
    expect(rotateCalls).toHaveLength(2);
    expect(rotateCalls[1]).toEqual({ token: TOKEN, baseRev: 3, nextToken: TOKEN3 });
    expect(store.getState()).toMatchObject({ token: TOKEN3, phase: 'ready', snapshot: { rev: 4 } });
    expect(session.data).toEqual({ token: TOKEN3, playerId: 'moyu', pendingToken: null });
  });

  it('同一时刻重复调用换邀请函只发起一次轮换', async () => {
    let releaseRotate!: (value: Result<{ token: string; snapshot: RemoteSnapshot }>) => void;
    const pendingRotate = new Promise<Result<{ token: string; snapshot: RemoteSnapshot }>>((resolve) => {
      releaseRotate = resolve;
    });
    const { gateway, calls } = makeGateway({
      rotateInvite: async () => pendingRotate,
    });
    const { store, session } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();

    const first = store.rotateInvite();
    const second = store.rotateInvite();
    expect(calls.filter((call) => call.method === 'rotateInvite')).toHaveLength(1);
    releaseRotate(ok({ token: TOKEN2, snapshot: snapshotWith({ rev: 4 }) }));
    await expect(first).resolves.toEqual({ ok: true, value: TOKEN2 });
    await expect(second).resolves.toEqual({ ok: true, value: TOKEN2 });
    expect(calls.filter((call) => call.method === 'rotateInvite')).toHaveLength(1);
    expect(store.getState()).toMatchObject({ token: TOKEN2, phase: 'ready', snapshot: { rev: 4 } });
    expect(session.data).toEqual({ token: TOKEN2, playerId: 'moyu', pendingToken: null });
  });

  it('采用另一标签页写入的新 token 时保留其名下 pendingToken，后续 401 可继续恢复', async () => {
    const { gateway } = makeGateway({
      getState: async (requestToken: string) => {
        if (requestToken === TOKEN3) return ok(snapshotWith({ rev: 8 }));
        return fail('UNAUTHORIZED', '邀请函失效');
      },
    });
    const session = new MemorySession({ token: TOKEN, playerId: 'moyu', pendingToken: null });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu', session });
    // 另一个标签页已完成 T1→T2，又开始 T2→T3 并先把 pending 落盘。
    session.data = { token: TOKEN2, playerId: 'moyu', pendingToken: TOKEN3 };

    const first = await store.refresh({ silent: true });
    expect(first.ok).toBe(false);
    await waitUntil(
      () => store.getState().token === TOKEN3 && store.getState().phase === 'ready',
      '采用 T2 后再采用 T3',
    );
    expect(store.getState()).toMatchObject({ token: TOKEN3, snapshot: { rev: 8 } });
    expect(session.data).toEqual({ token: TOKEN3, playerId: 'moyu', pendingToken: null });
  });

  it('落盘 pending 被旧标签页覆盖时，旧 token 401 仍用内存 pendingToken 恢复', async () => {
    let serverToken = TOKEN;
    let networkDown = false;
    const { gateway } = makeGateway({
      getState: async (requestToken: string) => {
        if (networkDown) return fail('NETWORK', '断网');
        return requestToken === serverToken
          ? ok(snapshotWith({ rev: requestToken === TOKEN2 ? 5 : 3 }))
          : fail('UNAUTHORIZED', '邀请函失效');
      },
      rotateInvite: async (requestToken: string, _baseRev: number, nextToken: string) => {
        if (requestToken !== serverToken) return fail('UNAUTHORIZED', '邀请函失效');
        serverToken = nextToken;
        return fail('NETWORK', '响应丢了');
      },
    });
    const { store, session } = makeStore({
      gateway,
      token: TOKEN,
      playerId: 'moyu',
      generateToken: () => TOKEN2,
    });
    await store.bootstrap();

    networkDown = true;
    const failed = await store.rotateInvite();
    expect(failed.ok).toBe(false);
    expect(serverToken).toBe(TOKEN2);
    expect(session.data).toMatchObject({ token: TOKEN, pendingToken: TOKEN2 });

    // 另一标签页仍拿着旧的 pending=null 换座位（或写入因配额失败），pending 落盘丢失。
    session.externalWrite({ token: TOKEN, playerId: 'owen', pendingToken: null });
    expect(store.getState().playerId).toBe('owen');
    expect(session.data.pendingToken).toBeNull();

    networkDown = false;
    await store.refresh({ silent: true });
    await waitUntil(
      () => store.getState().token === TOKEN2 && store.getState().phase === 'ready',
      '旧 401 用内存 pending 恢复',
    );
    expect(store.getState()).toMatchObject({
      token: TOKEN2,
      snapshot: { rev: 5 },
      playerId: 'owen',
      phase: 'ready',
    });
    expect(session.data).toEqual({ token: TOKEN2, playerId: 'owen', pendingToken: null });
  });
});

describe('多标签页共享会话（storage 事件）', () => {
  it('另一标签页退出本机：本标签页立即离席、清掉快照与缓存，不把 token 写回去', async () => {
    const { store, session, cache } = makeStore({ token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    expect(cache.read(TOKEN)).toBeTruthy();

    session.externalWrite({ token: null, playerId: null, pendingToken: null });
    expect(store.getState()).toMatchObject({
      phase: 'invite',
      token: null,
      playerId: null,
      snapshot: null,
      sync: 'idle',
    });
    expect(cache.read(TOKEN)).toBeNull();
    expect(session.data).toEqual({ token: null, playerId: null, pendingToken: null });
  });

  it('另一标签页轮换或重新入座：本标签页立即切到新 token 并读取最新快照', async () => {
    const fresh = snapshotWith({ rev: 11 });
    const { gateway, calls } = makeGateway({
      getState: async (requestToken: string) =>
        requestToken === TOKEN2 ? ok(fresh) : ok(snapshotWith({ rev: 3 })),
    });
    const { store, session } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();

    session.externalWrite({ token: TOKEN2, playerId: 'owen', pendingToken: null });
    expect(store.getState()).toMatchObject({
      token: TOKEN2,
      playerId: 'owen',
      phase: 'loading',
      snapshot: null,
    });
    await waitUntil(
      () => store.getState().token === TOKEN2 && store.getState().phase === 'ready',
      'storage 事件后切换新 token',
    );
    expect(store.getState()).toMatchObject({
      token: TOKEN2,
      playerId: 'owen',
      phase: 'ready',
      snapshot: { rev: 11 },
    });
    expect(calls.filter((call) => call.method === 'getState').at(-1)?.args[0]).toBe(TOKEN2);
  });

  it('另一标签页写下的 pendingToken 会被保留，本标签页换座位时不会覆盖掉', async () => {
    const { store, session } = makeStore({ token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();

    session.externalWrite({ token: TOKEN, playerId: 'moyu', pendingToken: TOKEN2 });
    store.setPlayerId('owen');
    expect(session.data).toEqual({ token: TOKEN, playerId: 'owen', pendingToken: TOKEN2 });
  });
});

describe('快照版本单调保护', () => {
  it('迟到写 rev9 在已接受 poll rev10 后返回成功且不回退状态、缓存或 epoch', async () => {
    let reads = 0;
    let releaseWrite!: (value: Result<RemoteSnapshot>) => void;
    const writePending = new Promise<Result<RemoteSnapshot>>((resolve) => {
      releaseWrite = resolve;
    });
    const pollData = makeLedger({
      rounds: [makeRound({ id: 'r1', number: 1, play: { stickers: { moyu: 'let-you' } } })],
    });
    const staleWriteData = makeLedger({
      rounds: [makeRound({ id: 'r1', number: 1, play: { stickers: { moyu: 'wait-you' } } })],
    });
    const { gateway } = makeGateway({
      getState: async () => {
        reads += 1;
        return reads === 1 ? ok(snapshotWith({ rev: 3 })) : ok(snapshotWith({ rev: 10, data: pollData }));
      },
      play: async () => writePending,
    });
    const { store, cache } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    const write = store.setSticker('wait-you');
    const polled = await store.refresh({ silent: true });
    expect(polled.ok).toBe(true);
    expect(store.getState().snapshot?.rev).toBe(10);

    releaseWrite(ok(snapshotWith({ rev: 9, data: staleWriteData })));
    const writeResult = await write;
    expect(writeResult).toEqual({ ok: true, value: undefined });
    expect(store.getState()).toMatchObject({ snapshot: { rev: 10 }, phase: 'ready', sync: 'synced' });
    expect(store.getState().snapshot?.data.rounds[0].play?.stickers?.moyu).toBe('let-you');
    expect(cache.read(TOKEN)).toMatchObject({ rev: 10 });
    expect(reads).toBe(2);
  });

  it('迟到旧写不得作废已发出的合法读回包，rev12 轮询仍能落地', async () => {
    let reads = 0;
    let releaseWrite!: (value: Result<RemoteSnapshot>) => void;
    let releaseRead!: (value: Result<RemoteSnapshot>) => void;
    const writePending = new Promise<Result<RemoteSnapshot>>((resolve) => {
      releaseWrite = resolve;
    });
    const { gateway } = makeGateway({
      getState: async () => {
        reads += 1;
        if (reads === 1) return ok(snapshotWith({ rev: 3 }));
        if (reads === 2) return ok(snapshotWith({ rev: 10 }));
        return new Promise<Result<RemoteSnapshot>>((resolve) => {
          releaseRead = resolve;
        });
      },
      play: async () => writePending,
    });
    const { store, cache } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    const write = store.setSticker('wait-you');
    expect((await store.refresh({ silent: true })).ok).toBe(true);
    const freshPoll = store.refresh({ silent: true });
    await waitUntil(() => typeof releaseRead === 'function', 'rev12 读取在途');

    releaseWrite(ok(snapshotWith({ rev: 9 })));
    const writeResult = await write;
    expect(writeResult).toEqual({ ok: true, value: undefined });
    expect(store.getState().snapshot?.rev).toBe(10);

    releaseRead(ok(snapshotWith({ rev: 12 })));
    const fresh = await freshPoll;
    expect(fresh.ok).toBe(true);
    expect(store.getState()).toMatchObject({ snapshot: { rev: 12 }, phase: 'ready', sync: 'synced' });
    expect(cache.read(TOKEN)).toMatchObject({ rev: 12 });
  });

  it('旧读 rev9 在已接受 rev10 后仍按冲突丢弃，不覆盖状态与缓存', async () => {
    let reads = 0;
    const { gateway } = makeGateway({
      getState: async () => {
        reads += 1;
        return reads === 1 ? ok(snapshotWith({ rev: 10 })) : ok(snapshotWith({ rev: 9 }));
      },
    });
    const { store, cache } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    const stale = await store.refresh({ silent: true });
    expect(stale.ok).toBe(false);
    if (!stale.ok) {
      expect(stale.error.code).toBe('CONFLICT');
      expect(stale.error.message).toContain('旧快照已忽略');
    }
    expect(store.getState().snapshot?.rev).toBe(10);
    expect(cache.read(TOKEN)).toMatchObject({ rev: 10 });
  });

  it('轮换到新 token 时，较低 rev 的新快照不会被旧 token 的 rev 拦截', async () => {
    const oldData = makeLedger({
      rounds: [makeRound({ id: 'r1', number: 1, play: { stickers: { moyu: 'let-you' } } })],
    });
    const { gateway } = makeGateway({
      getState: async () => ok(snapshotWith({ rev: 10, data: oldData })),
      rotateInvite: async (_token, _baseRev, nextToken) =>
        ok({ token: nextToken, snapshot: snapshotWith({ rev: 2 }) }),
    });
    const { store, session, cache } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();

    const result = await store.rotateInvite();
    expect(result).toEqual({ ok: true, value: TOKEN2 });
    expect(store.getState()).toMatchObject({ token: TOKEN2, phase: 'ready', sync: 'synced', snapshot: { rev: 2 } });
    expect(cache.read(TOKEN2)).toMatchObject({ rev: 2 });
    expect(cache.read(TOKEN)).toBeNull();
    expect(session.data).toEqual({ token: TOKEN2, playerId: 'moyu', pendingToken: null });
  });
});

describe('强制刷新与 CAS 409', () => {
  it('force 刷新跳过在途旧轮询，旧 GET 先返回也不能污染状态或阻塞新响应', async () => {
    let reads = 0;
    let releaseOld!: (value: Result<RemoteSnapshot>) => void;
    let releaseFresh!: (value: Result<RemoteSnapshot>) => void;
    const { gateway } = makeGateway({
      getState: async () => {
        reads += 1;
        if (reads === 1) return ok(snapshotWith({ rev: 3 }));
        if (reads === 2) {
          return new Promise<Result<RemoteSnapshot>>((resolve) => {
            releaseOld = resolve;
          });
        }
        return new Promise<Result<RemoteSnapshot>>((resolve) => {
          releaseFresh = resolve;
        });
      },
    });
    const { store, cache } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();

    const oldPoll = store.refresh({ silent: true });
    await waitUntil(() => typeof releaseOld === 'function', '旧轮询入网');
    const forced = store.refresh({ silent: true, force: true });
    await waitUntil(() => typeof releaseFresh === 'function', '强制刷新入网');
    expect(reads).toBe(3);

    releaseOld(ok(snapshotWith({ rev: 4 })));
    const oldResult = await oldPoll;
    expect(oldResult.ok).toBe(false);
    if (!oldResult.ok) expect(oldResult.error.code).toBe('CONFLICT');
    expect(store.getState().snapshot?.rev).toBe(3);

    releaseFresh(ok(snapshotWith({ rev: 5 })));
    const freshResult = await forced;
    expect(freshResult.ok).toBe(true);
    expect(store.getState()).toMatchObject({ snapshot: { rev: 5 }, phase: 'ready', sync: 'synced' });
    expect(cache.read(TOKEN)).toMatchObject({ rev: 5 });
  });

  it('预言 409 后强制新 GET：不等旧轮询，直接看到封票并给出封票提示', async () => {
    let reads = 0;
    let releaseOld!: (value: Result<RemoteSnapshot>) => void;
    const sealedData = makeLedger({
      rounds: [makeRound({ id: 'r1', number: 1, play: { predictions: { moyu: 'moyu' } } })],
    });
    const sealed = snapshotWith({ rev: 4, data: sealedData });
    const { gateway, calls } = makeGateway({
      getState: async () => {
        reads += 1;
        if (reads === 1) return ok(snapshotWith({ rev: 3 }));
        if (reads === 2) {
          return new Promise<Result<RemoteSnapshot>>((resolve) => {
            releaseOld = resolve;
          });
        }
        return ok(sealed);
      },
      play: async () => fail('CONFLICT', '账本刚被对方更新过，请刷新后再试。'),
    });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    const oldPoll = store.refresh({ silent: true });
    await waitUntil(() => typeof releaseOld === 'function', '旧轮询入网');

    const changed = await store.setPrediction('owen');
    expect(reads).toBe(3);
    expect(changed.ok).toBe(false);
    if (!changed.ok) {
      expect(changed.error.code).toBe('CONFLICT');
      expect(changed.error.message).toContain('已经封票');
      expect(changed.error.message).not.toContain('请再点一次');
    }
    expect(store.getState()).toMatchObject({ snapshot: { rev: 4 } });
    expect(store.getState().snapshot?.data.rounds[0].play?.predictions?.moyu).toBe('moyu');

    releaseOld(ok(snapshotWith({ rev: 3 })));
    const oldResult = await oldPoll;
    expect(oldResult.ok).toBe(false);
    expect(store.getState().snapshot?.rev).toBe(4);
    expect(calls.filter((call) => call.method === 'getState')).toHaveLength(3);
  });

  it('普通互动 409 仍以新 baseRev 让用户重试一次成功', async () => {
    let reads = 0;
    let playCalls = 0;
    const { gateway, calls } = makeGateway({
      getState: async () => {
        reads += 1;
        return ok(snapshotWith({ rev: reads === 1 ? 3 : 4 }));
      },
      play: async () => {
        playCalls += 1;
        if (playCalls === 1) return fail('CONFLICT', '账本刚被对方更新过，请刷新后再试。');
        return ok(snapshotWith({ rev: 5 }));
      },
    });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();

    const first = await store.setSticker('wait-you');
    expect(first.ok).toBe(false);
    if (!first.ok) {
      expect(first.error.code).toBe('CONFLICT');
      expect(first.error.message).toContain('请再点一次');
    }
    expect(store.getState().snapshot?.rev).toBe(4);
    expect(reads).toBe(2);

    const second = await store.setSticker('wait-you');
    expect(second.ok).toBe(true);
    expect(store.getState().snapshot?.rev).toBe(5);
    const plays = calls.filter((call) => call.method === 'play');
    expect(plays).toHaveLength(2);
    expect(plays[0].args[1]).toMatchObject({ baseRev: 3, action: 'sticker', sticker: 'wait-you' });
    expect(plays[1].args[1]).toMatchObject({ baseRev: 4, action: 'sticker', sticker: 'wait-you' });
  });

  it('换邀请函 409 在旧轮询在途时仍发起新鲜读取，旧回包不覆盖新快照', async () => {
    let reads = 0;
    let releaseOld!: (value: Result<RemoteSnapshot>) => void;
    const { gateway } = makeGateway({
      getState: async () => {
        reads += 1;
        if (reads === 1) return ok(snapshotWith({ rev: 3 }));
        if (reads === 2) {
          return new Promise<Result<RemoteSnapshot>>((resolve) => {
            releaseOld = resolve;
          });
        }
        return ok(snapshotWith({ rev: 9 }));
      },
      rotateInvite: async () => fail('CONFLICT', '账本刚被对方更新过，请刷新后再试。'),
    });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();
    const oldPoll = store.refresh({ silent: true });
    await waitUntil(() => typeof releaseOld === 'function', '旧轮询入网');

    const rotated = await store.rotateInvite();
    expect(reads).toBe(3);
    expect(rotated.ok).toBe(false);
    if (!rotated.ok) {
      expect(rotated.error.code).toBe('CONFLICT');
      expect(rotated.error.message).toContain('请再换一次邀请函');
    }
    expect(store.getState()).toMatchObject({ token: TOKEN, snapshot: { rev: 9 } });

    releaseOld(ok(snapshotWith({ rev: 4 })));
    const oldResult = await oldPoll;
    expect(oldResult.ok).toBe(false);
    expect(store.getState().snapshot?.rev).toBe(9);
  });
});

describe('周末补交遗漏：submitEvidence 无图/有图在状态层都走同一路径', () => {
  it('周末封账期补交：无图与有图提交都被接受，新记录进入快照并从未交列表移除', async () => {
    const round = makeRound({ id: 'r1', number: 1, startNight: '2026-12-20' });
    const initialData = makeLedger({ rounds: [round], activeRoundId: 'r1', records: [] });
    const noPhotoData = makeLedger({
      rounds: [round],
      activeRoundId: 'r1',
      records: [
        makeRecord({
          id: 'backfill-no-photo',
          roundId: 'r1',
          playerId: 'moyu',
          nightDate: '2026-12-21',
          sleptAt: '2026-12-21T23:30',
          evidence: null,
        }),
      ],
    });
    const withPhotoData = makeLedger({
      rounds: [round],
      activeRoundId: 'r1',
      records: [
        ...noPhotoData.records,
        makeRecord({
          id: 'backfill-with-photo',
          roundId: 'r1',
          playerId: 'moyu',
          nightDate: '2026-12-22',
          sleptAt: '2026-12-23T00:40',
        }),
      ],
    });
    const received: EvidenceUpload[] = [];
    let call = 0;
    const { gateway, calls } = makeGateway({
      getState: async () => ok(snapshotWith({ rev: 3, data: initialData })),
      submitEvidence: async (_token, input) => {
        received.push(input);
        call += 1;
        return ok(snapshotWith({
          rev: 3 + call,
          data: call === 1 ? noPhotoData : withPhotoData,
        }));
      },
    });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();

    // 周末封账期（2026-12-26 周六）本人漏了 5 个比拼夜。
    const before = selectMissedNights(store.getState().snapshot!.data, round, 'moyu');
    expect(before).toEqual(['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']);

    const noPhoto = await store.submitEvidence('r1', '2026-12-21', '23:30', undefined);
    expect(noPhoto.ok).toBe(true);
    expect(received[0]).toMatchObject({
      roundId: 'r1',
      playerId: 'moyu',
      nightDate: '2026-12-21',
      clock: '23:30',
    });
    expect(received[0].image).toBeUndefined();
    expect(store.getState().snapshot?.rev).toBe(4);
    expect(selectMissedNights(store.getState().snapshot!.data, round, 'moyu')).toEqual([
      '2026-12-20',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
    ]);
    const newRecord = store.getState().snapshot?.data.records.find((r) => r.id === 'backfill-no-photo');
    expect(newRecord).toMatchObject({ evidence: null, sleptAt: '2026-12-21T23:30' });

    const withPhoto = await store.submitEvidence('r1', '2026-12-22', '00:40', IMAGE);
    expect(withPhoto.ok).toBe(true);
    expect(received[1]).toMatchObject({
      roundId: 'r1',
      playerId: 'moyu',
      nightDate: '2026-12-22',
      clock: '00:40',
      image: IMAGE,
    });
    expect(store.getState().snapshot?.rev).toBe(5);
    expect(store.getState().snapshot?.data.records).toHaveLength(2);
    expect(selectMissedNights(store.getState().snapshot!.data, round, 'moyu')).toEqual([
      '2026-12-20',
      '2026-12-23',
      '2026-12-24',
    ]);
    expect(calls.filter((item) => item.method === 'submitEvidence')).toHaveLength(2);
  });
});

describe('请客记录：saveMealDetails', () => {
  const details: MealDetailsInput = { restaurant: '海底捞（万象城店）', dinedAt: '2026-12-25T19:30' };

  it('走 gateway.play 的 dine 动作：带当前身份、指定 roundId、原样透传 restaurant/dinedAt 与 baseRev，成功后写回快照', async () => {
    const next = snapshotWith({ rev: 4 });
    const { gateway, calls } = makeGateway({ play: async () => ok(next) });
    const { store, cache } = makeStore({ gateway, token: TOKEN, playerId: 'owen' });
    await store.bootstrap();

    const result = await store.saveMealDetails('r1', details);
    expect(result.ok).toBe(true);
    const playCall = calls.find((item) => item.method === 'play');
    expect(playCall?.args).toEqual([
      TOKEN,
      {
        action: 'dine',
        playerId: 'owen',
        roundId: 'r1',
        baseRev: 3,
        restaurant: '海底捞（万象城店）',
        dinedAt: '2026-12-25T19:30',
      },
    ]);
    expect(store.getState()).toMatchObject({
      phase: 'ready',
      sync: 'synced',
      snapshot: { rev: 4 },
    });
    expect(cache.read(TOKEN)).toMatchObject({ rev: 4 });
  });

  it('roundId 使用调用方传入值（历史周也可指定），dinedAt/restaurant 原样透传不转换', async () => {
    const next = snapshotWith({ rev: 4 });
    const { gateway, calls } = makeGateway({ play: async () => ok(next) });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();

    const raw: MealDetailsInput = { restaurant: '  烧烤  ', dinedAt: '2026-12-20T00:05' };
    const result = await store.saveMealDetails('r-old', raw);
    expect(result.ok).toBe(true);
    const playCall = calls.find((item) => item.method === 'play');
    expect(playCall?.args[1]).toMatchObject({
      action: 'dine',
      roundId: 'r-old',
      baseRev: 3,
      restaurant: '  烧烤  ',
      dinedAt: '2026-12-20T00:05',
    });
  });

  it('没有邀请函/快照时返回 UNAUTHORIZED，没认领座位时返回 VALIDATION，均不调用网关', async () => {
    const noToken = makeStore({});
    const first = await noToken.store.saveMealDetails('r1', details);
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.error.code).toBe('UNAUTHORIZED');
    expect(noToken.calls).toHaveLength(0);

    const noPlayer = makeStore({ token: TOKEN, playerId: null });
    await noPlayer.store.bootstrap();
    const second = await noPlayer.store.saveMealDetails('r1', details);
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.error.code).toBe('VALIDATION');
      expect(second.error.message).toContain('认领座位');
    }
    expect(noPlayer.calls.filter((item) => item.method === 'play')).toHaveLength(0);
  });

  it('遇 409 CONFLICT：先强制刷新到最新 rev 再返回冲突提示，可重新提交', async () => {
    let reads = 0;
    let playCalls = 0;
    const { gateway, calls } = makeGateway({
      getState: async () => {
        reads += 1;
        return ok(snapshotWith({ rev: reads === 1 ? 3 : 4 }));
      },
      play: async () => {
        playCalls += 1;
        if (playCalls === 1) return fail('CONFLICT', '账本刚被对方更新过，请再试一次。');
        return ok(snapshotWith({ rev: 5 }));
      },
    });
    const { store } = makeStore({ gateway, token: TOKEN, playerId: 'moyu' });
    await store.bootstrap();

    const first = await store.saveMealDetails('r1', details);
    expect(first.ok).toBe(false);
    if (!first.ok) {
      expect(first.error.code).toBe('CONFLICT');
      expect(first.error.message).toContain('请再点一次');
    }
    expect(store.getState().snapshot?.rev).toBe(4);
    expect(reads).toBe(2);

    const second = await store.saveMealDetails('r1', details);
    expect(second.ok).toBe(true);
    expect(store.getState().snapshot?.rev).toBe(5);
    const plays = calls.filter((item) => item.method === 'play');
    expect(plays).toHaveLength(2);
    expect(plays[0].args[1]).toMatchObject({ baseRev: 3, action: 'dine' });
    expect(plays[1].args[1]).toMatchObject({ baseRev: 4, action: 'dine' });
  });

  it('遇 UNAUTHORIZED 送回邀请页；遇 NETWORK 标记离线但保留快照', async () => {
    const expired = makeGateway({ play: async () => fail('UNAUTHORIZED', '邀请函失效') });
    const expiredStore = makeStore({ gateway: expired.gateway, token: TOKEN, playerId: 'moyu' });
    await expiredStore.store.bootstrap();
    const first = await expiredStore.store.saveMealDetails('r1', details);
    expect(first.ok).toBe(false);
    expect(expiredStore.store.getState()).toMatchObject({
      phase: 'invite',
      token: null,
      snapshot: null,
    });

    const offline = makeGateway({ play: async () => fail('NETWORK', '断网了') });
    const offlineStore = makeStore({ gateway: offline.gateway, token: TOKEN, playerId: 'moyu' });
    await offlineStore.store.bootstrap();
    const second = await offlineStore.store.saveMealDetails('r1', details);
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error.code).toBe('NETWORK');
    expect(offlineStore.store.getState()).toMatchObject({
      phase: 'ready',
      sync: 'offline',
      snapshot: { rev: 3 },
    });
  });
});
