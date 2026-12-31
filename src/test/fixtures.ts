import {
  SCHEMA_VERSION,
  type EvidenceMeta,
  type LedgerData,
  type PlayerId,
  type Round,
  type SleepRecord,
} from '../domain/model';
import { ledgerWallTimeToInstant } from '../domain/night';

const pad2 = (value: number) => String(value).padStart(2, '0');

/** 用北京时间墙上时间构造真实时刻（UTC Date），测试不依赖机器时区。 */
export function localDate(
  year: number,
  month: number,
  day: number,
  hour = 12,
  minute = 0,
): Date {
  return ledgerWallTimeToInstant(`${year}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}`);
}

export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function makeEvidence(id: string, overrides: Partial<EvidenceMeta> = {}): EvidenceMeta {
  return {
    id,
    sha256: 'a'.repeat(64),
    mime: 'image/jpeg',
    bytes: 123_456,
    width: 1170,
    height: 2532,
    submittedAt: '2026-12-24T02:00:00.000Z',
    ...overrides,
  };
}

export function makeRecord(
  overrides: Partial<SleepRecord> & {
    playerId: PlayerId;
    roundId: string;
    nightDate: string;
    sleptAt: string;
  },
): SleepRecord {
  const baseId = overrides.id ?? `rec-${overrides.playerId}-${overrides.nightDate}-${overrides.roundId}`;
  const { id: _ignoredId, evidence, ...rest } = overrides;
  void _ignoredId;
  return {
    id: baseId,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    evidence: evidence === null ? null : evidence ?? makeEvidence(`ev-${baseId}`),
    ...rest,
  };
}

export function makeRound(overrides: Partial<Round> & { id: string; number: number }): Round {
  return {
    createdAt: '2026-12-20T00:00:00.000Z',
    closedAt: null,
    startNight: null,
    ...overrides,
  };
}

export function makeLedger(overrides: Partial<LedgerData> = {}): LedgerData {
  return {
    schemaVersion: SCHEMA_VERSION,
    activeRoundId: 'r1',
    rounds: [makeRound({ id: 'r1', number: 1 })],
    records: [],
    ...overrides,
  };
}
