import type { PlayerId } from './model';
import { isValidLocalDateTime } from './night';

/**
 * 同桌互动（支线玩法）的纯数据定义。
 * 全部挂在「某一周」的 play 可选字段里，不参与过点统计与买单结算；
 * 旧账本没有 play 字段时按「这周还没玩过任何支线」处理。
 * 与 server/src/play.js 中的 ID 列表保持一致。
 */

export const STICKER_CHOICES = [
  { id: 'early-sleep', text: '这周我必早睡', tone: 'green' },
  { id: 'wait-you', text: '坐等你请', tone: 'yellow' },
  { id: 'sleep-first', text: '先睡为敬', tone: 'blue' },
  { id: 'let-you', text: '让让你', tone: 'pink' },
  { id: 'word-is-word', text: '说到做到', tone: 'orange' },
  { id: 'no-stubborn', text: '不熬夜，不嘴硬', tone: 'purple' },
] as const;

export type StickerId = (typeof STICKER_CHOICES)[number]['id'];
export type StickerTone = (typeof STICKER_CHOICES)[number]['tone'];

export const GOAL_CHOICES = [
  { id: 'zero-late', name: '本周 0 过点', hint: '交过凭证，且一次都没晚过 01:00' },
  { id: 'three-on-time', name: '至少 3 夜准点', hint: '3 夜都不晚于 01:00 入睡' },
  { id: 'three-early', name: '至少 3 夜 00:30 前睡', hint: '3 夜都在 00:30（含）前入睡' },
  { id: 'full-week', name: '5 夜全勤', hint: '本周 5 个比拼夜，每夜都交上本人凭证' },
] as const;

export type GoalId = (typeof GOAL_CHOICES)[number]['id'];

export const DISH_CHOICES = [
  { id: 'bbq', name: '烧烤' },
  { id: 'hotpot', name: '火锅' },
  { id: 'beef-noodles', name: '牛肉面' },
  { id: 'fried-chicken', name: '炸鸡奶茶' },
  { id: 'sushi', name: '日料' },
  { id: 'malatang', name: '麻辣烫' },
  { id: 'pizza', name: '披萨' },
  { id: 'crayfish', name: '小龙虾' },
  { id: 'fried-rice', name: '炒饭例汤' },
  { id: 'oden', name: '关东煮' },
  { id: 'burger', name: '汉堡' },
  { id: 'dumplings', name: '饺子' },
] as const;

export type DishId = (typeof DISH_CHOICES)[number]['id'];

export const STICKER_IDS: readonly StickerId[] = STICKER_CHOICES.map((item) => item.id);
export const GOAL_IDS: readonly GoalId[] = GOAL_CHOICES.map((item) => item.id);
export const DISH_IDS: readonly DishId[] = DISH_CHOICES.map((item) => item.id);

/** 请客记录里餐厅名的最大长度（按 Unicode 码点计，trim 后计算）。 */
export const RESTAURANT_MAX_LENGTH = 40;
/** 就餐时间的规范写法：北京时间墙上时间，精确到分钟。 */
export const DINED_AT_FORMAT = 'YYYY-MM-DDTHH:mm';

const RESTAURANT_FORBIDDEN_RE = /[\p{Cc}\p{Zl}\p{Zp}]/u;

/**
 * 餐厅名是否合法：先 trim，再要求 1..40 个 Unicode 字符，且不含控制字符/换行。
 * 存库与比较时使用 trim 后的值（见 parseRoundPlay）。
 */
export function isValidRestaurantName(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length === 0 || RESTAURANT_FORBIDDEN_RE.test(trimmed)) return false;
  const length = Array.from(trimmed).length;
  return length >= 1 && length <= RESTAURANT_MAX_LENGTH;
}

/** 就餐时间是否合法：必须是真实存在的日历时间，严格 `YYYY-MM-DDTHH:mm`（北京时间墙上时间）。 */
export function isValidDinedAt(value: unknown): value is string {
  return isValidLocalDateTime(value);
}

export interface MenuPick {
  readonly dish: DishId;
  readonly pickedBy: PlayerId;
  readonly pickedAt: string;
}

export interface MealTicketState {
  readonly redeemedAt: string;
  readonly redeemedBy: PlayerId;
  /** 请客记录：餐厅名（trim 后 1..40 个 Unicode 字符）；旧饭票可缺省。 */
  readonly restaurant?: string;
  /** 请客记录：就餐时间（北京时间墙上时间 `YYYY-MM-DDTHH:mm`）；旧饭票可缺省。 */
  readonly dinedAt?: string;
}

/** 一周的互动记录；所有子字段都是可选的，缺省即未参与。 */
export interface RoundPlay {
  /** 各人押本周谁买单：值为预测的付款人。押完封票，周末揭晓。 */
  readonly predictions?: Partial<Record<PlayerId, PlayerId>>;
  /** 各人本周选的预设贴纸，交凭证周期内可换。 */
  readonly stickers?: Partial<Record<PlayerId, StickerId>>;
  /** 各人本周的早睡契约目标；null 表示不设目标。 */
  readonly goals?: Partial<Record<PlayerId, GoalId | null>>;
  /** 周末封账后摇出的「这顿吃什么」。 */
  readonly menu?: MenuPick | null;
  /** 本周饭票兑现记录；有记录且买单人确定后才有饭票。 */
  readonly meal?: MealTicketState | null;
}

export function stickerChoice(id: string | undefined): (typeof STICKER_CHOICES)[number] | undefined {
  return STICKER_CHOICES.find((item) => item.id === id);
}

export function goalChoice(id: string | undefined): (typeof GOAL_CHOICES)[number] | undefined {
  return GOAL_CHOICES.find((item) => item.id === id);
}

export function dishChoice(id: string | undefined): (typeof DISH_CHOICES)[number] | undefined {
  return DISH_CHOICES.find((item) => item.id === id);
}

export function isStickerId(value: unknown): value is StickerId {
  return typeof value === 'string' && (STICKER_IDS as readonly string[]).includes(value);
}

export function isGoalId(value: unknown): value is GoalId {
  return typeof value === 'string' && (GOAL_IDS as readonly string[]).includes(value);
}

export function isDishId(value: unknown): value is DishId {
  return typeof value === 'string' && (DISH_IDS as readonly string[]).includes(value);
}
