import { describe, expect, it } from 'vitest';
import {
  DISH_CHOICES,
  DISH_IDS,
  GOAL_CHOICES,
  GOAL_IDS,
  STICKER_CHOICES,
  STICKER_IDS,
  dishChoice,
  goalChoice,
  isDishId,
  isGoalId,
  isStickerId,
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
});
