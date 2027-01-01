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
const MEAL_KEYS = Object.freeze(['redeemedAt', 'redeemedBy', 'restaurant', 'dinedAt']);
const PLAY_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/** 餐厅名最大长度（按 Unicode 码点计，trim 后计算），与前端 src/domain/play.ts 同一口径。 */
const RESTAURANT_MAX_CHARS = 40;
/** 就餐时间：北京时间墙上时间，精确到分钟；不存时区、不做时区换算。 */
const DINED_AT_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/;
const DINE_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DINE_CLOCK_RE = /^(\d{2}):(\d{2})$/;
/** 与前端 RESTAURANT_FORBIDDEN_RE 相同：任何 Unicode 控制字符（Cc）与行/段分隔符（Zl/Zp）。 */
const RESTAURANT_FORBIDDEN_RE = /[\p{Cc}\p{Zl}\p{Zp}]/u;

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

/**
 * 餐厅名是否合法：先去首尾空白，再要求 1–40 个 Unicode 码点，且不含控制字符/换行。
 * play.js 被 ledger.js 依赖，这里不反向 require，日期规则与 ledger.isValidLocalDateTime 保持一致。
 */
function validateRestaurantName(value) {
  if (typeof value !== 'string') return '餐厅名称必须是文字';
  const trimmed = value.trim();
  if (trimmed.length === 0) return '请填写餐厅名称';
  if (RESTAURANT_FORBIDDEN_RE.test(trimmed)) return '餐厅名称不能包含控制字符或换行';
  const length = Array.from(trimmed).length;
  if (length < 1 || length > RESTAURANT_MAX_CHARS) return `餐厅名称最多 ${RESTAURANT_MAX_CHARS} 个字`;
  return null;
}

function isValidDineDate(value) {
  const match = DINE_DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1970 || year > 2999 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isValidDineClock(value) {
  const match = DINE_CLOCK_RE.exec(value);
  if (!match) return false;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

/** 就餐时间是否合法：严格 YYYY-MM-DDTHH:mm 的真实日历时间（北京时间墙上时间，1970–2999）。 */
function validateDinedAt(value) {
  if (typeof value !== 'string') return '就餐时间必须是文字';
  const match = DINED_AT_RE.exec(value);
  if (!match || !isValidDineDate(match[1]) || !isValidDineClock(match[2])) {
    return '就餐时间无效，请按北京时间填写 YYYY-MM-DDTHH:mm 的真实日期时间';
  }
  return null;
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
    // 餐厅与就餐时间是后加的可选字段：旧饭票两者都缺省仍合法；一旦出现就必须同时合法，拒绝只传一半。
    const hasRestaurant = Object.prototype.hasOwnProperty.call(play.meal, 'restaurant');
    const hasDinedAt = Object.prototype.hasOwnProperty.call(play.meal, 'dinedAt');
    if (hasRestaurant !== hasDinedAt) return '请客记录需要同时填写餐厅和就餐时间';
    if (hasRestaurant) {
      const restaurantError = validateRestaurantName(play.meal.restaurant);
      if (restaurantError) return restaurantError;
      const dinedAtError = validateDinedAt(play.meal.dinedAt);
      if (dinedAtError) return dinedAtError;
    }
  }
  return null;
}

module.exports = {
  PLAYERS,
  STICKER_IDS,
  GOAL_IDS,
  DISH_IDS,
  PLAY_KEYS,
  MEAL_KEYS,
  RESTAURANT_MAX_CHARS,
  isPlainObject,
  validateRestaurantName,
  validateDinedAt,
  validateRoundPlay,
};
