import { fail, ok, type AppError, type EvidenceUpload, type LedgerGateway, type PlayInput, type RemoteSnapshot, type Result, type SessionData, type SessionStorage, type SnapshotCache } from './ports';
import { extractInviteToken, extractTokenFromHash, generateInviteToken, isPlausibleInviteToken } from './invite';
import type { PlayerId } from '../domain/model';
import type { DishId, GoalId, StickerId } from '../domain/play';
import { parseLedgerDocument } from '../infrastructure/schema';

export type ClientPhase = 'invite' | 'loading' | 'ready' | 'error';
export type ClientSync = 'idle' | 'syncing' | 'synced' | 'offline';

export interface LedgerStoreState {
  readonly token: string | null;
  readonly playerId: PlayerId | null;
  readonly snapshot: RemoteSnapshot | null;
  readonly phase: ClientPhase;
  readonly sync: ClientSync;
  /** 服务端时间减本机时间的校准值；只影响界面时钟，不参与服务端授权。 */
  readonly serverOffsetMs: number;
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
  updateEvidenceTime(nightDate: string, clock: string): Promise<Result<void>>;
  startNewRound(): Promise<Result<void>>;
  setPrediction(pick: PlayerId): Promise<Result<void>>;
  setSticker(sticker: StickerId): Promise<Result<void>>;
  setGoal(goal: GoalId | null): Promise<Result<void>>;
  pickMenu(dish: DishId): Promise<Result<void>>;
  redeemMeal(roundId: string): Promise<Result<void>>;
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
  /** 测试可注入确定性 token 生成器；生产使用 256-bit 浏览器随机数。 */
  readonly generateToken?: () => string;
}

const MSG_OFFLINE = '现在连不上账本，先看上次同步的内容；交凭证要等联网后再试。';
const MSG_OFFLINE_NO_CACHE = '现在连不上账本。请检查网络后再试一次；第一次入座需要联网。';
const MSG_EXPIRED = '这张邀请函失效了。找对方要一张新的邀请链接，再回到 2 号桌。';
const SERVER_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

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
  generateToken = generateInviteToken,
}: CreateLedgerStoreOptions): LedgerStore {
  const listeners = new Set<() => void>();
  let inFlightRefresh: { token: string; epoch: number; promise: Promise<Result<void>> } | null = null;
  /** 每次接受新快照（包括写入成功）递增；在途读请求只能回写它出发时的版本。 */
  let snapshotEpoch = 0;

  const initialSession = sessionStorage.read();
  const savedToken = isPlausibleInviteToken(initialSession.token) ? initialSession.token : null;
  let playerId: PlayerId | null = initialSession.playerId;
  let pendingToken: string | null = isPlausibleInviteToken(initialSession.pendingToken)
    ? initialSession.pendingToken
    : null;
  const hashToken = extractTokenFromHash(hash);

  let token: string | null = savedToken;
  if (hashToken) {
    token = hashToken;
    pendingToken = null;
    cache.clear();
    sessionStorage.write({ token, playerId, pendingToken: null });
    onHashConsumed?.();
  }
  if (pendingToken === token) pendingToken = null;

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

  let state: LedgerStoreState = { token, playerId, snapshot, phase, sync, serverOffsetMs: 0, message };

  function emit(): void {
    for (const listener of [...listeners]) listener();
  }

  function setState(patch: Partial<LedgerStoreState>): void {
    state = { ...state, ...patch };
    emit();
  }

  function persistSession(): void {
    const data: SessionData = { token: state.token, playerId: state.playerId, pendingToken };
    sessionStorage.write(data);
  }

  /**
   * 旧 token 收到 401 时先看看本机有没有“更新的邀请函”：
   * - 另一个标签页已经完成轮换并把新 token 写进 session；
   * - 本标签页正在轮换、已先生成 pendingToken（服务端可能已提交但响应丢了）。
   * 这两种情况都应采用新 token 重新加载，绝不能把别人刚写好的新 token 清掉。
   */
  function expireSession(failedToken: string | null, error?: AppError): void {
    if (failedToken && state.token !== failedToken) return;
    const stored = sessionStorage.read();
    const storedToken = isPlausibleInviteToken(stored.token) ? stored.token : null;
    const storedPending = isPlausibleInviteToken(stored.pendingToken) ? stored.pendingToken : null;
    const replacement =
      (storedToken && storedToken !== failedToken ? storedToken : null) ??
      (storedPending && storedPending !== failedToken ? storedPending : null);

    if (replacement) {
      token = replacement;
      pendingToken = null;
      sessionStorage.write({ token: replacement, playerId: state.playerId, pendingToken: null });
      setState({
        token: replacement,
        snapshot: null,
        phase: 'loading',
        sync: 'syncing',
        message: null,
      });
      // 等当前 refresh 的 inFlight 清理后再发新一轮请求。
      setTimeout(() => {
        if (state.token === replacement && state.phase === 'loading') void refresh();
      }, 0);
      return;
    }

    cache.clear();
    token = null;
    pendingToken = null;
    sessionStorage.write({ token: null, playerId: state.playerId, pendingToken: null });
    setState({
      token: null,
      snapshot: null,
      phase: 'invite',
      sync: 'idle',
      serverOffsetMs: 0,
      message: error?.message || MSG_EXPIRED,
    });
  }

  function normalizeIncoming(raw: RemoteSnapshot): RemoteSnapshot | null {
    if (typeof raw !== 'object' || raw === null) return null;
    if (typeof raw.rev !== 'number' || !Number.isInteger(raw.rev) || raw.rev < 1) return null;
    if (typeof raw.updatedAt !== 'string') return null;
    if (raw.serverNow !== undefined) {
      if (
        typeof raw.serverNow !== 'string' ||
        !SERVER_UTC_RE.test(raw.serverNow) ||
        Number.isNaN(Date.parse(raw.serverNow)) ||
        new Date(raw.serverNow).toISOString() !== raw.serverNow
      ) {
        return null;
      }
    }
    const serverNow = raw.serverNow;
    const parsed = parseLedgerDocument(raw.data);
    if (!parsed.ok) return null;
    return {
      rev: raw.rev,
      updatedAt: raw.updatedAt,
      ...(serverNow !== undefined ? { serverNow } : {}),
      data: parsed.value,
    };
  }

  /**
   * 所有网关返回值在写入状态/缓存前再过一次校验，坏数据绝不污染已有快照。
   * expectedEpoch 只给读请求使用：若请求发出后已经接受过写入或更新的快照，旧回包直接作废。
   */
  function acceptSnapshot(raw: RemoteSnapshot, forToken: string, expectedEpoch?: number): Result<void> {
    if (state.token !== forToken) return fail('CONFLICT', '邀请函已经更换，旧请求的结果已忽略。');
    if (expectedEpoch !== undefined && expectedEpoch !== snapshotEpoch) {
      return fail('CONFLICT', '这次读取的结果晚于更新的账本内容，旧快照已忽略。');
    }
    const next = normalizeIncoming(raw);
    if (!next) {
      if (state.snapshot) setState({ phase: 'ready', sync: 'offline', message: MSG_OFFLINE });
      else setState({ phase: 'error', sync: 'idle', message: '账本返回了看不懂的内容，请稍后再试。' });
      return fail('SERVER', '账本返回了看不懂的内容，请稍后再试。');
    }
    snapshotEpoch += 1;
    // 响应时间只用于当前页面校准时钟，不写进离线缓存，避免下次离线把旧时间当成现在。
    cache.write(forToken, next.serverNow === undefined
      ? next
      : { rev: next.rev, updatedAt: next.updatedAt, data: next.data });
    const serverOffsetMs = next.serverNow === undefined
      ? state.serverOffsetMs
      : Date.parse(next.serverNow) - Date.now();
    setState({
      snapshot: next,
      phase: 'ready',
      sync: 'synced',
      serverOffsetMs,
      message: null,
    });
    return ok(undefined);
  }

  async function refresh({ silent = false }: { silent?: boolean } = {}): Promise<Result<void>> {
    const activeToken = state.token;
    if (!activeToken) return fail('UNAUTHORIZED', '还没有有效的邀请函。');
    const startedEpoch = snapshotEpoch;
    // 同一 token 的轮询合并；不同 token（刚换新邀请）必须另起请求，不能复用旧 token 的结果。
    // 写成功会使版本递增，之后的新刷新不能搭上写入前发出的旧轮询。
    if (inFlightRefresh && inFlightRefresh.token === activeToken && inFlightRefresh.epoch === startedEpoch) {
      return inFlightRefresh.promise;
    }

    const run = (async (): Promise<Result<void>> => {
      if (!silent) {
        setState({ sync: 'syncing', message: state.phase === 'ready' ? state.message : null });
      }
      const result = await gateway.getState(activeToken);
      if (state.token !== activeToken) {
        return fail('CONFLICT', '邀请函已经更换，旧请求的结果已忽略。');
      }
      if (startedEpoch !== snapshotEpoch) {
        return fail('CONFLICT', '这次读取的结果晚于更新的账本内容，旧快照已忽略。');
      }
      if (result.ok) return acceptSnapshot(result.value, activeToken, startedEpoch);
      if (result.error.code === 'UNAUTHORIZED') {
        expireSession(activeToken, result.error);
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

    inFlightRefresh = { token: activeToken, epoch: startedEpoch, promise: run };
    try {
      return await run;
    } finally {
      if (inFlightRefresh && inFlightRefresh.promise === run) inFlightRefresh = null;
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
      snapshotEpoch += 1;
      token = nextToken;
      pendingToken = null;
      snapshot = null;
      sessionStorage.write({ token: nextToken, playerId: state.playerId, pendingToken: null });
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
    if (result.error.code === 'UNAUTHORIZED') expireSession(activeToken, result.error);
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
    if (result.error.code === 'UNAUTHORIZED') expireSession(activeToken, result.error);
    else if (result.error.code === 'CONFLICT') {
      const refreshed = await refresh({ silent: true });
      if (!refreshed.ok) return refreshed;
      return fail('CONFLICT', '账本刚被对方更新过，已经刷新到最新内容，请再撤回一次。');
    } else if (result.error.code === 'NETWORK' || result.error.code === 'SERVER') {
      if (state.snapshot) setState({ sync: 'offline', message: MSG_OFFLINE });
    }
    return result;
  }

  async function updateEvidenceTime(nightDate: string, clock: string): Promise<Result<void>> {
    const activeToken = state.token;
    const activePlayer = state.playerId;
    const baseRev = state.snapshot?.rev;
    if (!activeToken || !state.snapshot || baseRev === undefined) return fail('UNAUTHORIZED', '账本还没连上，暂时不能改时间。');
    if (!activePlayer) return fail('VALIDATION', '这台设备还没认领座位。');

    const result = await gateway.updateEvidenceTime(activeToken, {
      playerId: activePlayer,
      nightDate,
      clock,
      baseRev,
    });
    if (state.token !== activeToken) return fail('CONFLICT', '邀请函刚刚更换，这次修改没有写进账本。');
    if (result.ok) return acceptSnapshot(result.value, activeToken);
    if (result.error.code === 'UNAUTHORIZED') expireSession(activeToken, result.error);
    else if (result.error.code === 'CONFLICT') {
      const refreshed = await refresh({ silent: true });
      if (!refreshed.ok) return refreshed;
      return fail('CONFLICT', '账本刚被对方更新过，已经刷新到最新内容，请再保存一次时间。');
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
    if (result.error.code === 'UNAUTHORIZED') expireSession(activeToken, result.error);
    else if (result.error.code === 'CONFLICT') {
      const refreshed = await refresh({ silent: true });
      if (!refreshed.ok) return refreshed;
      return fail('CONFLICT', '账本刚被对方更新过，已经刷新到最新内容，请确认后再开新局。');
    } else if (result.error.code === 'NETWORK' || result.error.code === 'SERVER') {
      if (state.snapshot) setState({ sync: 'offline', message: MSG_OFFLINE });
    }
    return result;
  }

  /**
   * 支线互动统一写入：预言 / 贴纸 / 早睡契约 / 吃什么 / 饭票兑现。
   * 这些字段不影响计分；用 baseRev 严格 CAS，被对方抢先更新时刷新后再点一次即可。
   */
  async function sendPlay(
    action: PlayInput['action'],
    extra: Pick<PlayInput, 'pick' | 'sticker' | 'goal' | 'dish'> = {},
    roundIdOverride?: string,
  ): Promise<Result<void>> {
    const activeToken = state.token;
    const activePlayer = state.playerId;
    const baseRev = state.snapshot?.rev;
    const roundId = roundIdOverride ?? state.snapshot?.data.activeRoundId;
    if (!activeToken || !state.snapshot || baseRev === undefined || !roundId) {
      return fail('UNAUTHORIZED', '账本还没连上，暂时不能玩支线互动。');
    }
    if (!activePlayer) return fail('VALIDATION', '这台设备还没认领座位。');
    const result = await gateway.play(activeToken, {
      action,
      playerId: activePlayer,
      roundId,
      baseRev,
      ...extra,
    });
    if (state.token !== activeToken) return fail('CONFLICT', '邀请函刚刚更换，这次互动没有写进账本。');
    if (result.ok) return acceptSnapshot(result.value, activeToken);
    if (result.error.code === 'UNAUTHORIZED') expireSession(activeToken, result.error);
    else if (result.error.code === 'CONFLICT') {
      const refreshed = await refresh({ silent: true });
      if (!refreshed.ok) return refreshed;
      if (action === 'predict' && extra.pick !== undefined) {
        const target = state.snapshot?.data.rounds.find((round) => round.id === roundId);
        const sealedPick = target?.play?.predictions?.[activePlayer];
        if (sealedPick !== undefined && sealedPick !== extra.pick) {
          return fail('CONFLICT', '本周预言已经封票，不能再改了；周末封账后揭晓。');
        }
      }
      return fail('CONFLICT', '账本刚被对方更新过，已经刷新到最新内容，请再点一次。');
    } else if (result.error.code === 'NETWORK' || result.error.code === 'SERVER') {
      if (state.snapshot) setState({ sync: 'offline', message: MSG_OFFLINE });
    }
    return result;
  }

  /**
   * 轮换邀请函的难点是“服务端提交成功但响应丢了”：新 token 不能只存在于响应里。
   * 这里先生成 nextToken 并作为 pendingToken 落本机，再请求服务端；失败时用 nextToken
   * 探测服务端是否其实已切换成功。之后旧 token 的 401 也会采用 pendingToken 自动恢复。
   */
  async function rotateInvite(): Promise<Result<string>> {
    const activeToken = state.token;
    const baseRev = state.snapshot?.rev;
    if (!activeToken || !state.snapshot || baseRev === undefined) return fail('UNAUTHORIZED', '账本还没连上，暂时不能换邀请函。');
    const nextToken = generateToken();
    if (!isPlausibleInviteToken(nextToken) || nextToken === activeToken) {
      return fail('INTERNAL', '新邀请函生成失败，请刷新页面后再试。');
    }

    pendingToken = nextToken;
    persistSession();

    const result = await gateway.rotateInvite(activeToken, baseRev, nextToken);
    if (state.token !== activeToken) {
      pendingToken = null;
      persistSession();
      return fail('CONFLICT', '邀请函刚刚更换，请刷新页面。');
    }

    if (result.ok) {
      if (result.value.token !== nextToken) {
        pendingToken = null;
        persistSession();
        return fail('SERVER', '新邀请函校验失败，请刷新页面后再试。');
      }
      token = nextToken;
      pendingToken = null;
      cache.clear();
      sessionStorage.write({ token, playerId: state.playerId, pendingToken: null });
      state = { ...state, token };
      const accepted = acceptSnapshot(result.value.snapshot, token);
      if (!accepted.ok) return accepted;
      return ok(token);
    }

    if (result.error.code === 'UNAUTHORIZED') {
      pendingToken = null;
      expireSession(activeToken, result.error);
      return result;
    }

    if (result.error.code === 'CONFLICT') {
      pendingToken = null;
      persistSession();
      const refreshed = await refresh({ silent: true });
      if (!refreshed.ok) return refreshed;
      return fail('CONFLICT', '账本刚被对方更新过，已经刷新到最新内容，请再换一次邀请函。');
    }

    if (result.error.code === 'NETWORK' || result.error.code === 'SERVER') {
      // 响应可能丢了，但服务端可能已经切换。用新 token 探测一次真实状态。
      const probe = await gateway.getState(nextToken);
      if (state.token !== activeToken) {
        pendingToken = null;
        persistSession();
        return fail('CONFLICT', '邀请函刚刚更换，请刷新页面。');
      }
      if (probe.ok) {
        token = nextToken;
        pendingToken = null;
        cache.clear();
        sessionStorage.write({ token, playerId: state.playerId, pendingToken: null });
        state = { ...state, token };
        const accepted = acceptSnapshot(probe.value, token);
        if (!accepted.ok) return accepted;
        return ok(token);
      }
      if (probe.error.code === 'UNAUTHORIZED') {
        // 新 token 没被服务端接受 → 轮换没有提交；保留旧 token。
        pendingToken = null;
        persistSession();
        if (state.snapshot) setState({ sync: 'offline', message: MSG_OFFLINE });
        return result;
      }
      // 探测也断网：保留 pendingToken 供旧 token 收到 401 时自动采用，状态先标离线。
      pendingToken = nextToken;
      persistSession();
      if (state.snapshot) setState({ sync: 'offline', message: MSG_OFFLINE });
      return result;
    }

    pendingToken = null;
    persistSession();
    return result;
  }

  async function getEvidenceUrl(evidenceId: string): Promise<Result<string>> {
    const activeToken = state.token;
    if (!activeToken) return fail('UNAUTHORIZED', MSG_EXPIRED);
    const result = await gateway.getEvidenceUrl(activeToken, evidenceId);
    if (state.token !== activeToken) return fail('CONFLICT', '邀请函刚刚更换，这张凭证暂时打不开。');
    if (!result.ok && result.error.code === 'UNAUTHORIZED') expireSession(activeToken, result.error);
    if (result.ok) return ok(result.value.url);
    return result;
  }

  function signOutLocal(): void {
    cache.clear();
    snapshotEpoch += 1;
    token = null;
    pendingToken = null;
    snapshot = null;
    sessionStorage.write({ token: null, playerId: null, pendingToken: null });
    setState({ token: null, playerId: null, snapshot: null, phase: 'invite', sync: 'idle', serverOffsetMs: 0, message: null });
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
    updateEvidenceTime,
    startNewRound,
    setPrediction: (pick: PlayerId) => sendPlay('predict', { pick }),
    setSticker: (sticker: StickerId) => sendPlay('sticker', { sticker }),
    setGoal: (goal: GoalId | null) => sendPlay('goal', { goal }),
    pickMenu: (dish: DishId) => sendPlay('menu', { dish }),
    redeemMeal: (roundId: string) => sendPlay('redeem', {}, roundId),
    rotateInvite,
    getEvidenceUrl,
    signOutLocal,
  };
}
