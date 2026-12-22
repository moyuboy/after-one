import { describe, expect, it } from 'vitest';
import type { LedgerData } from './model';
import { tallyRound } from './tally';
import { makeRecord } from '../test/fixtures';

const data: LedgerData = {
  schemaVersion: 1,
  activeRoundId: 'r1',
  rounds: [
    { id: 'r1', number: 1, createdAt: '2026-12-20T00:00:00.000Z', closedAt: '2026-12-24T00:00:00.000Z', startNight: null },
    { id: 'r2', number: 2, createdAt: '2026-12-24T00:00:00.000Z', closedAt: null, startNight: '2026-12-23' },
  ],
  records: [
    // 夜 12-20：两人准点
    makeRecord({ roundId: 'r1', playerId: 'moyu', nightDate: '2026-12-20', sleptAt: '2026-12-20T23:40' }),
    makeRecord({ roundId: 'r1', playerId: 'owen', nightDate: '2026-12-20', sleptAt: '2026-12-21T00:55' }),
    // 夜 12-21：摸鱼过点，Owen 未记
    makeRecord({ roundId: 'r1', playerId: 'moyu', nightDate: '2026-12-21', sleptAt: '2026-12-22T01:01' }),
    // 夜 12-22：摸鱼准点，Owen 过点
    makeRecord({ roundId: 'r1', playerId: 'moyu', nightDate: '2026-12-22', sleptAt: '2026-12-22T23:59' }),
    makeRecord({ roundId: 'r1', playerId: 'owen', nightDate: '2026-12-22', sleptAt: '2026-12-23T02:10' }),
    // 夜 12-23：摸鱼 01:00 整（不算），Owen 01:00 后
    makeRecord({ roundId: 'r1', playerId: 'moyu', nightDate: '2026-12-23', sleptAt: '2026-12-24T01:00' }),
    makeRecord({ roundId: 'r1', playerId: 'owen', nightDate: '2026-12-23', sleptAt: '2026-12-24T01:01' }),
    // 新一局有一条记录
    makeRecord({ roundId: 'r2', playerId: 'owen', nightDate: '2026-12-24', sleptAt: '2026-12-25T02:00' }),
  ],
};

describe('按局派生统计', () => {
  const round1 = tallyRound(data, 'r1');
  const round2 = tallyRound(data, 'r2');

  it('只统计当前局记录，绝不串局', () => {
    expect(round1.totalRecords).toBe(7);
    expect(round1.totalLate).toBe(3);
    expect(round1.late).toEqual({ moyu: 1, owen: 2 });
    expect(round1.stats.moyu).toEqual({ recorded: 4, late: 1, onTime: 3 });
    expect(round1.stats.owen).toEqual({ recorded: 3, late: 2, onTime: 1 });
    expect(round2.totalRecords).toBe(1);
    expect(round2.late).toEqual({ moyu: 0, owen: 1 });
  });

  it('01:00 整不算过点，有记录的夜按倒序分组', () => {
    expect(round1.nights.map((night) => night.nightDate)).toEqual([
      '2026-12-23',
      '2026-12-22',
      '2026-12-21',
      '2026-12-20',
    ]);
    const night2324 = round1.nights.find((night) => night.nightDate === '2026-12-23')!;
    expect(night2324.complete).toBe(true);
    expect(night2324.anyLate).toBe(true);
    const night2122 = round1.nights.find((night) => night.nightDate === '2026-12-21')!;
    expect(night2122.complete).toBe(false);
    expect(night2122.pendingPlayers).toEqual(['owen']);
  });

  it('缺录夜不冒充完整夜，也不算对方准点', () => {
    expect(round1.recordedNights).toBe(4);
    expect(round1.completeNights).toBe(3);
    expect(round1.pendingNights).toBe(1);
    expect(round1.hasRecords).toBe(true);
  });

  it('空局/不存在的局返回零值', () => {
    const empty = tallyRound(data, 'missing');
    expect(empty.hasRecords).toBe(false);
    expect(empty.totalRecords).toBe(0);
    expect(empty.nights).toEqual([]);
    expect(empty.late).toEqual({ moyu: 0, owen: 0 });
  });
});
