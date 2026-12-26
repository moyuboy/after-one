'use strict';

/**
 * 同桌互动（支线玩法）的数据定义与校验，与前端 src/domain/play.ts 保持同一份 ID 列表。
 * 所有字段都挂在某一周的 play 下，可选；缺省 = 没玩过。它们不参与过点/买单结算。
 */

const PLAYERS = Object.freeze(['moyu', 'owen']);
const STICKER_IDS = Object.freeze([
  'early-sleep',
  'wait-you',
  'sleep-first',
  'let-you',
  'word-is-word',
  'no-stubborn',
]);
const GOAL_IDS = Object.freeze(['zero-late', 'three-on-time', 'three-early', 'full-week']);
const DISH_IDS = Object.freeze([
  'bbq',
  'hotpot',
  'beef-noodles',
  'fried-chicken',
  'sushi',
  'malatang',
  'pizza',
  'crayfish',
  'fried-rice',
  'oden',
  'burger',
  'dumplings',
]);
const PLAY_KEYS = Object.freeze(['predictions', 'stickers', 'goals', 'menu', 'meal']);
const MENU_KEYS = Object.freeze(['dish', 'pickedBy', 'pickedAt']);
const MEAL_KEYS = Object.freeze(['redeemedAt', 'redeemedBy']);
const PLAY_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function isPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isTimestamp(value) {
  if (typeof value !== 'string' || !PLAY_UTC_RE.test(value)) return false;
  const parsed = Date.parse(value);
  return !Number.isNaN(parsed) && new Date(parsed).toISOString() === value;
}

/** 返回 null 表示合法；否则返回可读的中文原因。 */
function validateRoundPlay(play) {
  if (!isPlainObject(play)) return '互动数据不是对象';
  if (Object.keys(play).some((key) => !PLAY_KEYS.includes(key))) return '互动数据包含未知字段';

  if (play.predictions !== undefined) {
    if (!isPlainObject(play.predictions)) return '预言数据格式无效';
    for (const [key, value] of Object.entries(play.predictions)) {
      if (!PLAYERS.includes(key) || !PLAYERS.includes(value)) return '预言只能押摸鱼或 Owen';
    }
  }
  if (play.stickers !== undefined) {
    if (!isPlainObject(play.stickers)) return '贴纸数据格式无效';
    for (const [key, value] of Object.entries(play.stickers)) {
      if (!PLAYERS.includes(key) || !STICKER_IDS.includes(value)) return '贴纸编号无效';
    }
  }
  if (play.goals !== undefined) {
    if (!isPlainObject(play.goals)) return '早睡契约格式无效';
    for (const [key, value] of Object.entries(play.goals)) {
      if (!PLAYERS.includes(key)) return '早睡契约玩家无效';
      if (value !== null && !GOAL_IDS.includes(value)) return '早睡契约目标无效';
    }
  }
  if (play.menu !== undefined && play.menu !== null) {
    if (!isPlainObject(play.menu)) return '菜单数据格式无效';
    if (Object.keys(play.menu).some((key) => !MENU_KEYS.includes(key))) return '菜单数据包含未知字段';
    if (!DISH_IDS.includes(play.menu.dish)) return '菜单里没有这道菜';
    if (!PLAYERS.includes(play.menu.pickedBy)) return '摇菜单的玩家无效';
    if (!isTimestamp(play.menu.pickedAt)) return '摇菜单时间无效';
  }
  if (play.meal !== undefined && play.meal !== null) {
    if (!isPlainObject(play.meal)) return '饭票兑现数据格式无效';
    if (Object.keys(play.meal).some((key) => !MEAL_KEYS.includes(key))) return '饭票兑现数据包含未知字段';
    if (!isTimestamp(play.meal.redeemedAt)) return '饭票兑现时间无效';
    if (!PLAYERS.includes(play.meal.redeemedBy)) return '兑现饭票的玩家无效';
  }
  return null;
}

module.exports = {
  PLAYERS,
  STICKER_IDS,
  GOAL_IDS,
  DISH_IDS,
  PLAY_KEYS,
  isPlainObject,
  validateRoundPlay,
};
