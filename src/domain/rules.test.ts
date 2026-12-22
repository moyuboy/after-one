import { describe, expect, it } from 'vitest';
import { resolveSleptAt } from './night';
import { HOUSE_RULE, isLateClock, isLateNight, minutesIntoNight, sleepLabel } from './rules';

describe('凌晨 1 点线：严格晚于 01:00 才算，按分钟计', () => {
  it.each([
    ['18:00', false],
    ['23:59', false],
    ['00:00', false],
    ['00:59', false],
    ['01:00', false],
    ['01:01', true],
    ['01:30', true],
    ['02:00', true],
    ['05:00', true],
    ['12:00', true],
    ['17:59', true],
  ])('夜内 %s 入睡 → late=%s', (clock, expected) => {
    const sleptAt = resolveSleptAt('2026-12-23', clock);
    expect(isLateNight(sleptAt)).toBe(expected);
    expect(isLateClock(clock)).toBe(expected);
    expect(sleepLabel(sleptAt)).toBe(expected ? 'late' : 'on-time');
  });

  it('分钟偏移点：01:00 是 420 分钟，01:01 是 421 分钟', () => {
    expect(minutesIntoNight('2026-12-24T01:00')).toBe(420);
    expect(minutesIntoNight('2026-12-24T01:01')).toBe(421);
    expect(minutesIntoNight('2026-12-23T23:59')).toBe(359);
    expect(minutesIntoNight('2026-12-24T17:59')).toBe(1439);
  });

  it('规则常量只有一个来源：平局归摸鱼', () => {
    expect(HOUSE_RULE).toEqual({ openHour: 18, cutoffClock: '01:00', tiePayer: 'moyu' });
  });
});
