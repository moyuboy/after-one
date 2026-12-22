import { fail, ok, type AppError, type Result } from '../application/ports';
import {
  EVIDENCE_MIMES,
  SCHEMA_VERSION,
  isPlayerId,
  type EvidenceMeta,
  type EvidenceMime,
  type LedgerData,
  type PlayerId,
  type Round,
  type SleepRecord,
} from '../domain/model';
import {
  isValidLocalDateTime,
  isValidDateString,
  nightOfLocalDateTime,
} from '../domain/night';
import { migrateToVersion } from './migrations';

export const MAX_RECORD_COUNT = 20_000;
export const MAX_ROUND_COUNT = 500;
export const MAX_EVIDENCE_BYTES = 2_800_000;
export const MAX_EVIDENCE_EDGE = 6_000;
const PLAYER_ORDER: Record<PlayerId, number> = { moyu: 0, owen: 1 };
const SHA256_RE = /^[a-f0-9]{64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value));
}

function isBoundedId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 80;
}

function isMime(value: unknown): value is EvidenceMime {
  return typeof value === 'string' && (EVIDENCE_MIMES as readonly string[]).includes(value);
}

/**
 * 结构性校验 + 规范化：拒绝重复、悬空引用、无凭证记录、日期/夜晚不一致、
 * 赛季范围之外等脏数据。API 响应、云端写入前的校验共用这套规则。
 */
export function parseLedgerDocument(raw: unknown): Result<LedgerData, AppError> {
  const migrated = migrateToVersion(raw, SCHEMA_VERSION);
  if (!migrated.ok) return migrated;
  const document = migrated.value as Record<string, unknown>;

  if (!Array.isArray(document.rounds) || document.rounds.length === 0) {
    return fail('VALIDATION', '账本格式不对：至少应该有一局对赌。');
  }
  if (document.rounds.length > MAX_ROUND_COUNT) {
    return fail('VALIDATION', `账本格式不对：局数超过 ${MAX_ROUND_COUNT} 局。`);
  }

  const rounds: Round[] = [];
  const roundIds = new Set<string>();
  const roundNumbers = new Set<number>();

  for (let index = 0; index < document.rounds.length; index += 1) {
    const value = document.rounds[index];
    if (!isRecord(value)) {
      return fail('VALIDATION', `账本格式不对：第 ${index + 1} 局不是对象。`);
    }
    if (!isBoundedId(value.id)) {
      return fail('VALIDATION', `账本格式不对：第 ${index + 1} 局缺少有效编号。`);
    }
    if (roundIds.has(value.id)) {
      return fail('VALIDATION', `账本格式不对：局编号 ${value.id} 重复了。`);
    }
    if (typeof value.number !== 'number' || !Number.isInteger(value.number) || value.number < 1) {
      return fail('VALIDATION', `账本格式不对：第 ${index + 1} 局的局数无效。`);
    }
    if (roundNumbers.has(value.number)) {
      return fail('VALIDATION', `账本格式不对：第 ${value.number} 局出现了两次。`);
    }
    if (!isTimestamp(value.createdAt)) {
      return fail('VALIDATION', `账本格式不对：第 ${value.number} 局的创建时间无效。`);
    }
    if (value.closedAt !== null && !isTimestamp(value.closedAt)) {
      return fail('VALIDATION', `账本格式不对：第 ${value.number} 局的封账时间无效。`);
    }
    if (value.startNight !== null && !isValidDateString(value.startNight)) {
      return fail('VALIDATION', `账本格式不对：第 ${value.number} 局的起始夜无效。`);
    }

    roundIds.add(value.id);
    roundNumbers.add(value.number);
    rounds.push({
      id: value.id,
      number: value.number,
      createdAt: value.createdAt,
      closedAt: (value.closedAt as string | null) ?? null,
      startNight: (value.startNight as string | null) ?? null,
    });
  }

  if (typeof document.activeRoundId !== 'string' || !roundIds.has(document.activeRoundId)) {
    return fail('VALIDATION', '账本格式不对：找不到当前正在进行的这一局。');
  }
  const activeRound = rounds.find((round) => round.id === document.activeRoundId)!;
  if (activeRound.closedAt !== null) {
    return fail('VALIDATION', '账本格式不对：当前局不应处于已封账状态。');
  }
  for (const round of rounds) {
    if (round.id !== activeRound.id && round.closedAt === null) {
      return fail('VALIDATION', `账本格式不对：往期第 ${round.number} 局缺少封账时间。`);
    }
  }

  if (!Array.isArray(document.records)) {
    return fail('VALIDATION', '账本格式不对：records 应该是数组。');
  }
  if (document.records.length > MAX_RECORD_COUNT) {
    return fail('VALIDATION', `账本格式不对：记录超过 ${MAX_RECORD_COUNT} 条，请检查云端数据。`);
  }

  const records: SleepRecord[] = [];
  const recordIds = new Set<string>();
  const uniqueKeys = new Set<string>();
  const evidenceIds = new Set<string>();

  for (let index = 0; index < document.records.length; index += 1) {
    const value = document.records[index];
    const where = `第 ${index + 1} 条记录`;
    if (!isRecord(value)) {
      return fail('VALIDATION', `账本格式不对：${where}不是对象。`);
    }
    if (!isBoundedId(value.id)) {
      return fail('VALIDATION', `账本格式不对：${where}缺少有效编号。`);
    }
    if (recordIds.has(value.id)) {
      return fail('VALIDATION', `账本格式不对：${where}的编号重复了。`);
    }
    if (!isPlayerId(value.playerId)) {
      return fail('VALIDATION', `账本格式不对：${where}的玩家无法识别。`);
    }
    if (!isValidDateString(value.nightDate)) {
      return fail('VALIDATION', `账本格式不对：${where}的夜晚日期无效。`);
    }
    if (!isValidLocalDateTime(value.sleptAt)) {
      return fail('VALIDATION', `账本格式不对：${where}的入睡时间无效。`);
    }
    if (nightOfLocalDateTime(value.sleptAt) !== value.nightDate) {
      return fail('VALIDATION', `账本格式不对：${where}的入睡时间不属于所填的这一夜。`);
    }
    if (typeof value.roundId !== 'string' || !roundIds.has(value.roundId)) {
      return fail('VALIDATION', `账本格式不对：${where}指向了不存在的一局。`);
    }
    const round = rounds.find((item) => item.id === value.roundId)!;
    if (round.startNight !== null && value.nightDate < round.startNight) {
      return fail('VALIDATION', `账本格式不对：${where}的夜晚早于第 ${round.number} 局的起始夜。`);
    }
    if (!isTimestamp(value.createdAt) || !isTimestamp(value.updatedAt)) {
      return fail('VALIDATION', `账本格式不对：${where}的记录时间戳无效。`);
    }
    if (!isRecord(value.evidence) || !parseEvidence(value.evidence)) {
      return fail('VALIDATION', `账本格式不对：${where}缺少有效的屏幕使用时间凭证。`);
    }
    const evidence = parseEvidence(value.evidence)!;
    if (evidenceIds.has(evidence.id)) {
      return fail('VALIDATION', `账本格式不对：${where}的凭证编号重复了。`);
    }

    const key = `${value.roundId}|${value.playerId}|${value.nightDate}`;
    if (uniqueKeys.has(key)) {
      return fail('VALIDATION', '账本格式不对：同一局里，同一个人在同一夜出现了两次。');
    }

    recordIds.add(value.id);
    uniqueKeys.add(key);
    evidenceIds.add(evidence.id);
    records.push({
      id: value.id,
      roundId: value.roundId,
      playerId: value.playerId,
      nightDate: value.nightDate,
      sleptAt: value.sleptAt,
      createdAt: value.createdAt,
      updatedAt: value.updatedAt,
      evidence,
    });
  }

  return ok(normalizeLedger({
    schemaVersion: SCHEMA_VERSION,
    activeRoundId: activeRound.id,
    rounds,
    records,
  }));
}

function parseEvidence(value: unknown): EvidenceMeta | null {
  if (!isRecord(value)) return null;
  if (!isBoundedId(value.id)) return null;
  if (typeof value.sha256 !== 'string' || !SHA256_RE.test(value.sha256)) return null;
  if (!isMime(value.mime)) return null;
  if (
    typeof value.bytes !== 'number' ||
    !Number.isInteger(value.bytes) ||
    value.bytes < 1 ||
    value.bytes > MAX_EVIDENCE_BYTES
  ) {
    return null;
  }
  if (
    typeof value.width !== 'number' ||
    typeof value.height !== 'number' ||
    !Number.isInteger(value.width) ||
    !Number.isInteger(value.height) ||
    value.width < 1 ||
    value.height < 1 ||
    value.width > MAX_EVIDENCE_EDGE ||
    value.height > MAX_EVIDENCE_EDGE
  ) {
    return null;
  }
  if (!isTimestamp(value.submittedAt)) return null;
  return {
    id: value.id,
    sha256: value.sha256,
    mime: value.mime,
    bytes: value.bytes,
    width: value.width,
    height: value.height,
    submittedAt: value.submittedAt,
  };
}

export function normalizeLedgerForCompare(data: LedgerData): LedgerData {
  const roundIndex = new Map(data.rounds.map((round, index) => [round.id, index]));
  const rounds = [...data.rounds].sort((a, b) => a.number - b.number);
  const records = [...data.records].sort((a, b) => {
    const roundDelta = (roundIndex.get(a.roundId) ?? 0) - (roundIndex.get(b.roundId) ?? 0);
    if (roundDelta !== 0) return roundDelta;
    if (a.nightDate !== b.nightDate) return a.nightDate < b.nightDate ? -1 : 1;
    return PLAYER_ORDER[a.playerId] - PLAYER_ORDER[b.playerId];
  });
  return {
    schemaVersion: SCHEMA_VERSION,
    activeRoundId: data.activeRoundId,
    rounds,
    records,
  };
}

const normalizeLedger = normalizeLedgerForCompare;

export function serializeLedger(data: LedgerData): string {
  return JSON.stringify(data);
}
