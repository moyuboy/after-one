import {
  PLAYERS,
  getRound,
  type LedgerData,
  type PlayerId,
  type SleepRecord,
} from './model';
import { isLateNight } from './rules';
import type { LateCounts } from './settlement';

export interface PlayerRoundStats {
  readonly recorded: number;
  readonly late: number;
  readonly onTime: number;
}

export interface NightTally {
  readonly nightDate: string;
  readonly records: Partial<Record<PlayerId, SleepRecord>>;
  readonly complete: boolean;
  readonly pendingPlayers: readonly PlayerId[];
  readonly anyLate: boolean;
}

export interface RoundTally {
  readonly roundId: string;
  readonly stats: Record<PlayerId, PlayerRoundStats>;
  readonly late: LateCounts;
  readonly totalRecords: number;
  readonly totalLate: number;
  readonly recordedNights: number;
  readonly completeNights: number;
  readonly pendingNights: number;
  readonly hasRecords: boolean;
  /** 按夜倒序，方便时间线与近 7 夜复用。 */
  readonly nights: readonly NightTally[];
}

/**
 * 只统计某一局里已经录入的记录：缺录不算准点，也不算晚睡。
 * 聚合永远由原始 records 派生，不把结果写回账本。
 */
export function tallyRound(data: LedgerData, roundId: string): RoundTally {
  const perPlayer = Object.fromEntries(
    PLAYERS.map((playerId) => [playerId, { recorded: 0, late: 0, onTime: 0 }]),
  ) as Record<PlayerId, PlayerRoundStats>;

  const byNight = new Map<string, Partial<Record<PlayerId, SleepRecord>>>();
  let totalRecords = 0;

  for (const record of data.records) {
    if (record.roundId !== roundId) continue;
    const entry = byNight.get(record.nightDate) ?? {};
    entry[record.playerId] = record;
    byNight.set(record.nightDate, entry);

    const current = perPlayer[record.playerId];
    const late = isLateNight(record.sleptAt);
    perPlayer[record.playerId] = {
      recorded: current.recorded + 1,
      late: current.late + (late ? 1 : 0),
      onTime: current.onTime + (late ? 0 : 1),
    };
    totalRecords += 1;
  }

  const nights: NightTally[] = [...byNight.entries()]
    .map(([nightDate, records]) => {
      const complete = PLAYERS.every((playerId) => records[playerId] !== undefined);
      const pendingPlayers = PLAYERS.filter((playerId) => records[playerId] === undefined);
      const anyLate = PLAYERS.some((playerId) => {
        const record = records[playerId];
        return record ? isLateNight(record.sleptAt) : false;
      });
      return { nightDate, records, complete, pendingPlayers, anyLate };
    })
    .sort((a, b) => (a.nightDate < b.nightDate ? 1 : a.nightDate > b.nightDate ? -1 : 0));

  const late: LateCounts = {
    moyu: perPlayer.moyu.late,
    owen: perPlayer.owen.late,
  };

  return {
    roundId,
    stats: perPlayer,
    late,
    totalRecords,
    totalLate: late.moyu + late.owen,
    recordedNights: nights.length,
    completeNights: nights.filter((night) => night.complete).length,
    pendingNights: nights.filter((night) => !night.complete).length,
    hasRecords: totalRecords > 0,
    nights,
  };
}

export function roundExists(data: LedgerData, roundId: string): boolean {
  return getRound(data, roundId) !== undefined;
}
