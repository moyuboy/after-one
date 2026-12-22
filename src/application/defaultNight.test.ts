import { describe, expect, it } from 'vitest';
import { selectDefaultNight } from './defaultNight';
import { makeLedger, makeRecord, makeRound } from '../test/fixtures';

/** 注意：时间戳用真实 UTC 瞬间表示北京时间墙上时间（UTC+8）。 */
function beijingInstant(isoWall: string): Date {
  const [date, time] = isoWall.split('T');
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hh - 8, mm));
}

describe('默认夜选择：贴合“白天补昨夜、深夜记今夜”的真实习惯', () => {
  it('上午 10:30 醒来：currentNight 仍是昨夜（12-23），默认昨夜且不是 pendingLastNight', () => {
    const data = makeLedger();
    const result = selectDefaultNight(data, 'moyu', beijingInstant('2026-12-24T10:30'));
    expect(result.nightDate).toBe('2026-12-23');
    expect(result.maxNight).toBe('2026-12-23');
    expect(result.isCurrentNight).toBe(true);
    expect(result.isPendingLastNight).toBe(false);
  });

  it('凌晨 02:30 还没睡：currentNight 是今夜（12-23），默认今夜', () => {
    const result = selectDefaultNight(makeLedger(), 'owen', beijingInstant('2026-12-24T02:30'));
    expect(result.nightDate).toBe('2026-12-23');
    expect(result.isCurrentNight).toBe(true);
  });

  it('晚上 19:30 且昨夜未交：默认昨夜 12-23，并标记 isPendingLastNight', () => {
    const result = selectDefaultNight(makeLedger(), 'moyu', beijingInstant('2026-12-24T19:30'));
    expect(result.nightDate).toBe('2026-12-23');
    expect(result.maxNight).toBe('2026-12-24');
    expect(result.isCurrentNight).toBe(false);
    expect(result.isPendingLastNight).toBe(true);
    expect(result.reason).toContain('昨夜还没交');
  });

  it('晚上 19:30 但昨夜自己已交、今晚未交：默认今晚 12-24', () => {
    const data = makeLedger({
      records: [
        makeRecord({
          roundId: 'r1',
          playerId: 'moyu',
          nightDate: '2026-12-23',
          sleptAt: '2026-12-24T01:26',
        }),
      ],
    });
    const result = selectDefaultNight(data, 'moyu', beijingInstant('2026-12-24T19:30'));
    expect(result.nightDate).toBe('2026-12-24');
    expect(result.isCurrentNight).toBe(true);
    expect(result.isPendingLastNight).toBe(false);
    expect(result.reason).toContain('昨夜已交');
  });

  it('不串人：Owen 昨夜已交不代表摸鱼昨夜已交；摸鱼仍默认昨夜待补', () => {
    const data = makeLedger({
      records: [
        makeRecord({
          roundId: 'r1',
          playerId: 'owen',
          nightDate: '2026-12-23',
          sleptAt: '2026-12-24T00:30',
        }),
      ],
    });
    expect(selectDefaultNight(data, 'moyu', beijingInstant('2026-12-24T19:30')).nightDate).toBe('2026-12-23');
    expect(selectDefaultNight(data, 'owen', beijingInstant('2026-12-24T19:30')).nightDate).toBe('2026-12-24');
  });

  it('新开局 startNight 是今天且昨夜属于上一局：即使昨夜未交也不能选到 startNight 之前', () => {
    const data = makeLedger({
      activeRoundId: 'r2',
      rounds: [
        makeRound({ id: 'r1', number: 1, closedAt: '2026-12-24T10:00:00.000Z' }),
        makeRound({ id: 'r2', number: 2, startNight: '2026-12-24' }),
      ],
      records: [
        makeRecord({
          roundId: 'r1',
          playerId: 'moyu',
          nightDate: '2026-12-23',
          sleptAt: '2026-12-24T01:26',
        }),
      ],
    });
    const result = selectDefaultNight(data, 'moyu', beijingInstant('2026-12-24T19:30'));
    expect(result.minNight).toBe('2026-12-24');
    expect(result.nightDate).toBe('2026-12-24');
    expect(result.isPendingLastNight).toBe(false);
  });

  it('17:59 与 18:00 分界精确：17:59 仍记昨夜（currentNight），18:00 后昨夜未交才回退到 prevNight', () => {
    expect(selectDefaultNight(makeLedger(), 'moyu', beijingInstant('2026-12-24T17:59')).nightDate).toBe('2026-12-23');
    expect(selectDefaultNight(makeLedger(), 'moyu', beijingInstant('2026-12-24T18:00')).nightDate).toBe('2026-12-23');
    // 18:00 这一刻 maxNight 已切到 12-24，prevNight=12-23 未交 → 12-23 正是昨夜
    const at18 = selectDefaultNight(makeLedger(), 'moyu', beijingInstant('2026-12-24T18:00'));
    expect(at18.maxNight).toBe('2026-12-24');
    expect(at18.nightDate).toBe('2026-12-23');
    expect(at18.isPendingLastNight).toBe(true);
  });

  it('绝不超过 maxNight 也不低于 minNight', () => {
    for (const hour of [0, 5, 11, 17, 18, 21, 23]) {
      const r = selectDefaultNight(makeLedger(), 'moyu', beijingInstant(`2026-12-24T${String(hour).padStart(2, '0')}:15`));
      expect(r.nightDate >= r.minNight).toBe(true);
      expect(r.nightDate <= r.maxNight).toBe(true);
    }
  });
});
