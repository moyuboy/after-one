import { fail, ok, type AppError, type EvidenceUpload, type LedgerGateway, type RemoteSnapshot, type Result, type SessionData, type SessionStorage, type SnapshotCache } from './ports';
import { extractInviteToken, extractTokenFromHash, isPlausibleInviteToken } from './invite';
import type { PlayerId } from '../domain/model';
import { parseLedgerDocument } from '../infrastructure/schema';

export type ClientPhase = 'invite' | 'loading' | 'ready' | 'error';
export type ClientSync = 'idle' | 'syncing' | 'synced' | 'offline';

export interface LedgerStoreState {
  readonly token: string | null;
  readonly playerId: PlayerId | null;
  readonly snapshot: RemoteSnapshot | null;
  readonly phase: ClientPhase;
  readonly sync: ClientSync;
  /** 给邀请页/离线横幅/错误页展示的上下文消息。 */
  readonly message: string | null;
}

export interface LedgerStore {
  getState(): LedgerStoreState;
  subscribe(listener: () => void): () => void;
  bootstrap(): Promise<Result<void>>;
  refresh(options?: { silent?: boolean }): Promise<Result<void>>;
  submitInvite(input: string): Promise<Result<void>>;
  setPlayerId(playerId: PlayerId): void;
  submitEvidence(
    roundId: string,
    nightDate: string,
    clock: string,
    image: EvidenceUpload['image'],
  ): Promise<Result<void>>;
  deleteEvidence(nightDate: string): Promise<Result<void>>;
  startNewRound(): Promise<Result<void>>;
  rotateInvite(): Promise<Result<string>>;
  getEvidenceUrl(evidenceId: string): Promise<Result<string>>;
  signOutLocal(): void;
}

interface CreateLedgerStoreOptions {
  readonly gateway: LedgerGateway;
  readonly sessionStorage: SessionStorage;
  readonly cache: SnapshotCache;
  readonly hash?: string;
  readonly onHashConsumed?: () => void;
}

const MSG_OFFLINE = '现在连不上账本，先看上次同步的内容；交凭证要等联网后再试。';
const MSG_OFFLINE_NO_CACHE = '现在连不上账本。请检查网络后再试一次；第一次入座需要联网。';
const MSG_EXPIRED = '这张邀请函失效了。找对方要一张新的邀请链接，再回到 2 号桌。';

function validCachedSnapshot(raw: unknown): RemoteSnapshot | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (
    typeof record.rev !== 'number' ||
    !Number.isInteger(record.rev) ||
    record.rev < 1 ||
    typeof record.updatedAt !== 'string'
  ) {
    return null;
  }
  const data = parseLedgerDocument(record.data);
  if (!data.ok) return null;
  return { rev: record.rev, updatedAt: record.updatedAt, data: data.value };
}

/**
 * 浏览器端会话 + 同步状态机。所有远端写入都经 LedgerGateway；
 * 图片字节不写入 localStorage，缓存里只有账本元数据（时间、局数、凭证摘要）。
 */
export function createLedgerStore({
  gateway,
  sessionStorage,
  cache,
  hash = '',
  onHashConsumed,
}: CreateLedgerStoreOptions): LedgerStore {
  const listeners = new Set<() => void>();
  let inFlightRefresh: Promise<Result<void>> | null = null;

  const initialSession = sessionStorage.read();
  const savedToken = isPlausibleInviteToken(initialSession.token) ? initialSession.token : null;
  let playerId: PlayerId | null = initialSession.playerId;
  const hashToken = extractTokenFromHash(hash);

  let token: string | null = savedToken;
  if (hashToken) {
    token = hashToken;
    cache.clear();
    sessionStorage.write({ token, playerId });
    onHashConsumed?.();
  }

  let snapshot: RemoteSnapshot | null = null;
  let phase: ClientPhase = token ? 'loading' : 'invite';
  let sync: ClientSync = 'idle';
  let message: string | null = null;

  if (token) {
    const cached = validCachedSnapshot(cache.read(token));
    if (cached) {
      snapshot = cached;
      phase = 'ready';
      sync = 'syncing';
    } else {
      phase = 'loading';
      sync = 'syncing';
    }
  }

  let state: LedgerStoreState = { token, playerId, snapshot, phase, sync, message };

  function emit(): void {
    for (const listener of [...listeners]) listener();
  }

  function setState(patch: Partial<LedgerStoreState>): void {
    state = { ...state, ...patch };
    emit();
  }

  function persistSession(): void {
    const data: SessionData = { token: state.token, playerId: state.playerId };
    sessionStorage.write(data);
  }

  function expireSession(error?: AppError): void {
    cache.clear();
    token = null;
    sessionStorage.write({ token: null, playerId: state.playerId });
    setState({
      token: null,
      snapshot: null,
      phase: 'invite',
      sync: 'idle',
      message: error?.message || MSG_EXPIRED,
    });
  }

  function normalizeIncoming(raw: RemoteSnapshot): RemoteSnapshot | null {
    if (typeof raw !== 'object' || raw === null) return null;
    if (typeof raw.rev !== 'number' || !Number.isInteger(raw.rev) || raw.rev < 1) return null;
    if (typeof raw.updatedAt !== 'string') return null;
    const parsed = parseLedgerDocument(raw.data);
    if (!parsed.ok) return null;
    return { rev: raw.rev, updatedAt: raw.updatedAt, data: parsed.value };
  }

  /** 所有网关返回值在写入状态/缓存前再过一次校验，坏数据绝不污染已有快照。 */
  function acceptSnapshot(raw: RemoteSnapshot, forToken: string): Result<void> {
    if (state.token !== forToken) return fail('CONFLICT', '邀请函已经更换，旧请求的结果已忽略。');
    const next = normalizeIncoming(raw);
    if (!next) {
      if (state.snapshot) setState({ phase: 'ready', sync: 'offline', message: MSG_OFFLINE });
      else setState({ phase: 'error', sync: 'idle', message: '账本返回了看不懂的内容，请稍后再试。' });
      return fail('SERVER', '账本返回了看不懂的内容，请稍后再试。');
    }
    cache.write(forToken, next);
    setState({
      snapshot: next,
      phase: 'ready',
      sync: 'synced',
      message: null,
    });
    return ok(undefined);
  }

  async function refresh({ silent = false }: { silent?: boolean } = {}): Promise<Result<void>> {
    if (inFlightRefresh) return inFlightRefresh;
    const activeToken = state.token;
    if (!activeToken) return fail('UNAUTHORIZED', '还没有有效的邀请函。');

    const run = (async (): Promise<Result<void>> => {
      if (!silent) {
        setState({ sync: 'syncing', message: state.phase === 'ready' ? state.message : null });
      }
      const result = await gateway.getState(activeToken);
      if (state.token !== activeToken) {
        return fail('CONFLICT', '邀请函已经更换，旧请求的结果已忽略。');
      }
      if (result.ok) return acceptSnapshot(result.value, activeToken);
      if (result.error.code === 'UNAUTHORIZED') {
        expireSession(result.error);
        return result;
      }
      if (result.error.code === 'NETWORK' || result.error.code === 'SERVER') {
        if (state.snapshot) {
          setState({ phase: 'ready', sync: 'offline', message: MSG_OFFLINE });
        } else {
          setState({ phase: 'error', sync: 'idle', message: MSG_OFFLINE_NO_CACHE });
        }
        return fail(result.error.code, result.error.message);
      }
      setState({ phase: state.snapshot ? 'ready' : 'error', sync: 'idle', message: result.error.message });
      return result;
    })();

    inFlightRefresh = run;
    try {
      return await run;
    } finally {
      inFlightRefresh = null;
    }
  }

  async function bootstrap(): Promise<Result<void>> {
    if (!state.token) return ok(undefined);
    return refresh({ silent: state.snapshot !== null });
  }

  async function submitInvite(input: string): Promise<Result<void>> {
    const nextToken = extractInviteToken(input);
    if (!nextToken) {
      const error: AppError = {
        code: 'VALIDATION',
        message: '没认出邀请链接。请把对方发来的整条链接复制过来，或粘贴链接里 #k= 后面的邀请码。',
      };
      setState({ message: error.message });
      return { ok: false, error };
    }

    if (nextToken !== state.token) {
      cache.clear();
      token = nextToken;
      snapshot = null;
      sessionStorage.write({ token: nextToken, playerId: state.playerId });
      setState({
        token: nextToken,
        snapshot: null,
        phase: 'loading',
        sync: 'syncing',
        message: null,
      });
    }
    return refresh({ silent: false });
  }

  function setPlayerId(nextPlayerId: PlayerId): void {
    playerId = nextPlayerId;
    state = { ...state, playerId };
    persistSession();
    emit();
  }

  async function submitEvidence(
    roundId: string,
    nightDate: string,
    clock: string,
    image: EvidenceUpload['image'],
  ): Promise<Result<void>> {
    const activeToken = state.token;
    const activePlayer = state.playerId;
    if (!activeToken) return fail('UNAUTHORIZED', MSG_EXPIRED);
    if (!activePlayer) return fail('VALIDATION', '这台设备还没认领座位，先选你是摸鱼还是 Owen。');

    const result = await gateway.submitEvidence(activeToken, {
      roundId,
      playerId: activePlayer,
      nightDate,
      clock,
      image,
    });
    if (state.token !== activeToken) return fail('CONFLICT', '邀请函刚刚更换，这次结果没有写进账本。');
    if (result.ok) return acceptSnapshot(result.value, activeToken);
    if (result.error.code === 'UNAUTHORIZED') expireSession(result.error);
    else if (result.error.code === 'NETWORK' || result.error.code === 'SERVER') {
      if (state.snapshot) setState({ sync: 'offline', message: MSG_OFFLINE });
    }
    return result;
  }

  async function deleteEvidence(nightDate: string): Promise<Result<void>> {
    const activeToken = state.token;
    const activePlayer = state.playerId;
    const baseRev = state.snapshot?.rev;
    if (!activeToken || !state.snapshot || baseRev === undefined) return fail('UNAUTHORIZED', '账本还没连上，暂时不能撤回。');
    if (!activePlayer) return fail('VALIDATION', '这台设备还没认领座位。');

    const result = await gateway.deleteEvidence(activeToken, {
      playerId: activePlayer,
      nightDate,
      baseRev,
    });
    if (state.token !== activeToken) return fail('CONFLICT', '邀请函刚刚更换，这次结果没有写进账本。');
    if (result.ok) return acceptSnapshot(result.value, activeToken);
    if (result.error.code === 'UNAUTHORIZED') expireSession(result.error);
    else if (result.error.code === 'CONFLICT') {
      const refreshed = await refresh({ silent: true });
      if (!refreshed.ok) return refreshed;
      return fail('CONFLICT', '账本刚被对方更新过，已经刷新到最新内容，请再撤回一次。');
    } else if (result.error.code === 'NETWORK' || result.error.code === 'SERVER') {
      if (state.snapshot) setState({ sync: 'offline', message: MSG_OFFLINE });
    }
    return result;
  }

  async function startNewRound(): Promise<Result<void>> {
    const activeToken = state.token;
    const baseRev = state.snapshot?.rev;
    if (!activeToken || !state.snapshot || baseRev === undefined) return fail('UNAUTHORIZED', '账本还没连上，暂时不能开新局。');
    const result = await gateway.startNewRound(activeToken, baseRev);
    if (state.token !== activeToken) return fail('CONFLICT', '邀请函刚刚更换，这次结果没有写进账本。');
    if (result.ok) return acceptSnapshot(result.value, activeToken);
    if (result.error.code === 'UNAUTHORIZED') expireSession(result.error);
    else if (result.error.code === 'CONFLICT') {
      const refreshed = await refresh({ silent: true });
      if (!refreshed.ok) return refreshed;
      return fail('CONFLICT', '账本刚被对方更新过，已经刷新到最新内容，请确认后再开新局。');
    } else if (result.error.code === 'NETWORK' || result.error.code === 'SERVER') {
      if (state.snapshot) setState({ sync: 'offline', message: MSG_OFFLINE });
    }
    return result;
  }

  async function rotateInvite(): Promise<Result<string>> {
    const activeToken = state.token;
    const baseRev = state.snapshot?.rev;
    if (!activeToken || !state.snapshot || baseRev === undefined) return fail('UNAUTHORIZED', '账本还没连上，暂时不能换邀请函。');
    const result = await gateway.rotateInvite(activeToken, baseRev);
    if (state.token !== activeToken) return fail('CONFLICT', '邀请函刚刚更换，请刷新页面。');
    if (result.ok) {
      token = result.value.token;
      sessionStorage.write({ token, playerId: state.playerId });
      cache.clear();
      state = { ...state, token };
      const accepted = acceptSnapshot(result.value.snapshot, token);
      if (!accepted.ok) return accepted;
      return ok(result.value.token);
    }
    if (result.error.code === 'UNAUTHORIZED') expireSession(result.error);
    else if (result.error.code === 'CONFLICT') {
      const refreshed = await refresh({ silent: true });
      if (!refreshed.ok) return refreshed;
      return fail('CONFLICT', '账本刚被对方更新过，已经刷新到最新内容，请再换一次邀请函。');
    } else if (result.error.code === 'NETWORK' || result.error.code === 'SERVER') {
      if (state.snapshot) setState({ sync: 'offline', message: MSG_OFFLINE });
    }
    return result;
  }

  async function getEvidenceUrl(evidenceId: string): Promise<Result<string>> {
    const activeToken = state.token;
    if (!activeToken) return fail('UNAUTHORIZED', MSG_EXPIRED);
    const result = await gateway.getEvidenceUrl(activeToken, evidenceId);
    if (state.token !== activeToken) return fail('CONFLICT', '邀请函刚刚更换，这张凭证暂时打不开。');
    if (!result.ok && result.error.code === 'UNAUTHORIZED') expireSession(result.error);
    if (result.ok) return ok(result.value.url);
    return result;
  }

  function signOutLocal(): void {
    cache.clear();
    token = null;
    snapshot = null;
    sessionStorage.write({ token: null, playerId: state.playerId });
    setState({ token: null, snapshot: null, phase: 'invite', sync: 'idle', message: null });
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    bootstrap,
    refresh,
    submitInvite,
    setPlayerId,
    submitEvidence,
    deleteEvidence,
    startNewRound,
    rotateInvite,
    getEvidenceUrl,
    signOutLocal,
  };
}
