import type { RoundPlay } from './play';

export const SCHEMA_VERSION = 1 as const;
export const APP_ID = 'after-one' as const;

export const PLAYERS = ['moyu', 'owen'] as const;
export type PlayerId = (typeof PLAYERS)[number];

export interface PlayerMeta {
  readonly id: PlayerId;
  readonly name: string;
  readonly latin: string;
  readonly tableNote: string;
}

export const PLAYER_META: Record<PlayerId, PlayerMeta> = {
  moyu: { id: 'moyu', name: '摸鱼', latin: 'MOYU', tableNote: '2号桌 · 常客 A' },
  owen: { id: 'owen', name: 'Owen', latin: 'OWEN', tableNote: '2号桌 · 常客 B' },
};

export function isPlayerId(value: unknown): value is PlayerId {
  return value === 'moyu' || value === 'owen';
}

export function otherPlayer(playerId: PlayerId): PlayerId {
  return playerId === 'moyu' ? 'owen' : 'moyu';
}

export const EVIDENCE_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type EvidenceMime = (typeof EVIDENCE_MIMES)[number];

/**
 * 已交屏幕使用时间截图的元数据。图片字节只存在受保护的云存储里，
 * 账本只保存摘要、体积与提交时间；读取原图要换取 10 分钟有效的临时 URL。
 */
export interface EvidenceMeta {
  readonly id: string;
  readonly sha256: string;
  readonly mime: EvidenceMime;
  readonly bytes: number;
  readonly width: number;
  readonly height: number;
  /** 提交成功的真实时刻（ISO UTC），用于「按时 / 迟交」盖章。 */
  readonly submittedAt: string;
}

/**
 * 一条已入账的入睡记录：截图可选，有图时带 EvidenceMeta，没截图时为 null；两种都按入睡时间参与统计。
 * sleptAt 是按北京时间理解的当地墙上时间；换设备时区不会改写历史归属。
 */
export interface SleepRecord {
  readonly id: string;
  readonly roundId: string;
  readonly playerId: PlayerId;
  readonly nightDate: string;
  readonly sleptAt: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly evidence: EvidenceMeta | null;
}

/** 一局对赌。startNight 为 null 表示第一局，可从任意过去夜晚补起。 */
export interface Round {
  readonly id: string;
  readonly number: number;
  readonly createdAt: string;
  readonly closedAt: string | null;
  readonly startNight: string | null;
  /** 本周支线互动（预言 / 贴纸 / 早睡契约 / 菜单 / 饭票兑现）；旧数据可缺省。 */
  readonly play?: RoundPlay;
}

export interface LedgerData {
  readonly schemaVersion: typeof SCHEMA_VERSION;
  readonly activeRoundId: string;
  readonly rounds: readonly Round[];
  readonly records: readonly SleepRecord[];
}

export interface SaveEvidenceInput {
  readonly roundId: string;
  readonly playerId: PlayerId;
  readonly nightDate: string;
  readonly clock: string;
  readonly image: {
    readonly base64: string;
    readonly width: number;
    readonly height: number;
  };
}

export function getRound(data: LedgerData, roundId: string): Round | undefined {
  return data.rounds.find((round) => round.id === roundId);
}

export function getActiveRound(data: LedgerData): Round {
  const round = getRound(data, data.activeRoundId);
  if (!round) {
    throw new Error(`账本损坏：找不到当前局 ${data.activeRoundId}`);
  }
  return round;
}

export function findRecordByEvidence(
  data: LedgerData,
  evidenceId: string,
): SleepRecord | undefined {
  return data.records.find((record) => record.evidence?.id === evidenceId);
}

export function formatRoundNumber(roundNumber: number): string {
  return String(roundNumber).padStart(2, '0');
}
