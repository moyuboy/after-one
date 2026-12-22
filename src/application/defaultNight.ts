import { type LedgerData, type PlayerId } from '../domain/model';
import { addDays, currentNightDate, formatLocalDateTime } from '../domain/night';
import { selectNightRecords } from './selectors';

/** 与 EvidenceSheet 及服务端 config.minBackfillNight 保持一致的最早补记夜。 */
export const MIN_BACKFILL_NIGHT = '2025-01-01';

export interface DefaultNightResult {
  readonly nightDate: string;
  /** 当前局内最早可记的夜（首局不早于 MIN_BACKFILL_NIGHT）。 */
  readonly minNight: string;
  /** 当前局内最晚可记的夜（正在进行的这一夜）。 */
  readonly maxNight: string;
  /** 选中的夜是不是“当前正在进行的这一夜”。 */
  readonly isCurrentNight: boolean;
  /** 选中的夜是不是“昨夜待补”（仅在 18:00 后昨夜未交且选中昨夜时为 true）。 */
  readonly isPendingLastNight: boolean;
  /** 给用户看的一行说明。 */
  readonly reason: string;
}

/**
 * 为“一键交凭证”挑选最符合当下场景的默认夜。纯函数，方便单测：
 *
 * 一夜的边界是 D 18:00 → D+1 17:59，因此：
 * - 00:00–17:59：currentNight 仍是刚过去的这一夜（例如 24 日 10:30 醒来，昨夜 01:26 属 23 日夜），
 *   默认选 currentNight。
 * - 18:00–23:59：currentNight 已切到今晚，昨夜（prevNight）的 18:00 截止时间刚到/已过。
 *   若本人在 prevNight 还没交凭证且 prevNight 在本局允许范围内，默认补昨夜；否则默认今晚。
 */
export function selectDefaultNight(data: LedgerData, playerId: PlayerId, now: Date): DefaultNightResult {
  const activeRound = data.rounds.find((round) => round.id === data.activeRoundId) ?? data.rounds[0];
  const minNight = activeRound?.startNight && activeRound.startNight > MIN_BACKFILL_NIGHT
    ? activeRound.startNight
    : MIN_BACKFILL_NIGHT;
  const maxNight = currentNightDate(now);
  const prevNight = addDays(maxNight, -1);
  const hour = Number(formatLocalDateTime(now).slice(11, 13));
  const prevInRange = prevNight >= minNight;
  const hasPrevRecord = prevInRange
    ? Boolean(activeRound && selectNightRecords(data, activeRound.id, prevNight)[playerId])
    : false;

  let nightDate: string;
  let isPendingLastNight = false;
  let reason: string;

  if (hour < 18) {
    nightDate = maxNight;
    reason = hour < 5 ? '现在还是昨夜还没记完' : '补昨夜，正好还没过 18:00';
  } else if (prevInRange && !hasPrevRecord) {
    nightDate = prevNight;
    isPendingLastNight = true;
    reason = '昨夜还没交，先补上这一夜';
  } else {
    nightDate = maxNight;
    reason = hasPrevRecord ? '昨夜已交，轮到今晚这一夜' : '记当前这一夜';
  }

  nightDate = nightDate < minNight ? minNight : nightDate > maxNight ? maxNight : nightDate;
  return {
    nightDate,
    minNight,
    maxNight,
    isCurrentNight: nightDate === maxNight,
    isPendingLastNight,
    reason,
  };
}
