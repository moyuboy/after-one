import { describe, expect, it } from 'vitest';
import {
  addDays,
  clockOf,
  currentNightDate,
  formatClockOfInstant,
  formatDateWithWeekday,
  formatLocalDateTime,
  formatMonthDay,
  formatNumericDate,
  formatSubmittedAt,
  isNextDayClock,
  isSubmissionTimely,
  recordSubmittedAt,
  isValidClockString,
  isValidDateString,
  isValidLocalDateTime,
  ledgerWallTimeToInstant,
  nightDeadlineInstant,
  nightOfLocalDateTime,
  resolveSleptAt,
  sleepClockParts,
  weekdayLabel,
} from './night';
import { localDate } from '../test/fixtures';

describe('夜晚归属：18:00 开夜，到次日 17:59', () => {
  it.each([
    ['2026-12-23T17:59', '2026-12-22'],
    ['2026-12-23T18:00', '2026-12-23'],
    ['2026-12-23T23:59', '2026-12-23'],
    ['2026-12-24T00:00', '2026-12-23'],
    ['2026-12-24T01:00', '2026-12-23'],
    ['2026-12-24T01:01', '2026-12-23'],
    ['2026-12-24T17:59', '2026-12-23'],
    ['2026-12-24T18:00', '2026-12-24'],
  ])('%s → 夜 %s', (sleptAt, expected) => {
    expect(nightOfLocalDateTime(sleptAt)).toBe(expected);
  });

  it('所有 1440 个钟表时间都能在“夜 + 时间”与入睡时刻之间往返', () => {
    for (let hour = 0; hour < 24; hour += 1) {
      for (let minute = 0; minute < 60; minute += 1) {
        const clock = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
        const sleptAt = resolveSleptAt('2026-12-23', clock);
        expect(nightOfLocalDateTime(sleptAt)).toBe('2026-12-23');
        expect(clockOf(sleptAt)).toBe(clock);
        expect(isValidLocalDateTime(sleptAt)).toBe(true);
      }
    }
  });

  it('18:00 整到点切到新一夜', () => {
    expect(currentNightDate(localDate(2026, 12, 24, 17, 59))).toBe('2026-12-23');
    expect(currentNightDate(localDate(2026, 12, 24, 18, 0))).toBe('2026-12-24');
    expect(nightOfLocalDateTime(resolveSleptAt('2026-12-31', '01:26'))).toBe('2026-12-31');
    expect(resolveSleptAt('2026-12-31', '23:58')).toBe('2026-12-31T23:58');
  });
});

describe('纯日历工具', () => {
  it('跨月、跨年、闰年都正确', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2025-02-28', 1)).toBe('2025-03-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('拒绝不存在的日期与时间', () => {
    expect(isValidDateString('2026-02-29')).toBe(false);
    expect(isValidDateString('2024-02-29')).toBe(true);
    expect(isValidDateString('2026-04-31')).toBe(false);
    expect(isValidDateString('2026-13-01')).toBe(false);
    expect(isValidDateString('2026-12-23T00:00')).toBe(false);
    expect(isValidClockString('24:00')).toBe(false);
    expect(isValidClockString('23:60')).toBe(false);
    expect(isValidClockString('01:01')).toBe(true);
    expect(isValidLocalDateTime('2026-12-24T01:01')).toBe(true);
    expect(isValidLocalDateTime('2026-02-30T01:01')).toBe(false);
  });

  it('时间一律按北京时间（UTC+8）理解，不依赖设备时区', () => {
    expect(formatLocalDateTime(new Date('2026-12-23T16:00:00.000Z'))).toBe('2026-12-24T00:00');
    expect(formatLocalDateTime(new Date('2026-12-23T18:00:00.000Z'))).toBe('2026-12-24T02:00');
    expect(currentNightDate(new Date('2026-12-23T18:00:00.000Z'))).toBe('2026-12-23');
    expect(currentNightDate(new Date('2026-12-24T09:59:00.000Z'))).toBe('2026-12-23');
    expect(currentNightDate(new Date('2026-12-24T10:00:00.000Z'))).toBe('2026-12-24');
    expect(formatClockOfInstant(new Date('2026-12-23T18:07:00.000Z'))).toBe('02:07');
    expect(ledgerWallTimeToInstant('2026-12-24T02:07').toISOString()).toBe('2026-12-23T18:07:00.000Z');
  });

  it('凭证截止：该夜次日 18:00（北京时间）；晚一秒就是迟交', () => {
    const deadline = nightDeadlineInstant('2026-12-23');
    expect(deadline.toISOString()).toBe('2026-12-24T10:00:00.000Z');
    expect(isSubmissionTimely('2026-12-23', '2026-12-24T09:59:59.000Z')).toBe(true);
    expect(isSubmissionTimely('2026-12-23', '2026-12-24T10:00:00.000Z')).toBe(true);
    expect(isSubmissionTimely('2026-12-23', '2026-12-24T10:00:01.000Z')).toBe(false);
    expect(isSubmissionTimely('2026-12-23', 'not-a-date')).toBe(false);
  });

  it('格式化函数不经过时区漂移', () => {
    expect(formatLocalDateTime(localDate(2026, 12, 24, 1, 5))).toBe('2026-12-24T01:05');
    expect(formatSubmittedAt('2026-12-24T02:05:00.000Z')).toBe('12月24日 10:05');
    expect(formatMonthDay('2026-12-23')).toBe('12月23日');
    expect(formatNumericDate('2026-02-03')).toBe('02.03');
    expect(weekdayLabel('2026-12-23')).toBe('周三');
    expect(formatDateWithWeekday('2026-12-23')).toBe('12月23日 · 周三');
    expect(isNextDayClock('01:26')).toBe(true);
    expect(isNextDayClock('18:00')).toBe(false);
    expect(isNextDayClock('17:59')).toBe(true);
    expect(sleepClockParts('2026-12-24T01:26')).toEqual({ clock: '01:26', nextDay: true });
    expect(sleepClockParts('2026-12-23T23:40')).toEqual({ clock: '23:40', nextDay: false });
  });

  it('记录交表时间：有图用证据提交时间，无图用首次记时 createdAt，仍按同一截止线判按时', () => {
    const evidence = {
      id: 'ev-photo', sha256: 'a'.repeat(64), mime: 'image/jpeg' as const,
      bytes: 123, width: 100, height: 200, submittedAt: '2026-12-24T10:00:01.000Z',
    };
    const withPhoto = { evidence, createdAt: '2026-12-24T01:00:00.000Z' };
    const withoutPhoto = { evidence: null, createdAt: '2026-12-24T10:00:00.000Z' };
    expect(recordSubmittedAt(withPhoto)).toBe('2026-12-24T10:00:01.000Z');
    expect(recordSubmittedAt(withoutPhoto)).toBe('2026-12-24T10:00:00.000Z');
    expect(isSubmissionTimely('2026-12-23', recordSubmittedAt(withPhoto))).toBe(false);
    expect(isSubmissionTimely('2026-12-23', recordSubmittedAt(withoutPhoto))).toBe(true);
  });
});
