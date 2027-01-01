import { fail, ok, type AppError, type EvidenceUpload, type LedgerGateway, type MealDetailsInput, type PlayInput, type RemoteSnapshot, type Result, type SessionData, type SessionStorage, type SnapshotCache } from './ports';
import { extractInviteToken, extractTokenFromHash, generateInviteToken, isPlausibleInviteToken } from './invite';
import { isPlayerId, type PlayerId } from '../domain/model';
import type { DishId, GoalId, StickerId } from '../domain/play';
import { parseLedgerDocument } from '../infrastructure/schema';

export type { MealDetailsInput } from './ports';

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
  refresh(options?: { silent?: boolean; force?: boolean }): Promise<Result<void>>;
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
  saveMealDetails(roundId: string, details: MealDetailsInput): Promise<Result<void>>;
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
  /** 每次真正发起新的读请求递增；强制刷新让更早的在途读回包失效，不能先污染状态。 */
  let refreshGeneration = 0;
  /** 当前快照属于哪张邀请函；rev 比较只在同一所有者内进行，换 token 后不拿旧账本版本比较。 */
  let snapshotOwner: string | null = null;
  let inFlightRotation: Promise<Result<string>> | null = null;
  /** 写会话期间抑制 storage watcher，避免测试桩/同步派发把本标签页自己的写入当成外部变更。 */
  let sessionWriteDepth = 0;
  /** URL hash 里待验证的 token；验证成功前不覆盖已保存会话与缓存。 */
  let deferredHashToken: string | null = null;

  function writeSession(data: SessionData): void {
    sessionWriteDepth += 1;
    try {
      sessionStorage.write(data);
    } finally {
      sessionWriteDepth -= 1;
    }
  }

  const initialSession = sessionStorage.read();
  const savedToken = isPlausibleInviteToken(initialSession.token) ? initialSession.token : null;
  let playerId: PlayerId | null = initialSession.playerId;
  let pendingToken: string | null = isPlausibleInviteToken(initialSession.pendingToken)
    ? initialSession.pendingToken
    : null;
  const hashToken = extractTokenFromHash(hash);

  let token: string | null = savedToken;
  if (hashToken) {
    if (!savedToken || hashToken === savedToken) {
      token = hashToken;
      pendingToken = null;
      cache.clear();
      writeSession({ token, playerId, pendingToken: null });
    } else {
      // 已经保存着另一张邀请函：先验证 #k=，验证通过前不覆盖 session/cache。
      // 这样旧书签/旧链接失效时还能回退到本机已保存的新会话；新链接有效时再无缝切换。
      token = hashToken;
      pendingToken = null;
      deferredHashToken = hashToken;
    }
    onHashConsumed?.();
  }
  if (pendingToken === token) pendingToken = null;

  let snapshot: RemoteSnapshot | null = null;
  let phase: ClientPhase = token ? 'loading' : 'invite';
  let sync: ClientSync = 'idle';
  let message: string | null = null;

  if (token) {
    const cached = deferredHashToken ? null : validCachedSnapshot(cache.read(token));
    if (cached) {
      snapshot = cached;
      snapshotOwner = token;
      phase = 'ready';
      sync = 'syncing';
    } else {
      phase = 'loading';
      sync = 'syncing';
    }
  }

  let state: LedgerStoreState = { token, playerId, snapshot, phase, sync, serverOffsetMs: 0, message };
  sessionStorage.watch?.(handleExternalSession);

  function emit(): void {
    for (const listener of [...listeners]) listener();
  }

  function setState(patch: Partial<LedgerStoreState>): void {
    state = { ...state, ...patch };
    emit();
  }

  function persistSession(): void {
    const data: SessionData = { token: state.token, playerId: state.playerId, pendingToken };
    writeSession(data);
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
    const storedTokenReplacement = storedToken && storedToken !== failedToken ? storedToken : null;
    const storedPendingReplacement = storedPending && storedPending !== failedToken ? storedPending : null;
    // 落盘可能失败（隐私模式/配额）或被另一标签页的旧会话覆盖；本标签页内存里的 pending 仍是恢复凭据。
    const localPending = pendingToken && pendingToken !== failedToken ? pendingToken : null;
    const replacement = storedTokenReplacement ?? localPending ?? storedPendingReplacement;

    if (replacement) {
      deferredHashToken = null;
      token = replacement;
      // 采用已经落盘的新 token 时，保留它名下尚未确认的轮换；不能抹掉另一标签页留下的恢复凭据。
      pendingToken =
        storedTokenReplacement &&
        storedPendingReplacement &&
        storedPendingReplacement !== storedTokenReplacement
          ? storedPendingReplacement
          : null;
      snapshotOwner = null;
      writeSession({ token: replacement, playerId: state.playerId, pendingToken });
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

    deferredHashToken = null;
    cache.clear();
    token = null;
    pendingToken = null;
    snapshotOwner = null;
    writeSession({ token: null, playerId: state.playerId, pendingToken: null });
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
    // 版本单调保护只在同一邀请函/快照所有者内生效；轮换到新 token 时不能拿旧所有者的 rev 拦新快照。
    if (state.snapshot && snapshotOwner === forToken) {
      const isRead = expectedEpoch !== undefined;
      if (isRead && next.rev < state.snapshot.rev) {
        return fail('CONFLICT', '这次读取的账本版本旧于已接受的内容，旧快照已忽略。');
      }
      if (!isRead && next.rev <= state.snapshot.rev) {
        // 写请求已被服务端确认，但更高的快照（或同 rev 的轮询）先到了：视为成功，不再回退状态/缓存，
        // 也不递增 epoch，避免作废之后发出的合法读回包。
        return ok(undefined);
      }
    }
    snapshotEpoch += 1;
    snapshotOwner = forToken;
    if (deferredHashToken === forToken) {
      // #k= 已确认可用：此刻才覆盖已保存会话与旧缓存，避免失效的旧 hash 吃掉新会话。
      deferredHashToken = null;
      cache.clear();
      pendingToken = null;
      writeSession({ token: forToken, playerId: state.playerId, pendingToken: null });
    }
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

  /**
   * 另一个标签页更新了共享会话（轮换/重新入座/换座位/退出本机）后的对齐。
   * 同一 token 的旧写入（例如旧标签页换座位时 pending 还是旧值）不能把别人的新 token 或
   * 待确认轮换覆盖回去；外部清除 token 时本标签页也必须真正离席。
   */
  function handleExternalSession(): void {
    if (sessionWriteDepth > 0) return;
    const stored = sessionStorage.read();
    const storedToken = isPlausibleInviteToken(stored.token) ? stored.token : null;
    const storedPending = isPlausibleInviteToken(stored.pendingToken) ? stored.pendingToken : null;
    const storedPlayer = isPlayerId(stored.playerId) ? stored.playerId : null;

    if (!storedToken) {
      if (state.token === null) return;
      cache.clear();
      snapshotEpoch += 1;
      deferredHashToken = null;
      token = null;
      pendingToken = null;
      snapshot = null;
      snapshotOwner = null;
      setState({
        token: null,
        playerId: storedPlayer,
        snapshot: null,
        phase: 'invite',
        sync: 'idle',
        serverOffsetMs: 0,
        message: null,
      });
      return;
    }

    const nextPending = storedPending && storedPending !== storedToken ? storedPending : null;
    if (storedToken !== state.token) {
      snapshotEpoch += 1;
      deferredHashToken = null;
      token = storedToken;
      pendingToken = nextPending;
      snapshotOwner = null;
      const cached = validCachedSnapshot(cache.read(storedToken));
      const nextPlayer = storedPlayer ?? state.playerId;
      playerId = nextPlayer;
      snapshot = cached;
      if (cached) snapshotOwner = storedToken;
      setState({
        token: storedToken,
        playerId: nextPlayer,
        snapshot: cached,
        phase: cached ? 'ready' : 'loading',
        sync: 'syncing',
        serverOffsetMs: 0,
        message: null,
      });
      void refresh({ silent: cached !== null });
      return;
    }

    // 同一 token：同步另一标签页换的座位；pending 只向外部的非空新值对齐，
    // 不让旧标签页清空本标签页尚在恢复中的 pendingToken。
    let playerChanged = false;
    if (storedPlayer !== null && storedPlayer !== state.playerId) {
      playerId = storedPlayer;
      playerChanged = true;
    }
    if (nextPending && nextPending !== pendingToken) pendingToken = nextPending;
    if (playerChanged) {
      state = { ...state, playerId };
      emit();
    }
  }

  async function refresh({ silent = false, force = false }: { silent?: boolean; force?: boolean } = {}): Promise<Result<void>> {
    const activeToken = state.token;
    if (!activeToken) return fail('UNAUTHORIZED', '还没有有效的邀请函。');
    const startedEpoch = snapshotEpoch;
    // 同一 token 的轮询合并；不同 token（刚换新邀请）必须另起请求，不能复用旧 token 的结果。
    // 写成功会使版本递增，之后的新刷新不能搭上写入前发出的旧轮询。
    // CAS 409 后的 force 刷新必须跳过在途旧轮询，拿到服务端最新版本，而不是旧轮询的迟到回包。
    if (!force && inFlightRefresh && inFlightRefresh.token === activeToken && inFlightRefresh.epoch === startedEpoch) {
      return inFlightRefresh.promise;
    }
    const generation = ++refreshGeneration;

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
      if (generation !== refreshGeneration) {
        return fail('CONFLICT', '已经发起了更新的刷新，旧请求的结果已忽略。');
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
      deferredHashToken = null;
      token = nextToken;
      pendingToken = null;
      snapshot = null;
      snapshotOwner = null;
      writeSession({ token: nextToken, playerId: state.playerId, pendingToken: null });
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
    else if (result.error.code === 'CONFLICT') {
      // 服务端 CAS 失败说明账本已被对方更新；先强制刷新到最新版本，再提示用户重交，
      // 不让“已刷新”的提示停留在旧快照上（表单里的图片和时间仍由调用方保留）。
      const refreshed = await refresh({ silent: true, force: true });
      if (!refreshed.ok) return refreshed;
      return fail('CONFLICT', '账本刚被对方更新过，已经刷新到最新内容，请再交一次。');
    } else if (result.error.code === 'NETWORK' || result.error.code === 'SERVER') {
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
      const refreshed = await refresh({ silent: true, force: true });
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
      const refreshed = await refresh({ silent: true, force: true });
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
      const refreshed = await refresh({ silent: true, force: true });
      if (!refreshed.ok) return refreshed;
      return fail('CONFLICT', '账本刚被对方更新过，已经刷新到最新内容，请确认后再开新局。');
    } else if (result.error.code === 'NETWORK' || result.error.code === 'SERVER') {
      if (state.snapshot) setState({ sync: 'offline', message: MSG_OFFLINE });
    }
    return result;
  }

  /**
   * 支线互动统一写入：预言 / 贴纸 / 早睡契约 / 吃什么 / 饭票兑现 / 请客记录。
   * 这些字段不影响计分；用 baseRev 严格 CAS，被对方抢先更新时刷新后再点一次即可。
   */
  async function sendPlay(
    action: PlayInput['action'],
    extra: Pick<PlayInput, 'pick' | 'sticker' | 'goal' | 'dish' | 'restaurant' | 'dinedAt'> = {},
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
      const refreshed = await refresh({ silent: true, force: true });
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

  /** 采用服务端已确认的新邀请函：先切本机会话，再用它返回的快照完成状态同步。 */
  function adoptRotatedToken(nextToken: string, nextSnapshot: RemoteSnapshot): Result<void> {
    token = nextToken;
    pendingToken = null;
    cache.clear();
    writeSession({ token: nextToken, playerId: state.playerId, pendingToken: null });
    state = { ...state, token: nextToken };
    return acceptSnapshot(nextSnapshot, nextToken);
  }

  /**
   * 轮换邀请函的难点是“服务端提交成功但响应丢了”：新 token 不能只存在于响应里。
   * 这里先生成 nextToken 并作为 pendingToken 落本机，再请求服务端；失败时用 nextToken
   * 探测服务端是否其实已切换成功。之后旧 token 的 401 也会采用 pendingToken 自动恢复。
   * 如果上次已经留下尚未确认的 pendingToken，先探测它：确认有效就直接采用；只有确认 401
   * 失效后才生成新的 token，绝不能先覆盖再验证。
   */
  async function rotateInvite(): Promise<Result<string>> {
    if (inFlightRotation) return inFlightRotation;
    const rotation = (async (): Promise<Result<string>> => {
      const activeToken = state.token;
      if (!activeToken || !state.snapshot) {
        return fail('UNAUTHORIZED', '账本还没连上，暂时不能换邀请函。');
      }

      if (pendingToken && pendingToken !== activeToken) {
        const candidate = pendingToken;
        const probe = await gateway.getState(candidate);
        if (state.token !== activeToken) {
          // 旧 token 的 401 可能已把本机的 pending 采纳为新会话；响应有效就直接补完这次轮换。
          if (probe.ok && state.token === candidate) {
            pendingToken = null;
            const accepted = acceptSnapshot(probe.value, candidate);
            if (!accepted.ok) return accepted;
            return ok(candidate);
          }
          return fail('CONFLICT', '邀请函刚刚更换，请刷新页面。');
        }
        if (probe.ok) {
          const accepted = adoptRotatedToken(candidate, probe.value);
          if (!accepted.ok) return accepted;
          return ok(candidate);
        }
        if (probe.error.code !== 'UNAUTHORIZED') {
          if (probe.error.code === 'NETWORK' || probe.error.code === 'SERVER') {
            if (state.snapshot) setState({ sync: 'offline', message: MSG_OFFLINE });
          }
          return fail(probe.error.code, probe.error.message);
        }
        // 旧 pending 已被服务端明确拒绝（401），才可以丢弃它并重新生成。
        if (pendingToken === candidate) {
          pendingToken = null;
          persistSession();
        }
      }

      // 等待 pending 探测期间可能已有新的轮询快照落地，提交轮换时使用此刻最新的 baseRev。
      const baseRev = state.snapshot?.rev;
      if (baseRev === undefined) return fail('UNAUTHORIZED', '账本还没连上，暂时不能换邀请函。');
      const nextToken = generateToken();
      if (!isPlausibleInviteToken(nextToken) || nextToken === activeToken) {
        return fail('INTERNAL', '新邀请函生成失败，请刷新页面后再试。');
      }

      pendingToken = nextToken;
      persistSession();

      const result = await gateway.rotateInvite(activeToken, baseRev, nextToken);
      if (state.token !== activeToken) {
        if (result.ok && result.value.token === nextToken && state.token === nextToken) {
          // 轮换期间 401 恢复已采纳了这次 pending；用本次响应里的快照完成同步。
          const accepted = acceptSnapshot(result.value.snapshot, nextToken);
          if (!accepted.ok) return accepted;
          return ok(nextToken);
        }
        return fail('CONFLICT', '邀请函刚刚更换，请刷新页面。');
      }

      if (result.ok) {
        if (result.value.token !== nextToken) {
          pendingToken = null;
          persistSession();
          return fail('SERVER', '新邀请函校验失败，请刷新页面后再试。');
        }
        const accepted = adoptRotatedToken(nextToken, result.value.snapshot);
        if (!accepted.ok) return accepted;
        return ok(nextToken);
      }

      if (result.error.code === 'UNAUTHORIZED') {
        pendingToken = null;
        expireSession(activeToken, result.error);
        return result;
      }

      if (result.error.code === 'CONFLICT') {
        pendingToken = null;
        persistSession();
        const refreshed = await refresh({ silent: true, force: true });
        if (!refreshed.ok) return refreshed;
        return fail('CONFLICT', '账本刚被对方更新过，已经刷新到最新内容，请再换一次邀请函。');
      }

      if (result.error.code === 'NETWORK' || result.error.code === 'SERVER') {
        // 响应可能丢了，但服务端可能已经切换。用新 token 探测一次真实状态。
        const probe = await gateway.getState(nextToken);
        if (state.token !== activeToken) {
          if (probe.ok && state.token === nextToken) {
            pendingToken = null;
            const accepted = acceptSnapshot(probe.value, nextToken);
            if (!accepted.ok) return accepted;
            return ok(nextToken);
          }
          return fail('CONFLICT', '邀请函刚刚更换，请刷新页面。');
        }
        if (probe.ok) {
          const accepted = adoptRotatedToken(nextToken, probe.value);
          if (!accepted.ok) return accepted;
          return ok(nextToken);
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
    })();
    inFlightRotation = rotation;
    try {
      return await rotation;
    } finally {
      if (inFlightRotation === rotation) inFlightRotation = null;
    }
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
    deferredHashToken = null;
    token = null;
    pendingToken = null;
    snapshot = null;
    snapshotOwner = null;
    writeSession({ token: null, playerId: null, pendingToken: null });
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
    saveMealDetails: (roundId: string, details: MealDetailsInput) =>
      sendPlay(
        'dine',
        { restaurant: details.restaurant, dinedAt: details.dinedAt },
        roundId,
      ),
    rotateInvite,
    getEvidenceUrl,
    signOutLocal,
  };
}
