import {
  PLAYERS,
  getActiveRound,
  getRound,
  type LedgerData,
  type PlayerId,
  type Round,
  type SleepRecord,
} from '../domain/model';
import { addDays, currentNightDate } from '../domain/night';
import { isLateNight } from '../domain/rules';
import { settle, type Settlement } from '../domain/settlement';
import { tallyRound, type RoundTally } from '../domain/tally';

export interface RecentNight {
  readonly nightDate: string;
  readonly records: Partial<Record<PlayerId, SleepRecord>>;
  readonly recordedCount: number;
  readonly complete: boolean;
  readonly anyLate: boolean;
  readonly isCurrent: boolean;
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
  readonly currentNight: string;
  readonly activeRound: Round;
  readonly tally: RoundTally;
  readonly settlement: Settlement;
  readonly recentNights: readonly RecentNight[];
  readonly roundOptions: readonly RoundOption[];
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

export function selectRecentNights(
  data: LedgerData,
  nightDateNow: string,
  count = 7,
): readonly RecentNight[] {
  const round = getActiveRound(data);
  const result: RecentNight[] = [];

  for (let offset = 0; offset < count; offset += 1) {
    const nightDate = addDays(nightDateNow, -offset);
    if (round.startNight !== null && nightDate < round.startNight) break;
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
      isCurrent: offset === 0,
    });
  }

  return result;
}

export function selectRoundOptions(data: LedgerData): readonly RoundOption[] {
  const counts = new Map<string, { recordCount: number; nights: Set<string> }>();
  for (const round of data.rounds) {
    counts.set(round.id, { recordCount: 0, nights: new Set<string>() });
  }
  for (const record of data.records) {
    const bucket = counts.get(record.roundId);
    if (!bucket) continue;
    bucket.recordCount += 1;
    bucket.nights.add(record.nightDate);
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
  const tally = tallyRound(data, activeRound.id);
  const settlement = settle(tally.late, tally.hasRecords);
  const recentNights = selectRecentNights(data, currentNight, 7);
  const roundOptions = selectRoundOptions(data);

  return {
    now,
    currentNight,
    activeRound,
    tally,
    settlement,
    recentNights,
    roundOptions,
  };
}

export function findRound(data: LedgerData, roundId: string): Round | undefined {
  return getRound(data, roundId);
}
