import { describe, expect, it } from 'vitest';
import {
  getWeekInfo,
  isCompetingWeekday,
  isNightInCompetingWeek,
  maxNightForWeek,
  weekStartNightAt,
  competingNightsOfWeek,
} from './week';

function bj(isoWall: string): Date {
  const [d, t] = isoWall.split('T');
  const [y, m, day] = d.split('-').map(Number);
  const [hh, mm] = t.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, day, hh - 8, mm));
}

describe('按自然工作周比拼规则（周日~周四比拼，周五六休息，周日 18:00 自动开新周）', () => {
  it('周夜判定：周日~周四算比拼夜，周五、周六不算', () => {
    // 2026-12-20 是周日
    expect(weekdayOf(2026, 12, 20)).toBe(0);
    expect(isCompetingWeekday('2026-12-20')).toBe(true); // 周日夜
    expect(isCompetingWeekday('2026-12-21')).toBe(true); // 周一夜
    expect(isCompetingWeekday('2026-12-24')).toBe(true); // 周四夜
    expect(isCompetingWeekday('2026-12-25')).toBe(false); // 周五夜
    expect(isCompetingWeekday('2026-12-26')).toBe(false); // 周六夜
  });

  it('一周起始夜判定：以周日 18:00 为切周时刻', () => {
    // 周五 12-25 凌晨 02:40 → 当前夜是 12-24(周四)，属于 12-20 这一周
    expect(weekStartNightAt(bj('2026-12-25T02:40'))).toBe('2026-12-20');
    // 周五 12-25 17:59（周四夜还没结束）→ 仍是 12-20 这一周
    expect(weekStartNightAt(bj('2026-12-25T17:59'))).toBe('2026-12-20');
    // 周五 12-25 18:00 封账后（进入周五晚）→ 仍显示 12-20 这一周的结果，直到周日
    expect(weekStartNightAt(bj('2026-12-25T18:00'))).toBe('2026-12-20');
    // 周六晚上 → 仍是 12-20 这一周
    expect(weekStartNightAt(bj('2026-12-26T23:00'))).toBe('2026-12-20');
    // 周日凌晨 00:30（周六夜还没睡）→ 仍是上一周 12-20
    expect(weekStartNightAt(bj('2026-12-27T00:30'))).toBe('2026-12-20');
    // 周日 17:59（白天补交最后一刻）→ 仍是上一周 12-20？注意：周日凌晨 00:00~17:59 currentNightDate 是周六!
    expect(weekStartNightAt(bj('2026-12-27T17:59'))).toBe('2026-12-20');
    // 周日 18:00 → 新的一周 12-27 开始！
    expect(weekStartNightAt(bj('2026-12-27T18:00'))).toBe('2026-12-27');
    // 周一 10:00（currentNight=周日 12-27）→ 本周 12-27
    expect(weekStartNightAt(bj('2026-12-28T10:00'))).toBe('2026-12-27');
  });

  it('开账与封账窗口：not_started → open → weekend_closed', () => {
    const start = '2026-12-27'; // 周日
    expect(getWeekInfo(start, bj('2026-12-27T17:59')).status).toBe('not_started');
    expect(getWeekInfo(start, bj('2026-12-27T18:00')).status).toBe('open');
    // 周四晚入睡夜 12-31 到周五 18:00 前都能交
    expect(getWeekInfo(start, bj('2027-01-01T17:59')).status).toBe('open');
    expect(getWeekInfo(start, bj('2027-01-01T18:00')).status).toBe('open'); // 18:00 整算按时
    expect(getWeekInfo(start, new Date(bj('2027-01-01T18:00').getTime() + 60_000)).status).toBe('weekend_closed'); // 18:01 封账
    expect(getWeekInfo(start, bj('2027-01-03T17:59')).status).toBe('weekend_closed');
    expect(getWeekInfo('2027-01-03', bj('2027-01-03T18:00')).status).toBe('open');
  });

  it('只允许提交本周内的周日至周四夜，跨周或周五/周六夜都被拒', () => {
    const start = '2026-12-20'; // 周日
    expect(isNightInCompetingWeek('2026-12-20', start)).toBe(true);
    expect(isNightInCompetingWeek('2026-12-24', start)).toBe(true);
    expect(isNightInCompetingWeek('2026-12-25', start)).toBe(false); // 周五夜不在内
    expect(isNightInCompetingWeek('2026-12-26', start)).toBe(false); // 周六夜不在内
    expect(isNightInCompetingWeek('2026-12-19', start)).toBe(false); // 上一周
    expect(isNightInCompetingWeek('2026-12-27', start)).toBe(false); // 下一周
    expect(maxNightForWeek('2026-12-20', '2026-12-25')).toBe('2026-12-24');
    expect(competingNightsOfWeek('2026-12-20')).toEqual([
      '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24',
    ]);
  });

  it('isNightInCompetingWeek 额外要求目标夜本身是周日~周四（防御非周日 startNight）', () => {
    // 防御性调用：startNight 非周日时日期区间会罩住周五/周六，但这两天仍不算比拼夜。
    expect(isNightInCompetingWeek('2026-12-23', '2026-12-23')).toBe(true); // 周三
    expect(isNightInCompetingWeek('2026-12-24', '2026-12-23')).toBe(true); // 周四
    expect(isNightInCompetingWeek('2026-12-25', '2026-12-23')).toBe(false); // 周五
    expect(isNightInCompetingWeek('2026-12-26', '2026-12-23')).toBe(false); // 周六
  });

  it('weekStartNightAt 在周末指向刚结束这一周的周日，下周日 18:00 后指向新周周日', () => {
    // 2026-12-26 周六 12:00 北京 → 起始夜 2026-12-20
    expect(weekStartNightAt(new Date('2026-12-26T04:00:00.000Z'))).toBe('2026-12-20');
    // 2026-12-27 周日 17:59 北京仍属上周周末；18:00 进入新周
    expect(weekStartNightAt(new Date('2026-12-27T09:59:00.000Z'))).toBe('2026-12-20');
    expect(weekStartNightAt(new Date('2026-12-27T10:00:00.000Z'))).toBe('2026-12-27');
  });
});

function weekdayOf(y: number, m: number, d: number): number {
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
