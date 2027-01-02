import { type LedgerData, type PlayerId } from '../domain/model';
import { addDays, currentNightDate, formatLocalDateTime } from '../domain/night';
import { getWeekInfo, maxNightForWeek, minNightForWeek, weekStartNightAt } from '../domain/week';
import { selectMissedNights, selectNightRecords } from './selectors';

/** 与 EvidenceSheet 及服务端 config.minBackfillNight 保持一致的最早补记夜。 */
export const MIN_BACKFILL_NIGHT = '2025-01-01';

export interface DefaultNightResult {
  readonly nightDate: string;
  /** 本周允许提交的最早夜（周日）。 */
  readonly minNight: string;
  /** 本周允许提交的最晚夜（不超过周四夜，也不超过当前自然夜）。 */
  readonly maxNight: string;
  /** 选中的夜是不是当前自然夜。 */
  readonly isCurrentNight: boolean;
  /** 选中的夜是不是「本周已过、还在补交期内、但本人尚未交」的夜（建议补交提示用）。 */
  readonly isPendingLastNight: boolean;
  /** 给用户看的一行说明。 */
  readonly reason: string;
}

/**
 * 按「周日至周四比拼、周五 18:00 封账」挑选默认提交夜：
 * - 不在提交窗口（周末封账或本周未开账）时，返回本周起始夜并夹紧到 [minNight, maxNight]（UI 会据此禁用提交）。
 * - 开放窗口内：
 *   - 00:00–17:59：currentNight 为昨夜（仍在本周内则默认 currentNight）；
 *   - 18:00–23:59：若昨夜（prevNight）在本周比拼范围内且本人未交，默认补昨夜；否则默认当前夜。
 */
export function selectDefaultNight(data: LedgerData, playerId: PlayerId, now: Date): DefaultNightResult {
  const activeRound = data.rounds.find((round) => round.id === data.activeRoundId) ?? data.rounds[0];
  const currentNight = currentNightDate(now);
  // 旧局没有 startNight 时，与服务端 checkNightWritable 一样以当前自然周起始夜为锚点，
  // 不能拿 currentNight 冒充周日；没有可用的当前局时退回最早可补记日。
  const weekAnchor = activeRound ? activeRound.startNight ?? weekStartNightAt(now) : null;
  const minNight = weekAnchor ? minNightForWeek(weekAnchor) : MIN_BACKFILL_NIGHT;
  const rawMax = weekAnchor ? maxNightForWeek(weekAnchor, currentNight) : currentNight;
  const maxNight = rawMax < minNight ? minNight : rawMax;

  const week = weekAnchor ? getWeekInfo(weekAnchor, now) : null;
  const hour = Number(formatLocalDateTime(now).slice(11, 13));
  const prevNight = addDays(currentNight, -1);
  const prevInWeek = prevNight >= minNight && prevNight <= maxNight;
  const hasPrevRecord = prevInWeek
    ? Boolean(activeRound && selectNightRecords(data, activeRound.id, prevNight)[playerId])
    : false;

  let nightDate: string;
  let isPendingLastNight = false;
  let reason: string;

  if (week && week.status !== 'open') {
    nightDate = week.status === 'not_started' ? minNight : maxNight;
    reason = week.status === 'not_started'
      ? '本周尚未开账（周日 18:00 正式开始）'
      : '周末已封账，周五/周六不比拼，只展示本周结果';
  } else if (hour < 18) {
    nightDate = currentNight;
    reason = hour < 5 ? '现在还是昨夜还没记完' : '补昨夜，正好还没过 18:00';
  } else if (prevInWeek && !hasPrevRecord) {
    nightDate = prevNight;
    isPendingLastNight = true;
    reason = '昨夜还没交，先补上这一夜';
  } else {
    nightDate = currentNight;
    reason = hasPrevRecord ? '昨夜已交，轮到今夜这一夜' : '记当前这一夜';
  }

  nightDate = nightDate < minNight ? minNight : nightDate > maxNight ? maxNight : nightDate;
  return {
    nightDate,
    minNight,
    maxNight,
    isCurrentNight: nightDate === currentNight,
    isPendingLastNight,
    reason,
  };
}

/**
 * 周末封账期补交遗漏夜的入口：返回当前局本人最晚的一个遗漏比拼夜；不可补交或没有遗漏时返回 null。
 * - 仅当 active round 的周状态为 weekend_closed 才可补交（开放期走正常交/改，not_started 不可交）；
 * - 旧局 startNight 为 null 时与服务端一致，以自然周起始夜 weekStartNightAt(now) 作为锚点判断遗漏比拼夜。
 */
export function selectBackfillNight(
  data: LedgerData,
  playerId: PlayerId,
  now: Date,
): string | null {
  const activeRound = data.rounds.find((round) => round.id === data.activeRoundId);
  if (!activeRound) return null;
  const anchor = activeRound.startNight ?? weekStartNightAt(now);
  if (getWeekInfo(anchor, now).status !== 'weekend_closed') return null;
  const missed = selectMissedNights(data, activeRound, playerId, anchor);
  return missed.length > 0 ? missed[missed.length - 1] : null;
}
