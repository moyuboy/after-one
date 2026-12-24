import { describe, expect, it } from 'vitest';
import { settle } from '../domain/settlement';
import { getBarAriaLabel, getBillCopy, getGapLabel } from './billPresentation';

describe('对账单展示：只消费 Settlement，不重算规则', () => {
  it('空账：还没开张，不讨债', () => {
    const settlement = settle({ moyu: 0, owen: 0 }, false);
    expect(getBillCopy(settlement)).toMatchObject({ payerName: '还没开张', payerId: null, title: '还没落座' });
    expect(getGapLabel(settlement)).toBe('还没开单');
    expect(getBarAriaLabel(settlement)).toBe('还没有过点记录');
  });

  it('未开账 / 周末封账的空账：不写「还没落座 / 先交第一张」，也不讨债', () => {
    const settlement = settle({ moyu: 0, owen: 0 }, false);
    const pending = getBillCopy(settlement, 'not_started');
    expect(pending).toMatchObject({ payerName: '还没开账', payerId: null, title: '等开账' });
    expect(pending.verdict).not.toContain('先交第一张');
    expect(getGapLabel(settlement, 'not_started')).toBe('还没开账');

    const closed = getBillCopy(settlement, 'weekend_closed');
    expect(closed).toMatchObject({ payerName: '还没开张', payerId: null, title: '周末休息' });
    expect(closed.verdict).toContain('周末休息');
    // 已开账（有记录）后的账单结论不受周状态影响
    const opened = settle({ moyu: 2, owen: 1 }, true);
    expect(getBillCopy(opened, 'weekend_closed')).toEqual(getBillCopy(opened, 'open'));
  });

  it('开账后的 0:0：进度条说“平手”而不是“还没开单”，并按老规矩归摸鱼请', () => {
    const settlement = settle({ moyu: 0, owen: 0 }, true);
    const copy = getBillCopy(settlement);
    expect(copy.payerName).toBe('摸鱼');
    expect(copy.payerId).toBe('moyu');
    expect(copy.title).toBe('老规矩本人');
    expect(copy.verdict).toContain('0 : 0，平局');
    expect(copy.verdict).toContain('摸鱼请');
    expect(getGapLabel(settlement)).toBe('平手 · 0 : 0');
    expect(getBarAriaLabel(settlement)).toBe('双方都还没有过点记录，暂时平手');
  });

  it('摸鱼多熬：买单人就是摸鱼；Owen 多熬：买单人就是 Owen', () => {
    const moyuLeads = settle({ moyu: 5, owen: 4 }, true);
    expect(getBillCopy(moyuLeads)).toMatchObject({ payerName: '摸鱼', payerId: 'moyu', title: '账单快递员' });
    expect(getBillCopy(moyuLeads).verdict).toContain('摸鱼比 Owen 多熬了 1 晚');
    expect(getBillCopy(moyuLeads).verdict).toContain('这顿摸鱼请');
    expect(getGapLabel(moyuLeads)).toBe('相差 1 次');
    expect(getBarAriaLabel(moyuLeads)).toContain('摸鱼 5 次，Owen 4 次');

    const owenLeads = settle({ moyu: 3, owen: 7 }, true);
    expect(getBillCopy(owenLeads)).toMatchObject({ payerName: 'Owen', payerId: 'owen', title: '开饭报幕员' });
    expect(getBillCopy(owenLeads).verdict).toContain('Owen 比摸鱼多熬了 4 晚');
    expect(getBillCopy(owenLeads).verdict).toContain('这顿 Owen 请');
  });

  it('平局：不管次数多少都由摸鱼买单、盖老规矩本人章', () => {
    for (const value of [1, 2, 4, 9]) {
      const settlement = settle({ moyu: value, owen: value }, true);
      const copy = getBillCopy(settlement);
      expect(copy.payerName).toBe('摸鱼');
      expect(copy.title).toBe('老规矩本人');
      expect(copy.verdict).toContain(`${value} : ${value}，平局`);
      expect(getGapLabel(settlement)).toBe(`平手 · ${value} : ${value}`);
    }
  });
});
