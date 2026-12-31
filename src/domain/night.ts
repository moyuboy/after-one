/**
 * 账本里的“一夜”：北京时间（UTC+8）D 日 18:00 起，到 D+1 日 17:59 止。
 * sleptAt 统一使用 YYYY-MM-DDTHH:mm 的北京时间墙上时间；全部运算不依赖设备时区。
 * 这样两个人在不同设备、甚至出门旅行时，记的仍是同一张桌子上的时间。
 */

import type { SleepRecord } from './model';

export const NIGHT_OPEN_HOUR = 18;
export const LEDGER_UTC_OFFSET_MINUTES = 8 * 60;
export const LEDGER_TIMEZONE_LABEL = '北京时间';

const OFFSET_MS = LEDGER_UTC_OFFSET_MINUTES * 60_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLOCK_RE = /^(\d{2}):(\d{2})$/;
const DATE_TIME_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/;
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function isValidDateString(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1970 || year > 2999 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function isValidClockString(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = CLOCK_RE.exec(value);
  if (!match) return false;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

export function isValidLocalDateTime(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DATE_TIME_RE.exec(value);
  if (!match) return false;
  return isValidDateString(match[1]) && isValidClockString(match[2]);
}

/** 纯日历加减，不经过运行环境的本地时区。 */
export function addDays(dateString: string, delta: number): string {
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + delta));
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/** 某个入睡时刻属于哪一夜：18:00 及以后归当天，之前归前一天。 */
export function nightOfLocalDateTime(sleptAt: string): string {
  const [nightDatePart, clock] = sleptAt.split('T');
  const hour = Number(clock.slice(0, 2));
  return hour >= NIGHT_OPEN_HOUR ? nightDatePart : addDays(nightDatePart, -1);
}

/** 由“哪一夜 + 钟表时间”得到实际入睡时刻；凌晨与白天的 clock 落到次日。 */
export function resolveSleptAt(nightDate: string, clock: string): string {
  return clock >= '18:00' ? `${nightDate}T${clock}` : `${addDays(nightDate, 1)}T${clock}`;
}

export function clockOf(sleptAt: string): string {
  return sleptAt.slice(11, 16);
}

/** 把真实时刻（Date / 毫秒）格式化为北京时间的墙上时间。 */
export function formatLocalDateTime(date: Date): string {
  const shifted = new Date(date.getTime() + OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}T${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`;
}

/** 北京时间的墙上时间 → 真实时刻（UTC Date），用于截止时间等计算。 */
export function ledgerWallTimeToInstant(wallTime: string): Date {
  const [datePart, clockPart] = wallTime.split('T');
  const [year, month, day] = datePart.split('-').map(Number);
  const [hour, minute] = clockPart.split(':').map(Number);
  return new Date(Date.UTC(year, month - 1, day, hour, minute) - OFFSET_MS);
}

/** 此刻 Beijing 墙上时间的 HH:mm，用于“此刻”快捷填入。 */
export function formatClockOfInstant(now: Date): string {
  return formatLocalDateTime(now).slice(11, 16);
}

/** 当前正在进行的“一夜”：18:00 前仍算前一晚。 */
export function currentNightDate(now: Date): string {
  return nightOfLocalDateTime(formatLocalDateTime(now));
}

export function isFutureSleep(sleptAt: string, now: Date): boolean {
  return sleptAt > formatLocalDateTime(now);
}

/** 一夜的凭证截止时刻：该夜次日 18:00（北京时间）。 */
export function nightDeadlineInstant(nightDate: string): Date {
  return ledgerWallTimeToInstant(`${addDays(nightDate, 1)}T18:00`);
}

/** 提交时刻不晚于截止时刻算“按时交证”；晚交仍可补，但会盖「迟交」章。 */
export function isSubmissionTimely(nightDate: string, submittedAtIso: string): boolean {
  const submitted = Date.parse(submittedAtIso);
  if (Number.isNaN(submitted)) return false;
  return submitted <= nightDeadlineInstant(nightDate).getTime();
}

/**
 * 记录的交表时间：有截图看截图提交时间；没截图时以首次记下时间的 createdAt 为准。
 * 之后只改时间不会改写这个值；补传截图会更新为证据提交时间。
 */
export function recordSubmittedAt(record: Pick<SleepRecord, 'evidence' | 'createdAt'>): string {
  return record.evidence?.submittedAt ?? record.createdAt;
}

export function formatMonthDay(dateString: string): string {
  const [, month, day] = dateString.split('-').map(Number);
  return `${month}月${day}日`;
}

export function formatNumericDate(dateString: string): string {
  const [, month, day] = dateString.split('-').map(Number);
  return `${pad2(month)}.${pad2(day)}`;
}

export function weekdayLabel(dateString: string): string {
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return WEEKDAYS[date.getUTCDay()];
}

export function formatDateWithWeekday(dateString: string): string {
  return `${formatMonthDay(dateString)} · ${weekdayLabel(dateString)}`;
}

/** 钟表时间是否落在次日凌晨/白天（用于在 UI 上补一个“次日”）。 */
export function isNextDayClock(clock: string): boolean {
  return clock < '18:00';
}

export function sleepClockParts(sleptAt: string): { clock: string; nextDay: boolean } {
  const clock = clockOf(sleptAt);
  return { clock, nextDay: isNextDayClock(clock) };
}

/** 把 ISO 提交时刻格式化为北京时间，例如 12月24日 10:05。 */
export function formatSubmittedAt(submittedAtIso: string): string {
  const date = new Date(submittedAtIso);
  if (Number.isNaN(date.getTime())) return '时间未知';
  const wall = formatLocalDateTime(date);
  const [datePart, clock] = wall.split('T');
  return `${formatMonthDay(datePart)} ${clock}`;
}
