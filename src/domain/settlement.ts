import type { PlayerId } from './model';
import { HOUSE_RULE } from './rules';

export interface LateCounts {
  readonly moyu: number;
  readonly owen: number;
}

export interface Settlement {
  readonly late: LateCounts;
  readonly hasRecords: boolean;
  readonly tie: boolean;
  /** 当前应请客的人；账本完全为空时为 null，不凭 0:0 空账讨债。 */
  readonly payer: PlayerId | null;
  /** 过点次数更多的人（也就是买单人）；平局或空账为 null。 */
  readonly leader: PlayerId | null;
  /** 双方过点次数之差。 */
  readonly gap: number;
}

/**
 * 对赌结算的唯一实现：
 * 过点次数多的人请客；一样多（含 0:0）按 HOUSE_RULE.tiePayer 归摸鱼。
 * 注意：不是“晚睡次数少的人赢”，而是“次数多的人买单”。
 */
export function settle(late: LateCounts, hasRecords: boolean): Settlement {
  const gap = Math.abs(late.moyu - late.owen);
  const equal = late.moyu === late.owen;

  if (!hasRecords) {
    return { late, hasRecords: false, tie: false, payer: null, leader: null, gap };
  }

  const payer: PlayerId = late.moyu >= late.owen ? HOUSE_RULE.tiePayer : 'owen';
  const tie = equal;
  const leader: PlayerId | null = tie ? null : late.moyu > late.owen ? 'moyu' : 'owen';

  return { late, hasRecords: true, tie, payer, leader, gap };
}
