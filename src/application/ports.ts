import type { LedgerData, PlayerId } from '../domain/model';
import type { DishId, GoalId, StickerId } from '../domain/play';

export type AppErrorCode =
  | 'VALIDATION'
  | 'VERSION'
  | 'UNAUTHORIZED'
  | 'CONFLICT'
  | 'NOT_FOUND'
  | 'FUTURE'
  | 'ROUND'
  | 'WEEKEND_CLOSED'
  | 'ROUND_NOT_STARTED'
  | 'NON_COMPETING_NIGHT'
  | 'AUTO_WEEKLY'
  | 'TOO_LARGE'
  | 'NETWORK'
  | 'SERVER'
  | 'INTERNAL';

export interface AppError {
  readonly code: AppErrorCode;
  readonly message: string;
}

export type Result<T, E = AppError> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

export function fail(code: AppErrorCode, message: string): Result<never, AppError> {
  return { ok: false, error: { code, message } };
}

export interface RemoteSnapshot {
  readonly rev: number;
  readonly updatedAt: string;
  /** 后端响应时间（ISO UTC）；仅用于校准界面周状态，不进本地缓存。 */
  readonly serverNow?: string;
  readonly data: LedgerData;
}

export interface EvidenceUpload {
  readonly roundId: string;
  readonly playerId: PlayerId;
  readonly nightDate: string;
  readonly clock: string;
  readonly image?: {
    /** 压缩后的 JPEG 原始字节；走二进制请求体，避开网关 100KB 文本请求体限制。 */
    readonly bytes: ArrayBuffer;
    readonly width: number;
    readonly height: number;
  };
}

export interface EvidenceUrl {
  readonly url: string;
  readonly expiresIn: number;
}

/** 请客记录：饭票兑现后再补填餐厅与就餐时间。 */
export interface MealDetailsInput {
  readonly restaurant: string;
  /** 北京时间墙上时间 `YYYY-MM-DDTHH:mm`。 */
  readonly dinedAt: string;
}

/** 支线互动写入：所有字段都走同一张带版本号的原子更新接口。 */
export interface PlayInput {
  readonly action: 'predict' | 'sticker' | 'goal' | 'menu' | 'redeem' | 'dine';
  readonly playerId: PlayerId;
  readonly roundId: string;
  readonly baseRev: number;
  readonly pick?: PlayerId;
  readonly sticker?: StickerId;
  readonly goal?: GoalId | null;
  readonly dish?: DishId;
  readonly restaurant?: string;
  readonly dinedAt?: string;
}

/**
 * 云端账本端口。UI 与领域只依赖这些方法；以后把后端从 CloudBase 换掉，
 * 或加离线队列、另一套账号体系，只替换基础设施实现即可。
 */
export interface LedgerGateway {
  getState(token: string): Promise<Result<RemoteSnapshot>>;
  submitEvidence(token: string, input: EvidenceUpload): Promise<Result<RemoteSnapshot>>;
  updateEvidenceTime(
    token: string,
    input: { playerId: PlayerId; nightDate: string; clock: string; baseRev: number },
  ): Promise<Result<RemoteSnapshot>>;
  deleteEvidence(
    token: string,
    input: { playerId: PlayerId; nightDate: string; baseRev: number },
  ): Promise<Result<RemoteSnapshot>>;
  play(token: string, input: PlayInput): Promise<Result<RemoteSnapshot>>;
  rotateInvite(
    token: string,
    baseRev: number,
    nextToken: string,
  ): Promise<Result<{ token: string; snapshot: RemoteSnapshot }>>;
  getEvidenceUrl(token: string, evidenceId: string): Promise<Result<EvidenceUrl>>;
}

export interface SessionData {
  readonly token: string | null;
  readonly playerId: PlayerId | null;
  /** 轮换邀请函时先生成、待确认的新 token；用于响应丢失后的恢复。 */
  readonly pendingToken?: string | null;
}

export interface SessionStorage {
  read(): SessionData;
  write(session: SessionData): void;
  /**
   * 可选：订阅其他标签页对会话存储的变更（浏览器 storage 事件）。
   * 单标签页/测试实现可以不提供，状态机仍会在收到 401 时从存储中恢复新 token。
   */
  watch?(listener: () => void): () => void;
}

export interface SnapshotCache {
  read(token: string): unknown;
  write(token: string, snapshot: RemoteSnapshot): void;
  clear(): void;
}
