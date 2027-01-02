import {
  PLAYERS,
  getActiveRound,
  type LedgerData,
  type PlayerId,
  type Round,
  type SleepRecord,
} from '../domain/model';
import { addDays, currentNightDate } from '../domain/night';
import { isLateNight } from '../domain/rules';
import { settle, type Settlement } from '../domain/settlement';
import { tallyRound, type RoundTally } from '../domain/tally';
import {
  getWeekInfo,
  competingNightsOfWeek,
  maxNightForWeek,
  minNightForWeek,
  weekStartNightAt,
  type WeekInfo,
} from '../domain/week';
import { recordsForRound } from './funSelectors';

export interface RecentNight {
  readonly nightDate: string;
  readonly records: Partial<Record<PlayerId, SleepRecord>>;
  readonly recordedCount: number;
  readonly complete: boolean;
  readonly anyLate: boolean;
  readonly isCurrent: boolean;
  /** 是否属于本周参与比拼的夜（周日至周四） */
  readonly inCompetition: boolean;
}

export interface RoundOption {
  readonly id: string;
  readonly number: number;
  readonly active: boolean;
  readonly recordCount: number;
  readonly nightCount: number;
}

export interface ViewModel {
  readonly now: Date;
  /** 当前正在进行的自然夜（18:00 切夜） */
  readonly currentNight: string;
  readonly activeRound: Round;
  readonly tally: RoundTally;
  readonly settlement: Settlement;
  readonly recentNights: readonly RecentNight[];
  readonly roundOptions: readonly RoundOption[];
  /** 本周（当前局）的周窗口与状态：'not_started' | 'open' | 'weekend_closed' */
  readonly week: WeekInfo;
  /** 本周允许提交的日期范围（供日期控件使用，均已夹在 startNight..周四 与当前夜之间） */
  readonly submitMinNight: string;
  readonly submitMaxNight: string;
  /** 本周 5 个比拼夜（周日→周四） */
  readonly weekNights: readonly string[];
  /** 本周是否允许提交凭证（open 且非离线） */
  readonly canSubmit: boolean;
  /** 周末封账期是否允许补交遗漏夜（仅 active round 的 week.status === 'weekend_closed'） */
  readonly canBackfill: boolean;
  /** 给用户的短提示（例如「周末封账休息中」「12.27 周日 18:00 开账」「本周交凭证开放中」） */
  readonly weekStatusLabel: string;
}

/**
 * 某一周 Sunday~Thursday 5 个比拼夜中，本人尚无记录的日期（升序）。
 * 现代周按 round.startNight 计算；旧局 startNight 为 null 时可用 anchorStartNight 显式提供自然周锚点，
 * 未提供锚点时安全返回空数组（纯函数，不读系统时钟）。
 * 只按 roundId + playerId 判断是否已有记录，不区分是否有截图；旧周记录不会混入。
 */
export function selectMissedNights(
  data: LedgerData,
  round: Round,
  playerId: PlayerId,
  anchorStartNight?: string,
): readonly string[] {
  const startNight = round.startNight ?? anchorStartNight;
  if (!startNight) return [];
  const recorded = new Set<string>();
  for (const record of data.records) {
    if (record.roundId === round.id && record.playerId === playerId) {
      recorded.add(record.nightDate);
    }
  }
  return competingNightsOfWeek(startNight).filter((nightDate) => !recorded.has(nightDate));
}

export function selectNightRecords(
  data: LedgerData,
  roundId: string,
  nightDate: string,
): Partial<Record<PlayerId, SleepRecord>> {
  const records: Partial<Record<PlayerId, SleepRecord>> = {};
  for (const record of data.records) {
    if (record.roundId === roundId && record.nightDate === nightDate) {
      records[record.playerId] = record;
    }
  }
  return records;
}

/** 计算最近 5~7 个展示夜。 */
export function selectRecentNights(
  data: LedgerData,
  nightDateNow: string,
  count = 7,
): readonly RecentNight[] {
  const round = getActiveRound(data);
  const start = round.startNight;
  const result: RecentNight[] = [];

  for (let offset = 0; offset < count; offset += 1) {
    const nightDate = addDays(nightDateNow, -offset);
    if (start !== null && nightDate < start) break;
    const records = selectNightRecords(data, round.id, nightDate);
    const recordedCount = PLAYERS.filter((playerId) => records[playerId] !== undefined).length;
    result.push({
      nightDate,
      records,
      recordedCount,
      complete: recordedCount === PLAYERS.length,
      anyLate: PLAYERS.some((playerId) => {
        const record = records[playerId];
        return record ? isLateNight(record.sleptAt) : false;
      }),
      isCurrent: nightDate === nightDateNow,
      inCompetition: start !== null && isInWeek(nightDate, start),
    });
  }

  return result;
}

function isInWeek(nightDate: string, startNight: string): boolean {
  return nightDate >= startNight && nightDate <= addDays(startNight, 4);
}

export function selectRoundOptions(data: LedgerData): readonly RoundOption[] {
  const recordsByRound = new Map<string, SleepRecord[]>();
  for (const record of data.records) {
    const records = recordsByRound.get(record.roundId);
    if (records) records.push(record);
    else recordsByRound.set(record.roundId, [record]);
  }

  const counts = new Map<string, { recordCount: number; nights: Set<string> }>();
  for (const round of data.rounds) {
    // 与周报/年鉴/当前周统计共用 recordsForRound：现代周只计周日至周四比拼夜；
    // 旧周 startNight 为 null 时保留只按 roundId 统计的兼容语义。
    const records = recordsForRound(
      { ...data, records: recordsByRound.get(round.id) ?? [] },
      round,
    );
    counts.set(round.id, {
      recordCount: records.length,
      nights: new Set(records.map((record) => record.nightDate)),
    });
  }

  return [...data.rounds]
    .sort((a, b) => b.number - a.number)
    .map((round) => ({
      id: round.id,
      number: round.number,
      active: round.id === data.activeRoundId,
      recordCount: counts.get(round.id)?.recordCount ?? 0,
      nightCount: counts.get(round.id)?.nights.size ?? 0,
    }));
}

export function selectViewModel(data: LedgerData, now: Date): ViewModel {
  const currentNight = currentNightDate(now);
  const activeRound = getActiveRound(data);
  // 统计只算本周比拼夜（周日至周四、且在本周 startNight 范围内的记录）：
  // 构造一个只含可比拼夜记录的临时 data 交给 tallyRound，确保周五/周六历史数据即使存在也绝不污染比分。
  // 旧局没有 startNight 时，提交窗口/周状态与服务端一样以当前自然周起始夜（weekStartNightAt(now)）为锚点，
  // 不能拿 currentNight 冒充周日；比分仍保留旧局只按 roundId 统计全部历史记录的兼容语义。
  const startNight = activeRound.startNight;
  const weekAnchor = startNight ?? weekStartNightAt(now);
  // 与 selectRoundOptions / 周报 / 年鉴共用同一份比拼夜过滤，避免防御性非周日
  // startNight 时「本周比分」把周五/周六旧记录算进来、而其他派生视图不算。
  const filteredRecords = recordsForRound(data, activeRound);
  const tally = tallyRound({ ...data, records: filteredRecords }, activeRound.id);
  const settlement = settle(tally.late, tally.hasRecords);

  // 近 7 夜展示：优先展示本周 5 个比拼夜 + 已过的周五/周六（周末卡片带 inCompetition=false 标识「周末不计」），
  // 若本周还有未来的比拼夜不放进「已过的近夜」列表；周末时把本周 5 个夜完整展示出来方便核对。
  const week = getWeekInfo(weekAnchor, now);
  const recentNights = buildWeekNightsList(data, activeRound, currentNight, week);

  const minNight = minNightForWeek(weekAnchor);
  const rawMaxNight = maxNightForWeek(weekAnchor, currentNight);
  const maxNight = rawMaxNight < minNight ? minNight : rawMaxNight;

  let weekStatusLabel = '本周比拼进行中（周日至周四 5 夜）';
  if (week.status === 'not_started') {
    weekStatusLabel = `${minNight.slice(5).replace('-', '.')} 周日 18:00 开账`;
  } else if (week.status === 'weekend_closed') {
    weekStatusLabel = '周末封账 · 本周结果已定';
  }

  return {
    now,
    currentNight,
    activeRound,
    tally,
    settlement,
    recentNights,
    roundOptions: selectRoundOptions(data),
    week,
    submitMinNight: minNight,
    submitMaxNight: maxNight,
    weekNights: competingNightsOfWeek(weekAnchor),
    canSubmit: week.isOpen,
    // 视图级周窗口标志：仅表示当前周处于周末封账期（不含个人维度，playerId 无关）；
    // 个人是否有遗漏夜由 selectMissedNights(data, round, playerId, anchor) 计算。
    canBackfill: week.status === 'weekend_closed',
    weekStatusLabel,
  };
}

function buildWeekNightsList(
  data: LedgerData,
  round: Round,
  currentNight: string,
  week: WeekInfo,
): readonly RecentNight[] {
  if (round.startNight === null) return selectRecentNights(data, currentNight, 7);

  // 列表展示本周比拼夜（周日~周四，周末封账期展示全部 5 夜）按日期倒序；
  // 防御性兼容：若周五/周六存在历史记录（不在比拼夜内，不计比分），排在最前并标 inCompetition=false 供查看。
  const maxDisplayNight = week.status === 'weekend_closed'
    ? addDays(round.startNight, 4) // 周四夜
    : currentNight < addDays(round.startNight, 4) ? currentNight : addDays(round.startNight, 4);
  const out: RecentNight[] = [];
  const lastCalendarNight = addDays(round.startNight, 6);
  const upperRestNight = currentNight < lastCalendarNight ? currentNight : lastCalendarNight;
  const restStart = addDays(round.startNight, 5); // 周五
  for (let d = upperRestNight; d >= restStart; d = addDays(d, -1)) {
    const records = selectNightRecords(data, round.id, d);
    const hasAny = PLAYERS.some((p) => records[p] !== undefined);
    if (!hasAny) continue;
    const recordedCount = PLAYERS.filter((p) => records[p] !== undefined).length;
    out.push({
      nightDate: d,
      records,
      recordedCount,
      complete: recordedCount === PLAYERS.length,
      anyLate: PLAYERS.some((p) => (records[p] ? isLateNight(records[p]!.sleptAt) : false)),
      isCurrent: false,
      inCompetition: false,
    });
  }
  for (let d = maxDisplayNight; d >= round.startNight; d = addDays(d, -1)) {
    const records = selectNightRecords(data, round.id, d);
    const recordedCount = PLAYERS.filter((p) => records[p] !== undefined).length;
    out.push({
      nightDate: d,
      records,
      recordedCount,
      complete: recordedCount === PLAYERS.length,
      anyLate: PLAYERS.some((p) => (records[p] ? isLateNight(records[p]!.sleptAt) : false)),
      isCurrent: d === currentNight && week.isOpen,
      inCompetition: true,
    });
  }
  return out;
}
