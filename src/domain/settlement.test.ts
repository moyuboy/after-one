import { describe, expect, it } from 'vitest';
import { settle } from './settlement';

describe('请客结算：过点次数多者买单，平局归摸鱼', () => {
  it.each([
    // [摸鱼过点次数, Owen 过点次数, 预期买单人, 是否平局, 差值, 晚睡更多者]
    [5, 4, 'moyu', false, 1, 'moyu'],
    [24, 10, 'moyu', false, 14, 'moyu'],
    [4, 5, 'owen', false, 1, 'owen'],
    [10, 24, 'owen', false, 14, 'owen'],
    [0, 1, 'owen', false, 1, 'owen'],
    [1, 0, 'moyu', false, 1, 'moyu'],
    [0, 0, 'moyu', true, 0, null],
    [1, 1, 'moyu', true, 0, null],
    [4, 4, 'moyu', true, 0, null],
    [9, 9, 'moyu', true, 0, null],
  ] as const)(
    '摸鱼 %i : %i Owen → 买单人 %s，平局 %s，差值 %i',
    (moyu, owen, payer, tie, gap, leader) => {
      const result = settle({ moyu, owen }, true);
      expect(result).toMatchObject({
        late: { moyu, owen },
        hasRecords: true,
        payer,
        tie,
        gap,
        leader,
      });
    },
  );

  it('空账不凭 0:0 讨债，但同样归摸鱼的规则在首条记录后立即生效', () => {
    expect(settle({ moyu: 0, owen: 0 }, false)).toEqual({
      late: { moyu: 0, owen: 0 },
      hasRecords: false,
      tie: false,
      payer: null,
      leader: null,
      gap: 0,
    });
    expect(settle({ moyu: 0, owen: 0 }, true).payer).toBe('moyu');
  });

  it('性质检查：任意有记录组合，买单人总是晚睡次数不少于对方的那位；平局必为摸鱼', () => {
    for (let moyu = 0; moyu <= 20; moyu += 1) {
      for (let owen = 0; owen <= 20; owen += 1) {
        const result = settle({ moyu, owen }, true);
        if (moyu === owen) {
          expect(result.payer).toBe('moyu');
          expect(result.tie).toBe(true);
          expect(result.leader).toBeNull();
        } else if (moyu > owen) {
          expect(result.payer).toBe('moyu');
          expect(result.leader).toBe('moyu');
        } else {
          expect(result.payer).toBe('owen');
          expect(result.leader).toBe('owen');
        }
        expect(result.gap).toBe(Math.abs(moyu - owen));
      }
    }
  });
});
