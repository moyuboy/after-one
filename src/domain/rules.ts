import type { PlayerId } from './model';
import { NIGHT_OPEN_HOUR } from './night';

/**
 * 全局唯一规则源：
 * - 每天以 D 日 18:00 开夜；
 * - 次日 01:00 整不算，严格晚于 01:00（按分钟）才算“过点”；
 * - 过点次数更多者请客；平局（含已开账的 0:0）由摸鱼请客。
 */
export const HOUSE_RULE = {
  openHour: NIGHT_OPEN_HOUR,
  cutoffClock: '01:00',
  tiePayer: 'moyu' as PlayerId,
} as const;

/** 从开夜 18:00 起算的分钟数：01:00 整 = 420 分钟。 */
export const LATE_OFFSET_MINUTES = 7 * 60;

export function minutesIntoNight(sleptAt: string): number {
  const hour = Number(sleptAt.slice(11, 13));
  const minute = Number(sleptAt.slice(14, 16));
  return hour >= NIGHT_OPEN_HOUR
    ? (hour - NIGHT_OPEN_HOUR) * 60 + minute
    : (24 - NIGHT_OPEN_HOUR) * 60 + hour * 60 + minute;
}

/** 严格大于 01:00 才算晚睡。 */
export function isLateNight(sleptAt: string): boolean {
  return minutesIntoNight(sleptAt) > LATE_OFFSET_MINUTES;
}

export function isLateClock(clock: string): boolean {
  const hour = Number(clock.slice(0, 2));
  const minute = Number(clock.slice(3, 5));
  const clockMinutes = hour * 60 + minute;
  return hour < NIGHT_OPEN_HOUR && clockMinutes > 60;
}

export type LateLabel = 'late' | 'on-time';

export function sleepLabel(sleptAt: string): LateLabel {
  return isLateNight(sleptAt) ? 'late' : 'on-time';
}
