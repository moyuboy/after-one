import { describe, expect, it } from 'vitest';
import {
  DISH_CHOICES,
  DISH_IDS,
  DINED_AT_FORMAT,
  GOAL_CHOICES,
  GOAL_IDS,
  RESTAURANT_MAX_LENGTH,
  STICKER_CHOICES,
  STICKER_IDS,
  dishChoice,
  goalChoice,
  isDishId,
  isGoalId,
  isStickerId,
  isValidDinedAt,
  isValidRestaurantName,
  stickerChoice,
} from './play';

function expectUniqueIds(choices: readonly { id: string }[]): void {
  const ids = choices.map((item) => item.id);
  expect(new Set(ids).size).toBe(ids.length);
}

describe('支线玩法选项表', () => {
  it('贴纸、目标、菜品数量与 id 唯一', () => {
    expect(STICKER_CHOICES).toHaveLength(6);
    expect(GOAL_CHOICES).toHaveLength(4);
    expect(DISH_CHOICES).toHaveLength(12);
    expectUniqueIds(STICKER_CHOICES);
    expectUniqueIds(GOAL_CHOICES);
    expectUniqueIds(DISH_CHOICES);
    expect(STICKER_IDS).toHaveLength(STICKER_CHOICES.length);
    expect(GOAL_IDS).toHaveLength(GOAL_CHOICES.length);
    expect(DISH_IDS).toHaveLength(DISH_CHOICES.length);
  });

  it('goal 的 4 个 id 与约定的 id 集合一致', () => {
    expect(GOAL_IDS).toEqual(['zero-late', 'three-on-time', 'three-early', 'full-week']);
  });

  it('stickerChoice 命中返回对应选项，未知 id 与 undefined 返回 undefined', () => {
    for (const item of STICKER_CHOICES) {
      expect(stickerChoice(item.id)).toEqual(item);
    }
    expect(stickerChoice('not-a-sticker')).toBeUndefined();
    expect(stickerChoice('')).toBeUndefined();
    expect(stickerChoice(undefined)).toBeUndefined();
  });

  it('goalChoice 命中返回对应选项，未知 id 与 undefined 返回 undefined', () => {
    for (const item of GOAL_CHOICES) {
      expect(goalChoice(item.id)).toEqual(item);
    }
    expect(goalChoice('not-a-goal')).toBeUndefined();
    expect(goalChoice('')).toBeUndefined();
    expect(goalChoice(undefined)).toBeUndefined();
  });

  it('dishChoice 命中返回对应选项，未知 id 与 undefined 返回 undefined', () => {
    for (const item of DISH_CHOICES) {
      expect(dishChoice(item.id)).toEqual(item);
    }
    expect(dishChoice('not-a-dish')).toBeUndefined();
    expect(dishChoice('')).toBeUndefined();
    expect(dishChoice(undefined)).toBeUndefined();
  });

  it('isStickerId 只接受贴纸表内的字符串', () => {
    for (const item of STICKER_CHOICES) expect(isStickerId(item.id)).toBe(true);
    for (const bad of ['unknown', '', ' early-sleep', 'EARLY-SLEEP', undefined, null, 42, {}, []]) {
      expect(isStickerId(bad)).toBe(false);
    }
  });

  it('isGoalId 只接受目标表内的字符串', () => {
    for (const item of GOAL_CHOICES) expect(isGoalId(item.id)).toBe(true);
    for (const bad of ['unknown', '', 'zero-late ', 'FULL-WEEK', undefined, null, 42, {}, []]) {
      expect(isGoalId(bad)).toBe(false);
    }
  });

  it('isDishId 只接受菜品表内的字符串', () => {
    for (const item of DISH_CHOICES) expect(isDishId(item.id)).toBe(true);
    for (const bad of ['unknown', '', ' BBQ', 'hotpot ', undefined, null, 42, {}, []]) {
      expect(isDishId(bad)).toBe(false);
    }
  });

  it('请客记录常量与约定一致', () => {
    expect(RESTAURANT_MAX_LENGTH).toBe(40);
    expect(DINED_AT_FORMAT).toBe('YYYY-MM-DDTHH:mm');
  });

  it('isValidRestaurantName：trim 后 1..40 个 Unicode 字符，拒绝空/超长/控制字符与换行', () => {
    const valid = [
      '海底捞',
      ' 海底捞 ',
      'A',
      'a'.repeat(40),
      '  ' + 'a'.repeat(40) + '  ',
      '🔥'.repeat(40), // 40 个 emoji = 80 个 UTF-16 code unit，但仍是 40 个 Unicode 字符
      '烧烤 火锅',
      '海底捞（万象城店）',
      'Café & Bar',
    ];
    for (const value of valid) expect(isValidRestaurantName(value)).toBe(true);

    const invalid: unknown[] = [
      '',
      '   ',
      'a'.repeat(41),
      '🔥'.repeat(41),
      '烧\n烤',
      '烧\r烤',
      '烧\t烤',
      '烧\u0000烤',
      '烧\u007f烤',
      '烧\u0085烤',
      '烧\u2028烤',
      '烧\u2029烤',
      null,
      undefined,
      42,
      {},
      [],
    ];
    for (const value of invalid) expect(isValidRestaurantName(value)).toBe(false);
  });

  it('isValidDinedAt：只接受严格分钟格式的真实日历时间（北京时间墙上时间）', () => {
    const valid = [
      '2026-12-25T19:30',
      '2026-01-01T00:00',
      '2026-12-31T23:59',
      '2028-02-29T12:00', // 闰年 2 月 29 日真实存在
    ];
    for (const value of valid) expect(isValidDinedAt(value)).toBe(true);

    const invalid: unknown[] = [
      '',
      '2026-12-25',
      '19:30',
      '2026-12-25T19:30:00', // 带秒
      '2026-12-25T19:30:00.000Z',
      '2026-12-25T19:30Z',
      '2026-12-25T19:30+08:00',
      '2026-12-25 19:30',
      '2026-12-25t19:30',
      '2026-12-25T9:30',
      '2026-12-25T19:3',
      '2026-12-25T24:00',
      '2026-12-25T19:60',
      '2026-02-30T19:30',
      '2026-02-29T19:30', // 平年没有 2 月 29 日
      '2026-13-01T19:30',
      '2026-12-25T19:30 ',
      ' 2026-12-25T19:30',
      null,
      undefined,
      20261225,
      {},
    ];
    for (const value of invalid) expect(isValidDinedAt(value)).toBe(false);
  });
});
