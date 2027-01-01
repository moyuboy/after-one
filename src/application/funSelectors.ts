import {
  PLAYERS,
  formatRoundNumber,
  type LedgerData,
  type PlayerId,
  type Round,
  type SleepRecord,
} from '../domain/model';
import { addDays } from '../domain/night';
import {
  LATE_OFFSET_MINUTES,
  minutesIntoNight,
} from '../domain/rules';
import { settle } from '../domain/settlement';
import { tallyRound } from '../domain/tally';
import {
  competingNightsOfWeek,
  isNightInCompetingWeek,
  isCompetingWeekday,
  weekdayOfDate,
} from '../domain/week';
import type { GoalId } from '../domain/play';

/** 00:30 入睡 = 从 18:00 起第 390 分钟（早睡契约「00:30 前」含 00:30）。 */
export const EARLY_SLEEP_OFFSET_MINUTES = 390;
const PLAYER_INDEX: Record<PlayerId, number> = { moyu: 0, owen: 1 };

function clockOf(sleptAt: string): string {
  return sleptAt.slice(11, 16);
}

/**
 * 只保留某一周里「参与比拼」的凭证（周日~周四，且属于该周起始夜）。
 * 旧周 startNight 为 null 时退回只按 roundId 过滤，保持兼容。
 */
export function recordsForRound(data: LedgerData, round: Round): readonly SleepRecord[] {
  return data.records.filter(
    (record) =>
      record.roundId === round.id &&
      (round.startNight === null ||
        (isCompetingWeekday(record.nightDate) &&
          isNightInCompetingWeek(record.nightDate, round.startNight))),
  );
}

export interface AwardPick {
  readonly playerId: PlayerId;
  readonly nightDate: string;
  readonly clock: string;
  readonly minutesIntoNight: number;
}

export interface ClosestPick extends AwardPick {
  readonly late: boolean;
  readonly diffMinutes: number;
}

export interface SteadiestPick {
  readonly playerId: PlayerId;
  readonly onTimeNights: number;
}

export interface WeeklyAwards {
  readonly hasRecords: boolean;
  /** 本周最早睡的一夜。 */
  readonly earliest: AwardPick | null;
  /** 本周最晚睡的一夜。 */
  readonly latest: AwardPick | null;
  /** 离 01:00 线最近的一夜（准点或过点都算，只要最贴近打烊线）。 */
  readonly closest: ClosestPick | null;
  /** 准点夜数最多的玩家（可能并列；没人准点则为空）。 */
  readonly steadiest: readonly SteadiestPick[];
  /** 5 个比拼夜两人都交齐（10 张凭证）。 */
  readonly perfect: boolean;
  /** 有「刚好 01:00 整入睡」记录的人（不算过点）。 */
  readonly gatekeepers: readonly PlayerId[];
  readonly totalRecords: number;
  readonly totalLate: number;
}

function pickToAward(record: SleepRecord): AwardPick {
  return {
    playerId: record.playerId,
    nightDate: record.nightDate,
    clock: clockOf(record.sleptAt),
    minutesIntoNight: minutesIntoNight(record.sleptAt),
  };
}

function byAwardOrder(a: AwardPick, b: AwardPick): number {
  if (a.nightDate !== b.nightDate) return a.nightDate < b.nightDate ? -1 : 1;
  return PLAYER_INDEX[a.playerId] - PLAYER_INDEX[b.playerId];
}

/** 从某一周的记录派生「本周之最」与头像挂件所需的全部信息。不读 play、不参与计分。 */
export function selectWeeklyAwards(data: LedgerData, round: Round): WeeklyAwards {
  const records = recordsForRound(data, round);
  const picks = records.map(pickToAward);
  const empty: WeeklyAwards = {
    hasRecords: false,
    earliest: null,
    latest: null,
    closest: null,
    steadiest: [],
    perfect: false,
    gatekeepers: [],
    totalRecords: 0,
    totalLate: 0,
  };
  if (picks.length === 0) return empty;

  const earliest = [...picks].sort((a, b) => a.minutesIntoNight - b.minutesIntoNight || byAwardOrder(a, b))[0];
  const latest = [...picks].sort((a, b) => b.minutesIntoNight - a.minutesIntoNight || byAwardOrder(a, b))[0];

  const closestBase = [...picks].sort((a, b) => {
    const diffA = Math.abs(a.minutesIntoNight - LATE_OFFSET_MINUTES);
    const diffB = Math.abs(b.minutesIntoNight - LATE_OFFSET_MINUTES);
    if (diffA !== diffB) return diffA - diffB;
    return byAwardOrder(a, b);
  })[0];
  const closest: ClosestPick = {
    ...closestBase,
    late: closestBase.minutesIntoNight > LATE_OFFSET_MINUTES,
    diffMinutes: Math.abs(closestBase.minutesIntoNight - LATE_OFFSET_MINUTES),
  };

  const onTimeNights: Record<PlayerId, number> = { moyu: 0, owen: 0 };
  let totalLate = 0;
  for (const pick of picks) {
    if (pick.minutesIntoNight > LATE_OFFSET_MINUTES) totalLate += 1;
    else onTimeNights[pick.playerId] += 1;
  }
  const maxOnTime = Math.max(onTimeNights.moyu, onTimeNights.owen);
  const steadiest: SteadiestPick[] =
    maxOnTime > 0
      ? PLAYERS.filter((playerId) => onTimeNights[playerId] === maxOnTime).map((playerId) => ({
          playerId,
          onTimeNights: onTimeNights[playerId],
        }))
      : [];

  const gatekeepers = PLAYERS.filter((playerId) =>
    picks.some((pick) => pick.playerId === playerId && pick.minutesIntoNight === LATE_OFFSET_MINUTES),
  );

  let perfect = false;
  if (round.startNight !== null) {
    const nights = competingNightsOfWeek(round.startNight);
    perfect = nights.every((nightDate) =>
      PLAYERS.every((playerId) =>
        records.some((record) => record.playerId === playerId && record.nightDate === nightDate),
      ),
    );
  }

  return {
    hasRecords: true,
    earliest,
    latest,
    closest,
    steadiest,
    perfect,
    gatekeepers,
    totalRecords: picks.length,
    totalLate,
  };
}

export interface AvatarAccessories {
  readonly crown: boolean;
  readonly bib: boolean;
  readonly clock: boolean;
}

/** 头像小挂件：早睡王戴王冠、本周买单人围围兜、刚好 01:00 的人挂小闹钟。 */
export function getAvatarAccessories(
  awards: WeeklyAwards,
  playerId: PlayerId,
  payerId: PlayerId | null,
): AvatarAccessories {
  return {
    crown: awards.earliest?.playerId === playerId,
    bib: payerId === playerId,
    clock: awards.gatekeepers.includes(playerId),
  };
}

export interface PredictionOutcome {
  readonly pick: PlayerId | null;
  /** true=猜中；false=猜错；null=还没揭晓或这一周空账流局。 */
  readonly hit: boolean | null;
}

/** 把某一周两人的预言与最终买单人对照；空账（没人有凭证）没有买单人，全部未命中。 */
export function evaluatePredictions(
  round: Round | undefined,
  payerId: PlayerId | null,
): Record<PlayerId, PredictionOutcome> {
  const predictions = round?.play?.predictions ?? {};
  const result = {} as Record<PlayerId, PredictionOutcome>;
  for (const playerId of PLAYERS) {
    const pick = predictions[playerId] ?? null;
    result[playerId] = {
      pick,
      hit: pick === null || payerId === null ? null : pick === payerId,
    };
  }
  return result;
}

export type GoalStatus = 'pending' | 'on-track' | 'done' | 'missed' | 'broken';

export interface GoalProgress {
  readonly goalId: GoalId;
  readonly status: GoalStatus;
  readonly met: boolean;
  /** 是否已封账（已封账后 done/missed 才是最终结果）。 */
  readonly ended: boolean;
  readonly recorded: number;
  readonly late: number;
  readonly onTime: number;
  readonly early: number;
  /** 给 UI 的一行进度说明，例如「2 / 3 夜准点」。 */
  readonly progressLabel: string;
}

/** 契约当前结论：开放期只报进度或“已达线”，不能提前宣布最终达成/没达成。 */
export function goalOutcomeLabel(progress: GoalProgress): string {
  switch (progress.status) {
    case 'done':
      return progress.ended ? '说到做到' : '已达线 · 保持到封账';
    case 'broken':
      return '已破功';
    case 'missed':
      return '没达成';
    case 'on-track':
      return '进行中';
    case 'pending':
      return '还没落笔';
    default:
      return progress.progressLabel;
  }
}

/** 首页契约卡、周报正文与复制文字共用同一条状态文案。 */
export function formatGoalStatus(progress: GoalProgress): string {
  const outcome = goalOutcomeLabel(progress);
  return outcome === progress.progressLabel ? outcome : `${outcome} · ${progress.progressLabel}`;
}

/**
 * 早睡契约进度：只看本人这一周（周日~周四）的凭证；不交凭证不算达成「0 过点」。
 * ended=false 表示这一周仍在开放中，此时 done 只是「已达线」，还要保持到封账。
 */
export function selectGoalProgress(
  data: LedgerData,
  round: Round,
  playerId: PlayerId,
  goalId: GoalId,
  ended: boolean,
): GoalProgress {
  const own = recordsForRound(data, round).filter((record) => record.playerId === playerId);
  const recorded = own.length;
  let late = 0;
  let early = 0;
  for (const record of own) {
    const minutes = minutesIntoNight(record.sleptAt);
    if (minutes > LATE_OFFSET_MINUTES) late += 1;
    if (minutes <= EARLY_SLEEP_OFFSET_MINUTES) early += 1;
  }
  const onTime = recorded - late;
  const base = { goalId, ended, recorded, late, onTime, early };

  if (goalId === 'zero-late') {
    if (late > 0) {
      return {
        ...base,
        status: 'broken',
        met: false,
        progressLabel: `已经过点 ${late} 次，下周再来`,
      };
    }
    if (ended) {
      const met = recorded >= 1 && late === 0;
      return {
        ...base,
        status: met ? 'done' : 'missed',
        met,
        progressLabel: met ? '0 过点，说到做到' : '这周没交凭证，不算达成',
      };
    }
    return {
      ...base,
      status: recorded > 0 ? 'on-track' : 'pending',
      met: false,
      progressLabel: recorded > 0 ? `目前 0 过点（已交 ${recorded} 夜）` : '还没落笔',
    };
  }

  if (goalId === 'three-on-time') {
    const met = onTime >= 3;
    const status: GoalStatus = met ? 'done' : ended ? 'missed' : 'on-track';
    return { ...base, status, met, progressLabel: `${Math.min(onTime, 3)} / 3 夜准点` };
  }

  if (goalId === 'three-early') {
    const met = early >= 3;
    const status: GoalStatus = met ? 'done' : ended ? 'missed' : 'on-track';
    return { ...base, status, met, progressLabel: `${Math.min(early, 3)} / 3 夜 00:30 前` };
  }

  // full-week：本周 5 夜都交上本人凭证
  const met = recorded >= 5;
  const status: GoalStatus = met ? 'done' : ended ? 'missed' : 'on-track';
  return { ...base, status, met, progressLabel: `${Math.min(recorded, 5)} / 5 夜全勤` };
}

export interface RoundNightView {
  readonly nightDate: string;
  readonly weekday: number;
  readonly records: Partial<Record<PlayerId, SleepRecord>>;
  readonly complete: boolean;
}

/** 周报的时间轴：周日→周四 5 个比拼夜（旧周没有 startNight 时退回按已有记录的夜排序）。 */
export function selectRoundNights(data: LedgerData, round: Round): readonly RoundNightView[] {
  const nights =
    round.startNight !== null
      ? competingNightsOfWeek(round.startNight)
      : [...new Set(recordsForRound(data, round).map((record) => record.nightDate))].sort();
  const records = recordsForRound(data, round);
  return nights.map((nightDate) => {
    const nightRecords: Partial<Record<PlayerId, SleepRecord>> = {};
    for (const playerId of PLAYERS) {
      const record = records.find((item) => item.playerId === playerId && item.nightDate === nightDate);
      if (record) nightRecords[playerId] = record;
    }
    return {
      nightDate,
      weekday: weekdayOfDate(nightDate),
      records: nightRecords,
      complete: PLAYERS.every((playerId) => nightRecords[playerId] !== undefined),
    };
  });
}

export interface TreatStreak {
  readonly playerId: PlayerId;
  /** 连续请客周数（含本周；至少 1）。 */
  readonly weeks: number;
}

/** 截至指定周，同一人连续请客几周；中间空账的周跳过，不影响连续计数。 */
export function selectPayerStreak(data: LedgerData, roundId: string): TreatStreak | null {
  const sorted = [...data.rounds].sort((a, b) => a.number - b.number);
  const targetIndex = sorted.findIndex((round) => round.id === roundId);
  if (targetIndex < 0) return null;
  const payers: PlayerId[] = [];
  for (let index = 0; index <= targetIndex; index += 1) {
    const round = sorted[index];
    const records = recordsForRound(data, round);
    if (records.length === 0) continue;
    const tally = tallyRound({ ...data, records }, round.id);
    const settlement = settle(tally.late, tally.hasRecords);
    if (!settlement.payer) continue;
    payers.push(settlement.payer);
  }
  const last = payers[payers.length - 1];
  if (!last) return null;
  let weeks = 0;
  for (let index = payers.length - 1; index >= 0 && payers[index] === last; index -= 1) weeks += 1;
  return { playerId: last, weeks };
}

export interface YearbookBadge {
  readonly id: string;
  readonly name: string;
  readonly glyph: string;
  readonly condition: string;
  readonly unlocked: boolean;
  readonly progressLabel: string;
}

export interface MealTicketView {
  readonly roundId: string;
  readonly roundNumber: number;
  readonly startNight: string | null;
  readonly payerId: PlayerId | null;
  readonly totalLate: number;
  readonly redeemedAt: string | null;
  readonly redeemedBy: PlayerId | null;
  /** 请客记录：餐厅名；旧饭票或尚未补填时为 null。 */
  readonly restaurant: string | null;
  /** 请客记录：就餐时间（北京时间墙上时间 `YYYY-MM-DDTHH:mm`）；旧饭票或尚未补填时为 null。 */
  readonly dinedAt: string | null;
}

export interface Yearbook {
  readonly totalRecords: number;
  readonly totalNights: number;
  readonly totalRounds: number;
  readonly closedRounds: number;
  readonly totalLate: number;
  readonly decidedRounds: number;
  readonly payerCounts: Record<PlayerId, number>;
  readonly earliest: AwardPick | null;
  readonly latest: AwardPick | null;
  readonly exactCutoffCount: number;
  readonly perfectWeeks: number;
  readonly bestCompleteNights: number;
  readonly tieCount: number;
  readonly badges: readonly YearbookBadge[];
  readonly tickets: readonly MealTicketView[];
  readonly pendingMealCount: number;
  readonly redeemedMealCount: number;
}

/** 同桌年鉴：全历史派生统计、徽章墙与饭票夹（饭票由各周结算结果产生，兑现记录取 round.play.meal）。 */
export function selectYearbook(data: LedgerData): Yearbook {
  // 年鉴与周统计、请客次数、饭票必须使用同一批比拼夜凭证：
  // 历史/异常数据里即使混入周五、周六或没有对应周次的记录，也不能单独把累计数字抬高。
  const allRecords = data.rounds.flatMap((round) => recordsForRound(data, round));
  const totalRecords = allRecords.length;
  const totalNights = new Set(allRecords.map((record) => record.nightDate)).size;
  const totalRounds = data.rounds.length;
  const closedRounds = data.rounds.filter((round) => round.closedAt !== null).length;

  let totalLate = 0;
  let exactCutoffCount = 0;
  const picks: AwardPick[] = [];
  for (const record of allRecords) {
    const pick = pickToAward(record);
    picks.push(pick);
    if (pick.minutesIntoNight > LATE_OFFSET_MINUTES) totalLate += 1;
    if (pick.minutesIntoNight === LATE_OFFSET_MINUTES) exactCutoffCount += 1;
  }
  const earliest = picks.length
    ? [...picks].sort((a, b) => a.minutesIntoNight - b.minutesIntoNight || byAwardOrder(a, b))[0]
    : null;
  const latest = picks.length
    ? [...picks].sort((a, b) => b.minutesIntoNight - a.minutesIntoNight || byAwardOrder(a, b))[0]
    : null;

  const payerCounts: Record<PlayerId, number> = { moyu: 0, owen: 0 };
  let decidedRounds = 0;
  let tieCount = 0;
  let perfectWeeks = 0;
  let bestCompleteNights = 0;
  const tickets: MealTicketView[] = [];

  const sortedRounds = [...data.rounds].sort((a, b) => a.number - b.number);
  for (const round of sortedRounds) {
    const records = recordsForRound(data, round);
    // 每对 10 张（5 夜 × 2 人）是否齐全，用于全勤搭子徽章
    let completeNights = 0;
    if (round.startNight !== null) {
      for (const nightDate of competingNightsOfWeek(round.startNight)) {
        if (PLAYERS.every((playerId) => records.some((record) => record.playerId === playerId && record.nightDate === nightDate))) {
          completeNights += 1;
        }
      }
      if (completeNights === 5) perfectWeeks += 1;
    }
    if (completeNights > bestCompleteNights) bestCompleteNights = completeNights;
    if (records.length === 0) continue;
    const tally = tallyRound({ ...data, records }, round.id);
    const settlement = settle(tally.late, tally.hasRecords);
    decidedRounds += 1;
    if (settlement.payer) payerCounts[settlement.payer] += 1;
    if (settlement.tie) tieCount += 1;
    tickets.push({
      roundId: round.id,
      roundNumber: round.number,
      startNight: round.startNight,
      payerId: settlement.payer,
      totalLate: tally.totalLate,
      redeemedAt: round.play?.meal?.redeemedAt ?? null,
      redeemedBy: round.play?.meal?.redeemedBy ?? null,
      restaurant: round.play?.meal?.restaurant ?? null,
      dinedAt: round.play?.meal?.dinedAt ?? null,
    });
  }
  const ticketsNewestFirst = [...tickets].sort((a, b) => b.roundNumber - a.roundNumber);
  const redeemedMealCount = tickets.filter((ticket) => ticket.redeemedAt !== null).length;

  const beforeMidnight = picks.some((pick) => pick.minutesIntoNight <= 360);
  const badges: YearbookBadge[] = [
    {
      id: 'first-slip',
      name: '第一张存档',
      glyph: '01',
      condition: '累计交上 1 张凭证',
      unlocked: totalRecords >= 1,
      progressLabel: `${Math.min(totalRecords, 1)} / 1 张`,
    },
    {
      id: 'before-midnight',
      name: '零点前睡',
      glyph: '00:00',
      condition: '有一夜在 00:00（含）前入睡',
      unlocked: beforeMidnight,
      progressLabel: beforeMidnight
        ? `最早 ${earliest?.clock} · ${earliest?.nightDate.slice(5).replace('-', '.')}`
        : earliest
          ? `目前最早 ${earliest.clock}`
          : '还没有记录',
    },
    {
      id: 'gatekeeper',
      name: '01:00 守门员',
      glyph: '01:00',
      condition: '有一夜刚好 01:00 入睡（不算过点）',
      unlocked: exactCutoffCount >= 1,
      progressLabel: exactCutoffCount >= 1 ? `刚好压线 ${exactCutoffCount} 次` : '还没人卡过 01:00',
    },
    {
      id: 'full-week',
      name: '全勤搭子',
      glyph: '5×2',
      condition: '某一周 5 个比拼夜、两人共 10 张凭证全部交齐',
      unlocked: perfectWeeks >= 1,
      progressLabel: perfectWeeks >= 1 ? `全勤 ${perfectWeeks} 周` : `目前最齐 ${bestCompleteNights} / 5 夜`,
    },
    {
      id: 'tie-master',
      name: '老规矩本人',
      glyph: '平',
      condition: '有一周过点次数打平（按老规矩归摸鱼请）',
      unlocked: tieCount >= 1,
      progressLabel: tieCount >= 1 ? `平局触发 ${tieCount} 次` : '还没触发过平局',
    },
    {
      id: 'ten-records',
      name: '十夜同桌',
      glyph: '10',
      condition: '累计交满 10 张凭证',
      unlocked: totalRecords >= 10,
      progressLabel: `${Math.min(totalRecords, 10)} / 10 张`,
    },
    {
      id: 'three-weeks',
      name: '三周常客',
      glyph: '3周',
      condition: '一起走完 3 周，旧周已归档成册',
      unlocked: closedRounds >= 3,
      progressLabel: `${Math.min(closedRounds, 3)} / 3 周`,
    },
    {
      id: 'hundred-records',
      name: '百夜存档',
      glyph: '100',
      condition: '累计交满 100 张凭证',
      unlocked: totalRecords >= 100,
      progressLabel: `${Math.min(totalRecords, 100)} / 100 张`,
    },
  ];

  return {
    totalRecords,
    totalNights,
    totalRounds,
    closedRounds,
    totalLate,
    decidedRounds,
    payerCounts,
    earliest,
    latest,
    exactCutoffCount,
    perfectWeeks,
    bestCompleteNights,
    tieCount,
    badges,
    tickets: ticketsNewestFirst,
    pendingMealCount: tickets.length - redeemedMealCount,
    redeemedMealCount,
  };
}

export function formatRoundLabel(round: Pick<Round, 'number'>): string {
  return `第 ${formatRoundNumber(round.number)} 周`;
}

/** 周报里一周的日期范围短标签，如「12.27–12.31」。 */
export function formatWeekRange(startNight: string | null): string {
  if (!startNight) return '';
  const fmt = (day: string) => day.slice(5).replace('-', '.');
  return `${fmt(startNight)}–${fmt(addDays(startNight, 4))}`;
}

export function isCompetingNight(nightDate: string): boolean {
  return isCompetingWeekday(nightDate);
}
