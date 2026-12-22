import { describe, expect, it } from 'vitest';
import { parseLedgerDocument, serializeLedger } from './schema';
import { clone, makeLedger, makeRecord, makeRound } from '../test/fixtures';

const createdAt = '2026-12-20T00:00:00.000Z';

function validData() {
  return makeLedger({
    records: [
      makeRecord({
        id: 'rec-1',
        roundId: 'r1',
        playerId: 'moyu',
        nightDate: '2026-12-23',
        sleptAt: '2026-12-24T01:26',
        evidence: {
          id: 'ev-1',
          sha256: 'a'.repeat(64),
          mime: 'image/jpeg',
          bytes: 180_000,
          width: 1170,
          height: 2532,
          submittedAt: '2026-12-24T02:05:00.000Z',
        },
      }),
      makeRecord({
        id: 'rec-2',
        roundId: 'r1',
        playerId: 'owen',
        nightDate: '2026-12-22',
        sleptAt: '2026-12-22T23:40',
        evidence: {
          id: 'ev-2',
          sha256: 'b'.repeat(64),
          mime: 'image/png',
          bytes: 90_000,
          width: 1170,
          height: 2532,
          submittedAt: '2026-12-23T04:00:00.000Z',
        },
      }),
    ],
  });
}

describe('云端账本结构校验（含凭证）', () => {
  it('合法账本通过并规范化排序（局数升序、记录按夜升序）', () => {
    const data: any = clone(validData());
    data.records.reverse();
    const result = parseLedgerDocument(data);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.records.map((record) => record.nightDate)).toEqual(['2026-12-22', '2026-12-23']);
    expect(JSON.parse(serializeLedger(result.value))).toEqual(result.value);
  });

  it('空值、非对象、缺版本、未来版本都给出明确错误', () => {
    for (const bad of [null, undefined, 'text', [], 42]) {
      const result = parseLedgerDocument(bad);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe('VALIDATION');
    }
    const missing = parseLedgerDocument({ rounds: [] });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe('VALIDATION');

    const future = parseLedgerDocument({ ...validData(), schemaVersion: 99 });
    expect(future.ok).toBe(false);
    if (!future.ok) {
      expect(future.error.code).toBe('VERSION');
      expect(future.error.message).toContain('更新版本');
    }
  });

  it.each([
    ['没有凭证字段', (d: any) => { delete d.records[0].evidence; }],
    ['凭证编号为空', (d: any) => { d.records[0].evidence.id = ''; }],
    ['摘要不是 64 位小写十六进制', (d: any) => { d.records[0].evidence.sha256 = 'xyz'; }],
    ['图片类型不在白名单', (d: any) => { d.records[0].evidence.mime = 'image/heic'; }],
    ['图片体积为 0', (d: any) => { d.records[0].evidence.bytes = 0; }],
    ['图片体积超上限', (d: any) => { d.records[0].evidence.bytes = 2_800_001; }],
    ['图片体积不是整数', (d: any) => { d.records[0].evidence.bytes = 12.5; }],
    ['图片宽度非法', (d: any) => { d.records[0].evidence.width = 0; }],
    ['图片高度非法', (d: any) => { d.records[0].evidence.height = 6001; }],
    ['提交时间无效', (d: any) => { d.records[0].evidence.submittedAt = 'yesterday'; }],
    ['两条记录复用同一张凭证', (d: any) => { d.records[1].evidence.id = d.records[0].evidence.id; }],
  ])('凭证不合法：%s → VALIDATION', (_label, mutate) => {
    const data: any = clone(validData());
    mutate(data);
    const result = parseLedgerDocument(data);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('VALIDATION');
      expect(result.error.message).toContain('凭证');
    }
  });

  it.each([
    ['同一局同一人同一夜重复', (data: any) => { data.records.push(clone(data.records[0])); }],
    ['记录编号重复', (data: any) => { data.records[1].id = data.records[0].id; }],
    ['夜晚与入睡时刻不一致', (data: any) => { data.records[0].nightDate = '2026-12-22'; }],
    ['日期不存在（2 月 30 日）', (data: any) => {
      data.records[0].sleptAt = '2026-02-30T01:26';
      data.records[0].nightDate = '2026-02-29';
    }],
    ['时间超出 24 小时制', (data: any) => { data.records[0].sleptAt = '2026-12-24T24:01'; }],
    ['玩家无法识别', (data: any) => { data.records[0].playerId = 'stranger'; }],
    ['指向不存在的一局', (data: any) => { data.records[0].roundId = 'ghost'; }],
    ['时间戳无效', (data: any) => { data.records[0].createdAt = 'not-a-date'; }],
    ['当前局已被封账', (data: any) => { data.rounds[0].closedAt = createdAt; }],
    ['找不到当前局', (data: any) => { data.activeRoundId = 'ghost'; }],
    ['非当前局没有封账时间', (data: any) => {
      data.rounds.push({ id: 'r2', number: 2, createdAt, closedAt: null, startNight: '2026-12-23' });
      data.activeRoundId = 'r2';
    }],
    ['局数重复', (data: any) => {
      data.rounds[0].closedAt = createdAt;
      data.rounds.push({ id: 'r2', number: 1, createdAt, closedAt: null, startNight: null });
      data.activeRoundId = 'r2';
    }],
  ])('账本结构不合法：%s → VALIDATION', (_label, mutate) => {
    const data: any = clone(validData());
    mutate(data);
    const result = parseLedgerDocument(data);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('VALIDATION');
  });

  it('记录早于本局起始夜会被拒绝', () => {
    const data = validData();
    const modified = makeLedger({
      rounds: [
        makeRound({ id: 'r1', number: 1, closedAt: '2026-12-23T00:00:00.000Z' }),
        makeRound({ id: 'r2', number: 2, startNight: '2026-12-23' }),
      ],
      activeRoundId: 'r2',
      records: [
        makeRecord({
          id: 'old-in-new',
          roundId: 'r2',
          playerId: 'moyu',
          nightDate: '2026-12-22',
          sleptAt: '2026-12-22T23:30',
        }),
      ],
    });
    const result = parseLedgerDocument(modified);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toContain('早于第 2 局的起始夜');
    expect(data.records).toHaveLength(2);
  });
});
