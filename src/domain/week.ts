/**
 * 2 号桌「自然工作周」规则（与 server/src/week.js 保持一致）：
 * - 一周从「周日 18:00」开始，到下周日 18:00 结束。
 * - 比拼夜共 5 个：周日、周一、周二、周三、周四（因为周一~周五要上班）。
 * - 周五晚、周六晚不纳入比拼。
 * - 交凭证开放时间：周日 18:00 ～ 周五 18:00（周五 18:00 整是周四夜按时交的截止线，含整点可交）。
 * - 周末封账休息：周五 18:00 ～ 下周日 18:00 关闭交凭证，只展示本周比拼结果；到周日 18:00 自动封账上一周并开启新一周。
 */
import { addDays, currentNightDate, formatLocalDateTime, ledgerWallTimeToInstant } from './night';

export const WEEK_COMPETING_NIGHTS = 5; // 周日(0) ~ 周四(4)

export type WeekPhase = 'not_started' | 'open' | 'weekend_closed';

export interface WeekInfo {
  /** 本周起始夜（周日日期 YYYY-MM-DD）。 */
  readonly startNight: string;
  /** 本周最后一个比拼夜（周四日期 YYYY-MM-DD）。 */
  readonly endNight: string;
  readonly status: WeekPhase;
  readonly isOpen: boolean;
  readonly startInstant: Date;
  readonly closeInstant: Date; // 周五 18:00
  readonly nextStartInstant: Date; // 下周日 18:00
}

/** 返回 dayString 是星期几（0=周日，1=周一 ... 6=周六）。 */
export function weekdayOfDate(dayString: string): number {
  const [y, m, d] = dayString.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function isCompetingWeekday(nightDate: string): boolean {
  const w = weekdayOfDate(nightDate);
  return w >= 0 && w <= 4;
}

/** 任意时刻所属的「本周起始夜」（周日日期）：以周日 18:00 为分界。 */
export function weekStartNightAt(now: Date): string {
  const wall = formatLocalDateTime(now);
  const night = currentNightDate(now); // 18:00 切夜
  const w = weekdayOfDate(night); // night 的星期几（0=周日 ... 6=周六）
  void wall;
  // night 为周日(0)..周四(4) → 本周起始就是该夜往前退 w 天的周日；
  // night 为周五(5) / 周六(6) → 仍属于刚过去的这一周（周末休息期），下周日 18:00 才切到下一周。
  return addDays(night, -w);
}

/** 给定某一轮的起始夜 startNight（周日日期）与当前时刻 now，计算本周状态。 */
export function getWeekInfo(startNight: string, now: Date): WeekInfo {
  const startInstant = ledgerWallTimeToInstant(`${startNight}T18:00`);
  const closeInstant = ledgerWallTimeToInstant(`${addDays(startNight, WEEK_COMPETING_NIGHTS)}T18:00`); // 周五 18:00
  const nextStartInstant = ledgerWallTimeToInstant(`${addDays(startNight, 7)}T18:00`); // 下周日 18:00
  const nowMs = now.getTime();

  let status: WeekPhase;
  if (nowMs < startInstant.getTime()) {
    status = 'not_started';
  } else if (nowMs <= closeInstant.getTime()) {
    // 周五 18:00 整仍算按时（与 nightDeadlineInstant 的 <= 截止一致），18:01 起封账
    status = 'open';
  } else {
    status = 'weekend_closed';
  }

  return {
    startNight,
    endNight: addDays(startNight, WEEK_COMPETING_NIGHTS - 1),
    status,
    isOpen: status === 'open',
    startInstant,
    closeInstant,
    nextStartInstant,
  };
}

/** 判断 nightDate 是否属于该周允许比拼/提交的 5 个夜（周日至周四）。 */
export function isNightInCompetingWeek(nightDate: string, startNight: string): boolean {
  return (
    isCompetingWeekday(nightDate) &&
    nightDate >= startNight &&
    nightDate <= addDays(startNight, WEEK_COMPETING_NIGHTS - 1)
  );
}

/** 该轮最早可提交日期（min）：本周起始夜（周日）。 */
export function minNightForWeek(startNight: string): string {
  return startNight;
}

/** 该轮最晚可提交日期（max）：本周最后一个比拼夜（周四）与当前夜 currentNight 取较小者。 */
export function maxNightForWeek(startNight: string, currentNight: string): string {
  const endNight = addDays(startNight, WEEK_COMPETING_NIGHTS - 1);
  return currentNight < endNight ? currentNight : endNight;
}

/** 一周 5 个比拼夜（周日→周四，按时间正序）。 */
export function competingNightsOfWeek(startNight: string): readonly string[] {
  return Array.from({ length: WEEK_COMPETING_NIGHTS }, (_, i) => addDays(startNight, i));
}

/** 给用户看的「什么时候恢复交凭证」提示。 */
export function weekClosedMessage(startNight: string): string {
  const openTime = `${formatMonthDayShort(addDays(startNight, 7))}（周日）18:00`;
  const closeTime = `${formatMonthDayShort(addDays(startNight, WEEK_COMPETING_NIGHTS))}（周五）18:00`;
  return `比拼只在周日至周四这 5 个夜进行；${closeTime} 封账后周末休息，${openTime} 起交新一周凭证。`;
}

function formatMonthDayShort(day: string): string {
  const [, m, d] = day.split('-').map(Number);
  return `${m}.${d}`;
}
