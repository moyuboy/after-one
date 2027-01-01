import { describe, expect, it } from 'vitest';
import { addDays, resolveSleptAt } from '../domain/night';
import type { GoalId } from '../domain/play';
import type { LedgerData, PlayerId, Round, SleepRecord } from '../domain/model';
import { makeLedger, makeRecord, makeRound } from '../test/fixtures';
import {
  EARLY_SLEEP_OFFSET_MINUTES,
  evaluatePredictions,
  formatGoalStatus,
  formatWeekRange,
  getAvatarAccessories,
  goalOutcomeLabel,
  recordsForRound,
  selectGoalProgress,
  selectPayerStreak,
  selectRoundNights,
  selectWeeklyAwards,
  selectYearbook,
} from './funSelectors';

const START = '2026-12-20'; // 周日
const NIGHTS = ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'] as const;

function rec(roundId: string, playerId: PlayerId, nightDate: string, clock: string, id?: string): SleepRecord {
  return makeRecord({
    ...(id === undefined ? {} : { id }),
    roundId,
    playerId,
    nightDate,
    sleptAt: resolveSleptAt(nightDate, clock),
  });
}

function weekRound(overrides: Partial<Round> = {}): Round {
  return makeRound({ id: 'r1', number: 1, startNight: START, ...overrides });
}

function roundData(
  round: Round,
  records: readonly SleepRecord[],
  extraRounds: readonly Round[] = [],
): LedgerData {
  return makeLedger({ rounds: [round, ...extraRounds], activeRoundId: round.id, records });
}

function goalOf(
  data: LedgerData,
  round: Round,
  playerId: PlayerId,
  goalId: GoalId,
  ended: boolean,
) {
  return selectGoalProgress(data, round, playerId, goalId, ended);
}

describe('recordsForRound', () => {
  it('只保留本局且落在周日~周四比拼夜内的记录', () => {
    const round = weekRound();
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '23:30'),
      rec('r1', 'owen', '2026-12-24', '00:20'),
      rec('r1', 'moyu', '2026-12-25', '23:00'), // 周五
      rec('r1', 'owen', '2026-12-26', '23:00'), // 周六
      rec('r0', 'moyu', '2026-12-21', '23:00'), // 别局
      rec('r2', 'moyu', '2026-12-29', '23:00'), // 别局
    ]);
    expect(recordsForRound(data, round).map((record) => `${record.roundId}:${record.nightDate}`)).toEqual([
      'r1:2026-12-20',
      'r1:2026-12-24',
    ]);
  });

  it('旧局 startNight 为 null 时只按 roundId 保留，不崩溃', () => {
    const round = makeRound({ id: 'r1', number: 1, startNight: null });
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-25', '23:00'),
      rec('r1', 'owen', '2026-12-20', '00:30'),
      rec('r0', 'moyu', '2026-12-21', '23:00'),
    ]);
    expect(recordsForRound(data, round).map((record) => record.nightDate)).toEqual([
      '2026-12-25',
      '2026-12-20',
    ]);
  });

  it('现代周即使传入非周日 startNight，也排除周五/周六记录', () => {
    const round = makeRound({ id: 'r1', number: 1, startNight: '2026-12-23' }); // 周三（非法但防御性输入）
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-24', '23:30'), // 周四：比拼夜
      rec('r1', 'moyu', '2026-12-25', '01:30'), // 周五：不计
      rec('r1', 'owen', '2026-12-26', '01:30'), // 周六：不计
    ]);
    expect(recordsForRound(data, round).map((record) => record.nightDate)).toEqual(['2026-12-24']);
    const awards = selectWeeklyAwards(data, round);
    expect(awards.totalRecords).toBe(1);
    expect(awards.totalLate).toBe(0);
    expect(selectYearbook(data).totalRecords).toBe(1);
    expect(selectYearbook(data).totalLate).toBe(0);
    expect(goalOf(data, round, 'moyu', 'three-on-time', true).recorded).toBe(1);
  });
});

describe('selectWeeklyAwards', () => {
  it('空账返回 hasRecords false、null/空集合与 0 计数', () => {
    const ledger = makeLedger();
    const awards = selectWeeklyAwards(ledger, ledger.rounds[0]);
    expect(awards).toEqual({
      hasRecords: false,
      earliest: null,
      latest: null,
      closest: null,
      steadiest: [],
      perfect: false,
      gatekeepers: [],
      totalRecords: 0,
      totalLate: 0,
    });
  });

  it('只统计本周（roundId + 周日~周四），周五/周六与别周记录不得混入', () => {
    const round = weekRound();
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-21', '23:10'), // 本周唯一有效
      rec('r1', 'owen', '2026-12-25', '20:00'), // 周五：若混入会抢 earliest
      rec('r1', 'moyu', '2026-12-26', '01:30'), // 周六：若混入会抢 latest
      rec('r0', 'owen', '2026-12-20', '19:00'), // 别局：更早
      rec('r9', 'moyu', '2026-12-22', '01:45'), // 别局：更晚
    ]);
    const awards = selectWeeklyAwards(data, round);
    expect(awards.hasRecords).toBe(true);
    expect(awards.totalRecords).toBe(1);
    expect(awards.totalLate).toBe(0);
    expect(awards.earliest).toMatchObject({
      playerId: 'moyu',
      nightDate: '2026-12-21',
      clock: '23:10',
      minutesIntoNight: 310,
    });
    expect(awards.latest).toMatchObject({ playerId: 'moyu', nightDate: '2026-12-21', clock: '23:10' });
    expect(awards.closest).toMatchObject({ playerId: 'moyu', clock: '23:10', late: false });
  });

  it('earliest / latest 跨午夜比较正确：23:30 早于 00:30，01:00 晚于 23:30', () => {
    const round = weekRound();
    const early = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '00:30'), // 390
      rec('r1', 'owen', '2026-12-20', '23:30'), // 330
    ]);
    const awards = selectWeeklyAwards(early, round);
    expect(awards.earliest).toMatchObject({ playerId: 'owen', clock: '23:30', minutesIntoNight: 330 });
    expect(awards.latest).toMatchObject({ playerId: 'moyu', clock: '00:30', minutesIntoNight: 390 });

    const late = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '23:30'), // 330
      rec('r1', 'owen', '2026-12-21', '01:00'), // 420
    ]);
    const awards2 = selectWeeklyAwards(late, round);
    expect(awards2.earliest).toMatchObject({ playerId: 'moyu', clock: '23:30', minutesIntoNight: 330 });
    expect(awards2.latest).toMatchObject({ playerId: 'owen', clock: '01:00', minutesIntoNight: 420 });
  });

  it.each([
    ['01:00', 420, 0, false],
    ['01:01', 421, 1, true],
    ['00:58', 418, 2, false],
    ['00:59', 419, 1, false],
  ] as const)(
    'closest：%s → diff %i、late %s',
    (clock, minutesIntoNight, diffMinutes, late) => {
      const round = weekRound();
      const data = roundData(round, [rec('r1', 'moyu', '2026-12-21', clock)]);
      const awards = selectWeeklyAwards(data, round);
      expect(awards.closest).toEqual({
        playerId: 'moyu',
        nightDate: '2026-12-21',
        clock,
        minutesIntoNight,
        diffMinutes,
        late,
      });
    },
  );

  it('closest 在多条记录里挑离 01:00 最近的一夜', () => {
    const round = weekRound();
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '23:00'), // diff 60
      rec('r1', 'owen', '2026-12-21', '00:58'), // diff 2
      rec('r1', 'moyu', '2026-12-22', '01:04'), // diff 4
    ]);
    expect(selectWeeklyAwards(data, round).closest).toMatchObject({
      playerId: 'owen',
      clock: '00:58',
      diffMinutes: 2,
      late: false,
    });
  });

  it('steadiest 并列时全部列出，且准点包含 01:00 整、过点严格晚于 01:00', () => {
    const round = weekRound();
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '23:00'), // 准点
      rec('r1', 'owen', '2026-12-20', '01:00'), // 准点（整点）
      rec('r1', 'moyu', '2026-12-21', '23:30'), // 准点
      rec('r1', 'owen', '2026-12-21', '01:01'), // 过点
      rec('r1', 'moyu', '2026-12-22', '01:01'), // 过点
      rec('r1', 'owen', '2026-12-22', '23:00'), // 准点
    ]);
    const awards = selectWeeklyAwards(data, round);
    expect(awards.totalLate).toBe(2);
    expect(awards.steadiest).toEqual([
      { playerId: 'moyu', onTimeNights: 2 },
      { playerId: 'owen', onTimeNights: 2 },
    ]);
  });

  it('steadiest 只有一人准点时只列该人；无人准点则为空数组', () => {
    const round = weekRound();

    const oneLeader = selectWeeklyAwards(
      roundData(round, [
        rec('r1', 'moyu', '2026-12-20', '23:00'),
        rec('r1', 'moyu', '2026-12-21', '00:30'),
        rec('r1', 'owen', '2026-12-20', '23:30'),
        rec('r1', 'owen', '2026-12-21', '01:01'),
      ]),
      round,
    );
    expect(oneLeader.steadiest).toEqual([{ playerId: 'moyu', onTimeNights: 2 }]);

    const allLate = selectWeeklyAwards(
      roundData(round, [
        rec('r1', 'moyu', '2026-12-20', '01:01'),
        rec('r1', 'owen', '2026-12-20', '01:02'),
        rec('r1', 'moyu', '2026-12-21', '02:00'),
      ]),
      round,
    );
    expect(allLate.steadiest).toEqual([]);
    expect(allLate.totalLate).toBe(3);
    expect(allLate.hasRecords).toBe(true);
  });

  it('gatekeepers 只认刚好 01:00（00:59 / 01:01 不算）', () => {
    const round = weekRound();
    const both = selectWeeklyAwards(
      roundData(round, [
        rec('r1', 'moyu', '2026-12-20', '01:00'),
        rec('r1', 'owen', '2026-12-21', '01:00'),
        rec('r1', 'moyu', '2026-12-22', '00:59'),
        rec('r1', 'owen', '2026-12-23', '01:01'),
      ]),
      round,
    );
    expect(both.gatekeepers).toEqual(['moyu', 'owen']);

    const onlyMoyu = selectWeeklyAwards(
      roundData(round, [
        rec('r1', 'moyu', '2026-12-20', '01:00'),
        rec('r1', 'owen', '2026-12-21', '00:59'),
        rec('r1', 'owen', '2026-12-22', '01:01'),
      ]),
      round,
    );
    expect(onlyMoyu.gatekeepers).toEqual(['moyu']);
  });

  it('perfect 需 5 夜 × 2 人共 10 条凭证，缺一条即 false', () => {
    const round = weekRound();
    const full = NIGHTS.flatMap((night) => [
      rec('r1', 'moyu', night, '23:30'),
      rec('r1', 'owen', night, '23:40'),
    ]);
    expect(full).toHaveLength(10);

    const complete = selectWeeklyAwards(roundData(round, full), round);
    expect(complete.totalRecords).toBe(10);
    expect(complete.perfect).toBe(true);

    const missingOneNight = selectWeeklyAwards(roundData(round, full.slice(0, 9)), round);
    expect(missingOneNight.totalRecords).toBe(9);
    expect(missingOneNight.perfect).toBe(false);

    const missingOneNightButFridayFilled = selectWeeklyAwards(
      roundData(round, [
        ...full.slice(0, 9),
        rec('r1', 'owen', '2026-12-24', '23:30'), // 周四补齐
        rec('r1', 'moyu', '2026-12-25', '23:30'), // 周五：不算
        rec('r1', 'owen', '2026-12-25', '23:30'), // 周五：不算
      ]),
      round,
    );
    expect(missingOneNightButFridayFilled.totalRecords).toBe(10);
    expect(missingOneNightButFridayFilled.perfect).toBe(true);

    const nineInWeekPlusFriday = selectWeeklyAwards(
      roundData(round, [
        ...full.slice(0, 9),
        rec('r1', 'owen', '2026-12-25', '23:30'), // 用周五替代缺失的周四
      ]),
      round,
    );
    expect(nineInWeekPlusFriday.totalRecords).toBe(9);
    expect(nineInWeekPlusFriday.perfect).toBe(false);
  });

  it('旧周 startNight 为 null 时只按 roundId 统计、不崩，perfect 保持 false', () => {
    const round = makeRound({ id: 'r1', number: 1, startNight: null });
    const records = [
      ...NIGHTS.flatMap((night) => [
        rec('r1', 'moyu', night, '23:30'),
        rec('r1', 'owen', night, '23:40'),
      ]),
      rec('r1', 'moyu', '2026-12-25', '23:00'), // 旧数据没有周界，照样计入
      rec('r0', 'owen', '2026-12-20', '22:00'), // 别局除外
    ];
    const awards = selectWeeklyAwards(roundData(round, records), round);
    expect(awards.hasRecords).toBe(true);
    expect(awards.totalRecords).toBe(11);
    expect(awards.perfect).toBe(false);
    expect(awards.earliest).toMatchObject({ playerId: 'moyu', clock: '23:00' });
  });
});

describe('getAvatarAccessories', () => {
  const round = weekRound();
  const awards = selectWeeklyAwards(
    roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '23:10'), // earliest
      rec('r1', 'owen', '2026-12-21', '01:00'), // 刚好 01:00
      rec('r1', 'owen', '2026-12-22', '01:01'), // 过点，不给 clock
    ]),
    round,
  );

  it('earliest 得 crown、payerId 得 bib、01:00 得 clock', () => {
    expect(getAvatarAccessories(awards, 'moyu', 'moyu')).toEqual({ crown: true, bib: true, clock: false });
    expect(getAvatarAccessories(awards, 'owen', 'moyu')).toEqual({ crown: false, bib: false, clock: true });
    expect(getAvatarAccessories(awards, 'owen', 'owen')).toEqual({ crown: false, bib: true, clock: true });
    expect(getAvatarAccessories(awards, 'moyu', 'owen')).toEqual({ crown: true, bib: false, clock: false });
  });

  it('payerId 为 null 时无人得 bib', () => {
    expect(getAvatarAccessories(awards, 'moyu', null)).toEqual({ crown: true, bib: false, clock: false });
    expect(getAvatarAccessories(awards, 'owen', null)).toEqual({ crown: false, bib: false, clock: true });
  });

  it('无记录时所有挂件均为 false', () => {
    const empty = selectWeeklyAwards(makeLedger(), makeLedger().rounds[0]);
    expect(getAvatarAccessories(empty, 'moyu', 'owen')).toEqual({ crown: false, bib: false, clock: false });
    expect(getAvatarAccessories(empty, 'owen', null)).toEqual({ crown: false, bib: false, clock: false });
  });

  it('earliest 刚好 01:00 时同时获得 crown 与 clock', () => {
    const onlyCutoff = selectWeeklyAwards(
      roundData(round, [rec('r1', 'moyu', '2026-12-20', '01:00')]),
      round,
    );
    expect(getAvatarAccessories(onlyCutoff, 'moyu', 'owen')).toEqual({
      crown: true,
      bib: false,
      clock: true,
    });
    expect(getAvatarAccessories(onlyCutoff, 'owen', 'owen')).toEqual({
      crown: false,
      bib: true,
      clock: false,
    });
  });
});

describe('evaluatePredictions', () => {
  it('无预言（round 缺省、无 play、play 为空）时 pick / hit 均为 null', () => {
    const cases: (Round | undefined)[] = [
      undefined,
      makeRound({ id: 'r1', number: 1 }),
      makeRound({ id: 'r1', number: 1, play: {} }),
      makeRound({ id: 'r1', number: 1, play: { stickers: { moyu: 'early-sleep' } } }),
    ];
    for (const round of cases) {
      expect(evaluatePredictions(round, 'moyu')).toEqual({
        moyu: { pick: null, hit: null },
        owen: { pick: null, hit: null },
      });
      expect(evaluatePredictions(round, 'owen')).toEqual({
        moyu: { pick: null, hit: null },
        owen: { pick: null, hit: null },
      });
    }
  });

  it('有付款人时按预言对照给出 hit true / false', () => {
    const round = makeRound({
      id: 'r1',
      number: 1,
      play: { predictions: { moyu: 'owen', owen: 'owen' } },
    });
    expect(evaluatePredictions(round, 'owen')).toEqual({
      moyu: { pick: 'owen', hit: true },
      owen: { pick: 'owen', hit: true },
    });
    expect(evaluatePredictions(round, 'moyu')).toEqual({
      moyu: { pick: 'owen', hit: false },
      owen: { pick: 'owen', hit: false },
    });
  });

  it('只押了一人时，另一人 pick / hit 均为 null', () => {
    const round = makeRound({
      id: 'r1',
      number: 1,
      play: { predictions: { moyu: 'owen' } },
    });
    expect(evaluatePredictions(round, 'owen')).toEqual({
      moyu: { pick: 'owen', hit: true },
      owen: { pick: null, hit: null },
    });
    expect(evaluatePredictions(round, 'moyu')).toEqual({
      moyu: { pick: 'owen', hit: false },
      owen: { pick: null, hit: null },
    });
  });

  it('payerId 为 null（空账流局）时保留 pick，但 hit 为 null', () => {
    const round = makeRound({
      id: 'r1',
      number: 1,
      play: { predictions: { moyu: 'owen', owen: 'moyu' } },
    });
    expect(evaluatePredictions(round, null)).toEqual({
      moyu: { pick: 'owen', hit: null },
      owen: { pick: 'moyu', hit: null },
    });
  });

  it('缺 play 或只有其它支线字段时不崩', () => {
    const round = makeRound({
      id: 'r1',
      number: 1,
      play: { meal: { redeemedAt: '2026-12-29T10:00:00.000Z', redeemedBy: 'owen' } },
    });
    expect(evaluatePredictions(round, 'owen')).toEqual({
      moyu: { pick: null, hit: null },
      owen: { pick: null, hit: null },
    });
  });
});

describe('selectGoalProgress – zero-late', () => {
  const round = weekRound();

  it('open 无记录：pending，met false', () => {
    expect(goalOf(roundData(round, []), round, 'moyu', 'zero-late', false)).toMatchObject({
      goalId: 'zero-late',
      status: 'pending',
      met: false,
      ended: false,
      recorded: 0,
      late: 0,
      onTime: 0,
      early: 0,
    });
  });

  it('open 有记录且 0 过点：on-track，但 met 仍为 false', () => {
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '23:30'),
      rec('r1', 'moyu', '2026-12-21', '01:00'), // 整点不算过点
      rec('r1', 'moyu', '2026-12-22', '00:20'), // 早睡
    ]);
    expect(goalOf(data, round, 'moyu', 'zero-late', false)).toMatchObject({
      status: 'on-track',
      met: false,
      ended: false,
      recorded: 3,
      late: 0,
      onTime: 3,
      early: 2,
    });
  });

  it('open 一旦有晚于 01:00 的记录：broken', () => {
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '23:30'),
      rec('r1', 'moyu', '2026-12-21', '01:01'),
    ]);
    expect(goalOf(data, round, 'moyu', 'zero-late', false)).toMatchObject({
      status: 'broken',
      met: false,
      ended: false,
      recorded: 2,
      late: 1,
      onTime: 1,
    });
  });

  it('ended 有记录且 0 过点：done，met true', () => {
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '23:30'),
      rec('r1', 'moyu', '2026-12-21', '01:00'),
    ]);
    expect(goalOf(data, round, 'moyu', 'zero-late', true)).toMatchObject({
      status: 'done',
      met: true,
      ended: true,
      recorded: 2,
      late: 0,
    });
  });

  it('ended 无记录：missed（不交凭证不算达成）', () => {
    expect(goalOf(roundData(round, []), round, 'moyu', 'zero-late', true)).toMatchObject({
      status: 'missed',
      met: false,
      ended: true,
      recorded: 0,
      late: 0,
    });
  });

  it('ended 有过点：broken 而不是 done，met false', () => {
    const data = roundData(round, [rec('r1', 'moyu', '2026-12-20', '01:01')]);
    const progress = goalOf(data, round, 'moyu', 'zero-late', true);
    expect(progress.status).toBe('broken');
    expect(progress.status).not.toBe('done');
    expect(progress.met).toBe(false);
    expect(progress).toMatchObject({ ended: true, recorded: 1, late: 1 });
  });

  it('只统计本人：别人的过点不打破我的 zero-late，别人的记录也不凑我的数', () => {
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '23:30'),
      rec('r1', 'owen', '2026-12-20', '01:30'),
      rec('r1', 'owen', '2026-12-21', '01:40'),
    ]);
    expect(goalOf(data, round, 'moyu', 'zero-late', false)).toMatchObject({
      status: 'on-track',
      met: false,
      recorded: 1,
      late: 0,
      onTime: 1,
    });
    expect(goalOf(data, round, 'moyu', 'zero-late', true)).toMatchObject({
      status: 'done',
      met: true,
      recorded: 1,
    });
    expect(goalOf(data, round, 'owen', 'zero-late', false)).toMatchObject({
      status: 'broken',
      met: false,
      recorded: 2,
      late: 2,
    });
  });

  it('周五/周六与别周记录不计入：不会因此 broken，也不计入 recorded', () => {
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '23:30'),
      rec('r1', 'moyu', '2026-12-25', '01:30'), // 周五
      rec('r1', 'moyu', '2026-12-26', '01:40'), // 周六
      rec('r0', 'moyu', '2026-12-21', '01:50'), // 别周
    ]);
    expect(goalOf(data, round, 'moyu', 'zero-late', false)).toMatchObject({
      status: 'on-track',
      met: false,
      recorded: 1,
      late: 0,
    });
    expect(goalOf(data, round, 'moyu', 'zero-late', true)).toMatchObject({
      status: 'done',
      met: true,
      recorded: 1,
    });
  });
});

describe('selectGoalProgress – three-on-time', () => {
  const round = weekRound();

  it('open 有 2 条准点：on-track 2/3，met false', () => {
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '23:30'),
      rec('r1', 'moyu', '2026-12-21', '01:00'),
    ]);
    const progress = goalOf(data, round, 'moyu', 'three-on-time', false);
    expect(progress).toMatchObject({
      goalId: 'three-on-time',
      status: 'on-track',
      met: false,
      recorded: 2,
      onTime: 2,
      late: 0,
    });
    expect(progress.progressLabel).toBe('2 / 3 夜准点');
  });

  it('3 条准点即 done，met true', () => {
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '23:30'),
      rec('r1', 'moyu', '2026-12-21', '00:30'),
      rec('r1', 'moyu', '2026-12-22', '01:00'),
    ]);
    const progress = goalOf(data, round, 'moyu', 'three-on-time', false);
    expect(progress).toMatchObject({ status: 'done', met: true, onTime: 3, late: 0 });
    expect(progress.progressLabel).toBe('3 / 3 夜准点');
  });

  it('ended 只有 2 条准点：missed，met false', () => {
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '23:30'),
      rec('r1', 'moyu', '2026-12-21', '01:00'),
    ]);
    expect(goalOf(data, round, 'moyu', 'three-on-time', true)).toMatchObject({
      status: 'missed',
      met: false,
      ended: true,
      onTime: 2,
    });
  });

  it('01:00 整算准点，01:01 算过点且不凑准点夜数', () => {
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '01:00'),
      rec('r1', 'moyu', '2026-12-21', '01:00'),
      rec('r1', 'moyu', '2026-12-22', '01:01'),
      rec('r1', 'moyu', '2026-12-23', '01:01'),
    ]);
    const progress = goalOf(data, round, 'moyu', 'three-on-time', false);
    expect(progress).toMatchObject({
      status: 'on-track',
      met: false,
      recorded: 4,
      onTime: 2,
      late: 2,
    });
  });

  it('周五/周六与别周不计入准点夜数', () => {
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '23:30'),
      rec('r1', 'moyu', '2026-12-21', '23:40'),
      rec('r1', 'moyu', '2026-12-25', '23:30'), // 周五
      rec('r1', 'moyu', '2026-12-26', '23:30'), // 周六
      rec('r0', 'moyu', '2026-12-22', '23:30'), // 别周
    ]);
    expect(goalOf(data, round, 'moyu', 'three-on-time', false)).toMatchObject({
      status: 'on-track',
      met: false,
      recorded: 2,
      onTime: 2,
    });
    expect(goalOf(data, round, 'moyu', 'three-on-time', true)).toMatchObject({
      status: 'missed',
      met: false,
      onTime: 2,
    });
  });
});

describe('selectGoalProgress – three-early', () => {
  const round = weekRound();

  it('00:30（含）算早睡，00:31 不算；需 3 条才 done', () => {
    const twoEarly = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '00:30'),
      rec('r1', 'moyu', '2026-12-21', '00:30'),
      rec('r1', 'moyu', '2026-12-22', '00:31'),
    ]);
    const progress = goalOf(twoEarly, round, 'moyu', 'three-early', false);
    expect(progress).toMatchObject({
      goalId: 'three-early',
      status: 'on-track',
      met: false,
      recorded: 3,
      early: 2,
      onTime: 3,
      late: 0,
    });
    expect(progress.progressLabel).toBe('2 / 3 夜 00:30 前');

    const threeEarly = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '00:30'),
      rec('r1', 'moyu', '2026-12-21', '00:00'),
      rec('r1', 'moyu', '2026-12-22', '23:30'),
      rec('r1', 'moyu', '2026-12-23', '00:31'),
    ]);
    const done = goalOf(threeEarly, round, 'moyu', 'three-early', false);
    expect(done).toMatchObject({ status: 'done', met: true, recorded: 4, early: 3 });
    expect(done.progressLabel).toBe('3 / 3 夜 00:30 前');
  });

  it('ended 只有 2 条早睡：missed，met false', () => {
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '00:30'),
      rec('r1', 'moyu', '2026-12-21', '00:30'),
    ]);
    expect(goalOf(data, round, 'moyu', 'three-early', true)).toMatchObject({
      status: 'missed',
      met: false,
      ended: true,
      early: 2,
    });
  });

  it('周五/周六与别周记录不算早睡', () => {
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '00:30'),
      rec('r1', 'moyu', '2026-12-25', '00:10'), // 周五
      rec('r1', 'moyu', '2026-12-26', '00:10'), // 周六
      rec('r0', 'moyu', '2026-12-21', '00:10'), // 别周
    ]);
    expect(goalOf(data, round, 'moyu', 'three-early', false)).toMatchObject({
      status: 'on-track',
      met: false,
      recorded: 1,
      early: 1,
    });
  });
});

describe('selectGoalProgress – full-week', () => {
  const round = weekRound();
  const fiveNights = NIGHTS.map((night, index) =>
    rec('r1', 'moyu', night, '23:30', `fw-${index}`),
  );

  it('open 0 条：on-track（不是 pending），met false', () => {
    const progress = goalOf(roundData(round, []), round, 'moyu', 'full-week', false);
    expect(progress).toMatchObject({
      goalId: 'full-week',
      status: 'on-track',
      met: false,
      ended: false,
      recorded: 0,
    });
    expect(progress.progressLabel).toBe('0 / 5 夜全勤');
  });

  it('ended 0 条：missed，met false', () => {
    expect(goalOf(roundData(round, []), round, 'moyu', 'full-week', true)).toMatchObject({
      status: 'missed',
      met: false,
      ended: true,
      recorded: 0,
    });
  });

  it('4 条时 open 为 on-track、ended 为 missed；5 条即 done met true', () => {
    const four = roundData(round, fiveNights.slice(0, 4));
    expect(goalOf(four, round, 'moyu', 'full-week', false)).toMatchObject({
      status: 'on-track',
      met: false,
      recorded: 4,
    });
    expect(goalOf(four, round, 'moyu', 'full-week', true)).toMatchObject({
      status: 'missed',
      met: false,
      recorded: 4,
    });

    const five = roundData(round, fiveNights);
    const openDone = goalOf(five, round, 'moyu', 'full-week', false);
    expect(openDone).toMatchObject({ status: 'done', met: true, recorded: 5 });
    expect(openDone.progressLabel).toBe('5 / 5 夜全勤');
    expect(goalOf(five, round, 'moyu', 'full-week', true)).toMatchObject({
      status: 'done',
      met: true,
      recorded: 5,
    });
  });

  it('周五/周六与别周记录不凑全勤', () => {
    const data = roundData(round, [
      ...fiveNights.slice(0, 4),
      rec('r1', 'moyu', '2026-12-25', '23:30'), // 周五
      rec('r1', 'moyu', '2026-12-26', '23:30'), // 周六
      rec('r0', 'moyu', '2026-12-24', '23:30'), // 别周
      rec('r1', 'owen', '2026-12-24', '23:30'), // 别人的记录不算我的
    ]);
    expect(goalOf(data, round, 'moyu', 'full-week', false)).toMatchObject({
      status: 'on-track',
      met: false,
      recorded: 4,
    });
    expect(goalOf(data, round, 'moyu', 'full-week', true)).toMatchObject({
      status: 'missed',
      met: false,
      recorded: 4,
    });
  });
});

describe('selectRoundNights', () => {
  it('有 startNight 时固定返回周日→周四 5 夜，按人归档并判定 complete', () => {
    const round = weekRound();
    const data = roundData(round, [
      rec('r1', 'moyu', '2026-12-20', '23:30', 'n0-moyu'),
      rec('r1', 'owen', '2026-12-20', '23:40', 'n0-owen'),
      rec('r1', 'owen', '2026-12-22', '01:00', 'n2-owen'),
      rec('r1', 'moyu', '2026-12-24', '00:10', 'n4-moyu'),
      rec('r1', 'moyu', '2026-12-25', '23:00', 'friday-moyu'), // 周五排除
      rec('r0', 'owen', '2026-12-21', '23:00', 'other-owen'), // 别周排除
    ]);
    const nights = selectRoundNights(data, round);
    expect(nights.map((night) => night.nightDate)).toEqual([...NIGHTS]);
    expect(nights.map((night) => night.weekday)).toEqual([0, 1, 2, 3, 4]);
    expect(nights.map((night) => night.complete)).toEqual([true, false, false, false, false]);
    expect(nights[0].records.moyu?.id).toBe('n0-moyu');
    expect(nights[0].records.owen?.id).toBe('n0-owen');
    expect(nights[1].records).toEqual({});
    expect(nights[2].records.moyu).toBeUndefined();
    expect(nights[2].records.owen?.id).toBe('n2-owen');
    expect(nights[4].records.moyu?.id).toBe('n4-moyu');
    expect(nights[4].records.owen).toBeUndefined();
  });

  it('startNight 为 null 时按已有记录夜升序返回', () => {
    const round = makeRound({ id: 'r1', number: 1, startNight: null });
    const data = roundData(round, [
      rec('r1', 'owen', '2026-12-22', '23:00'),
      rec('r1', 'moyu', '2026-12-20', '23:00'),
      rec('r1', 'moyu', '2026-12-22', '23:30'),
      rec('r0', 'moyu', '2026-12-18', '23:00'),
    ]);
    const nights = selectRoundNights(data, round);
    expect(nights.map((night) => night.nightDate)).toEqual(['2026-12-20', '2026-12-22']);
    expect(nights.map((night) => night.weekday)).toEqual([0, 2]);
    expect(nights.map((night) => night.complete)).toEqual([false, true]);
    expect(nights[0].records.moyu?.nightDate).toBe('2026-12-20');
    expect(nights[0].records.owen).toBeUndefined();
    expect(nights[1].records.moyu?.nightDate).toBe('2026-12-22');
    expect(nights[1].records.owen?.nightDate).toBe('2026-12-22');
  });

  it('空账：有 startNight 返回 5 个空夜，无 startNight 返回空数组', () => {
    const modern = weekRound();
    const modernNights = selectRoundNights(roundData(modern, []), modern);
    expect(modernNights).toHaveLength(5);
    expect(modernNights.every((night) => !night.complete && Object.keys(night.records).length === 0)).toBe(
      true,
    );

    const legacy = makeRound({ id: 'r1', number: 1, startNight: null });
    expect(selectRoundNights(roundData(legacy, []), legacy)).toEqual([]);
  });
});

type PayerSpec = 'moyu' | 'owen' | 'tie' | 'empty';

function weekOf(
  roundId: string,
  number: number,
  startNight: string,
  payer: PayerSpec,
): { round: Round; records: SleepRecord[] } {
  const round = makeRound({
    id: roundId,
    number,
    startNight,
    closedAt: payer === 'empty' ? null : '2027-06-30T00:00:00.000Z',
  });
  let records: SleepRecord[] = [];
  if (payer === 'owen') {
    records = [rec(roundId, 'moyu', startNight, '23:30'), rec(roundId, 'owen', startNight, '01:01')];
  } else if (payer === 'moyu') {
    records = [rec(roundId, 'moyu', startNight, '01:01'), rec(roundId, 'owen', startNight, '23:30')];
  } else if (payer === 'tie') {
    records = [rec(roundId, 'moyu', startNight, '01:02'), rec(roundId, 'owen', startNight, '01:05')];
  }
  return { round, records };
}

function ledgerOf(...weeks: { round: Round; records: SleepRecord[] }[]): LedgerData {
  return makeLedger({
    rounds: weeks.map((week) => week.round),
    records: weeks.flatMap((week) => week.records),
    activeRoundId: weeks[weeks.length - 1].round.id,
  });
}

describe('selectPayerStreak', () => {
  const w1 = weekOf('w1', 1, '2026-12-20', 'owen');
  const w2 = weekOf('w2', 2, '2026-12-27', 'owen');
  const w3 = weekOf('w3', 3, '2027-01-03', 'owen');
  const consecutive = ledgerOf(w1, w2, w3);

  it('单人连续请客计数包含本周', () => {
    expect(selectPayerStreak(consecutive, 'w1')).toEqual({ playerId: 'owen', weeks: 1 });
    expect(selectPayerStreak(consecutive, 'w2')).toEqual({ playerId: 'owen', weeks: 2 });
    expect(selectPayerStreak(consecutive, 'w3')).toEqual({ playerId: 'owen', weeks: 3 });
  });

  it('中间插入空账周被跳过，不影响连续计数', () => {
    const withEmpty = ledgerOf(
      weekOf('w1', 1, '2026-12-20', 'owen'),
      weekOf('w2', 2, '2026-12-27', 'empty'),
      weekOf('w3', 3, '2027-01-03', 'owen'),
      weekOf('w4', 4, '2027-01-10', 'empty'),
    );
    expect(selectPayerStreak(withEmpty, 'w2')).toEqual({ playerId: 'owen', weeks: 1 });
    expect(selectPayerStreak(withEmpty, 'w3')).toEqual({ playerId: 'owen', weeks: 2 });
    // 目标周本身为空账时也跳过，回看最近有记录的人
    expect(selectPayerStreak(withEmpty, 'w4')).toEqual({ playerId: 'owen', weeks: 2 });
  });

  it('换人后只算最近连续段', () => {
    const switched = ledgerOf(
      weekOf('w1', 1, '2026-12-20', 'owen'),
      weekOf('w2', 2, '2026-12-27', 'owen'),
      weekOf('w3', 3, '2027-01-03', 'moyu'),
      weekOf('w4', 4, '2027-01-10', 'moyu'),
      weekOf('w5', 5, '2027-01-17', 'owen'),
    );
    expect(selectPayerStreak(switched, 'w2')).toEqual({ playerId: 'owen', weeks: 2 });
    expect(selectPayerStreak(switched, 'w3')).toEqual({ playerId: 'moyu', weeks: 1 });
    expect(selectPayerStreak(switched, 'w4')).toEqual({ playerId: 'moyu', weeks: 2 });
    expect(selectPayerStreak(switched, 'w5')).toEqual({ playerId: 'owen', weeks: 1 });
  });

  it('平局（过点相同）归摸鱼计', () => {
    const ties = ledgerOf(
      weekOf('w1', 1, '2026-12-20', 'tie'),
      weekOf('w2', 2, '2026-12-27', 'tie'),
    );
    expect(selectPayerStreak(ties, 'w2')).toEqual({ playerId: 'moyu', weeks: 2 });

    // 0:0 平局（双方都有准点记录）同样归摸鱼
    const noLate = ledgerOf({
      round: makeRound({ id: 'z1', number: 1, startNight: '2026-12-20' }),
      records: [
        rec('z1', 'moyu', '2026-12-20', '23:30'),
        rec('z1', 'owen', '2026-12-20', '23:40'),
      ],
    });
    expect(selectPayerStreak(noLate, 'z1')).toEqual({ playerId: 'moyu', weeks: 1 });
  });

  it('无记录或查无此局时返回 null', () => {
    const empty = ledgerOf(
      weekOf('w1', 1, '2026-12-20', 'empty'),
      weekOf('w2', 2, '2026-12-27', 'empty'),
    );
    expect(selectPayerStreak(empty, 'w2')).toBeNull();
    expect(selectPayerStreak(consecutive, 'ghost')).toBeNull();
  });

  it('按 roundNumber 而非数据里的数组顺序回推', () => {
    const shuffled = makeLedger({
      rounds: [w3.round, w1.round, w2.round],
      records: [...w3.records, ...w1.records, ...w2.records],
      activeRoundId: 'w3',
    });
    expect(selectPayerStreak(shuffled, 'w3')).toEqual({ playerId: 'owen', weeks: 3 });
    expect(selectPayerStreak(shuffled, 'w2')).toEqual({ playerId: 'owen', weeks: 2 });
  });
});

function richLedger(): LedgerData {
  const w1 = weekRound({
    id: 'r1',
    number: 1,
    startNight: '2026-12-20',
    closedAt: '2026-12-25T12:00:00.000Z',
  });
  const w2 = weekRound({
    id: 'r2',
    number: 2,
    startNight: '2026-12-27',
    closedAt: '2027-01-01T12:00:00.000Z',
    play: {
      predictions: { moyu: 'moyu', owen: 'moyu' },
      stickers: { moyu: 'early-sleep' },
      goals: { moyu: 'zero-late', owen: null },
      menu: { dish: 'hotpot', pickedBy: 'moyu', pickedAt: '2026-12-28T10:00:00.000Z' },
      meal: { redeemedAt: '2026-12-29T10:00:00.000Z', redeemedBy: 'owen' },
    },
  });
  const w3 = weekRound({
    id: 'r3',
    number: 3,
    startNight: '2027-01-03',
    closedAt: '2027-01-08T12:00:00.000Z',
  });
  const w4 = weekRound({ id: 'r4', number: 4, startNight: '2027-01-10' });
  const records = [
    // r1：5 夜 × 2 人全勤；moyu 0 过点、owen 1 过点；恰好两条 01:00
    rec('r1', 'moyu', '2026-12-20', '23:30'),
    rec('r1', 'owen', '2026-12-20', '00:30'),
    rec('r1', 'moyu', '2026-12-21', '01:00'),
    rec('r1', 'owen', '2026-12-21', '01:00'),
    rec('r1', 'moyu', '2026-12-22', '00:00'),
    rec('r1', 'owen', '2026-12-22', '01:01'),
    rec('r1', 'moyu', '2026-12-23', '00:31'),
    rec('r1', 'owen', '2026-12-23', '00:59'),
    rec('r1', 'moyu', '2026-12-24', '23:50'),
    rec('r1', 'owen', '2026-12-24', '00:58'),
    // r2：双方各过点 1 次 → 平局归摸鱼；饭票已兑现
    rec('r2', 'moyu', '2026-12-27', '01:10'),
    rec('r2', 'owen', '2026-12-27', '01:20'),
    // r3：moyu 准点、owen 过点 → owen 买单
    rec('r3', 'moyu', '2027-01-03', '23:00'),
    rec('r3', 'owen', '2027-01-03', '01:05'),
  ];
  return makeLedger({
    rounds: [w4, w2, w3, w1], // 乱序，验证按 number 排序
    activeRoundId: 'r4',
    records,
  });
}

describe('selectYearbook', () => {
  it('空账：所有统计为 0、badges 全 locked、tickets 为空', () => {
    const yearbook = selectYearbook(makeLedger({ rounds: [], records: [], activeRoundId: 'r1' }));
    expect(yearbook).toMatchObject({
      totalRecords: 0,
      totalNights: 0,
      totalRounds: 0,
      closedRounds: 0,
      totalLate: 0,
      decidedRounds: 0,
      payerCounts: { moyu: 0, owen: 0 },
      earliest: null,
      latest: null,
      exactCutoffCount: 0,
      perfectWeeks: 0,
      bestCompleteNights: 0,
      tieCount: 0,
      tickets: [],
      pendingMealCount: 0,
      redeemedMealCount: 0,
    });
    expect(yearbook.badges).toHaveLength(8);
    expect(yearbook.badges.map((badge) => badge.id)).toEqual([
      'first-slip',
      'before-midnight',
      'gatekeeper',
      'full-week',
      'tie-master',
      'ten-records',
      'three-weeks',
      'hundred-records',
    ]);
    expect(yearbook.badges.every((badge) => badge.unlocked === false)).toBe(true);
  });

  it('多周历史：累计统计、最早最晚、平局/全勤/压线计数正确', () => {
    const yearbook = selectYearbook(richLedger());
    expect(yearbook).toMatchObject({
      totalRecords: 14,
      totalNights: 7,
      totalRounds: 4,
      closedRounds: 3,
      totalLate: 4,
      decidedRounds: 3,
      payerCounts: { moyu: 1, owen: 2 },
      exactCutoffCount: 2,
      perfectWeeks: 1,
      bestCompleteNights: 5,
      tieCount: 1,
      pendingMealCount: 2,
      redeemedMealCount: 1,
    });
    expect(yearbook.earliest).toEqual({
      playerId: 'moyu',
      nightDate: '2027-01-03',
      clock: '23:00',
      minutesIntoNight: 300,
    });
    expect(yearbook.latest).toEqual({
      playerId: 'owen',
      nightDate: '2026-12-27',
      clock: '01:20',
      minutesIntoNight: 440,
    });
  });

  it('多周历史：徽章解锁与进度文案正确（百夜除外）', () => {
    const yearbook = selectYearbook(richLedger());
    const byId = Object.fromEntries(yearbook.badges.map((badge) => [badge.id, badge]));
    expect(yearbook.badges.slice(0, 7).every((badge) => badge.unlocked)).toBe(true);
    expect(byId['first-slip']).toMatchObject({ unlocked: true, progressLabel: '1 / 1 张' });
    expect(byId['before-midnight']).toMatchObject({
      unlocked: true,
      progressLabel: '最早 23:00 · 01.03',
    });
    expect(byId['gatekeeper']).toMatchObject({ unlocked: true, progressLabel: '刚好压线 2 次' });
    expect(byId['full-week']).toMatchObject({ unlocked: true, progressLabel: '全勤 1 周' });
    expect(byId['tie-master']).toMatchObject({ unlocked: true, progressLabel: '平局触发 1 次' });
    expect(byId['ten-records']).toMatchObject({ unlocked: true, progressLabel: '10 / 10 张' });
    expect(byId['three-weeks']).toMatchObject({ unlocked: true, progressLabel: '3 / 3 周' });
    expect(byId['hundred-records']).toMatchObject({ unlocked: false, progressLabel: '14 / 100 张' });
  });

  it('tickets：有记录周才出票，映射 meal 兑现信息并按 roundNumber 倒序', () => {
    const yearbook = selectYearbook(richLedger());
    expect(yearbook.tickets).toEqual([
      {
        roundId: 'r3',
        roundNumber: 3,
        startNight: '2027-01-03',
        payerId: 'owen',
        totalLate: 1,
        redeemedAt: null,
        redeemedBy: null,
        restaurant: null,
        dinedAt: null,
      },
      {
        roundId: 'r2',
        roundNumber: 2,
        startNight: '2026-12-27',
        payerId: 'moyu',
        totalLate: 2,
        redeemedAt: '2026-12-29T10:00:00.000Z',
        redeemedBy: 'owen',
        restaurant: null,
        dinedAt: null,
      },
      {
        roundId: 'r1',
        roundNumber: 1,
        startNight: '2026-12-20',
        payerId: 'owen',
        totalLate: 1,
        redeemedAt: null,
        redeemedBy: null,
        restaurant: null,
        dinedAt: null,
      },
    ]);
    // r4 无记录，不出票
    expect(yearbook.tickets.map((ticket) => ticket.roundId)).not.toContain('r4');
  });

  it('没有 play 的旧周不崩，饭票保持 pending；meal 为 null 也按未兑现计', () => {
    const legacyRound = makeRound({ id: 'legacy', number: 1, startNight: START });
    const nullMealRound = weekRound({
      id: 'r2',
      number: 2,
      startNight: '2026-12-27',
      play: { meal: null, menu: null },
    });
    const data = makeLedger({
      rounds: [legacyRound, nullMealRound],
      activeRoundId: 'r2',
      records: [
        rec('legacy', 'moyu', '2026-12-20', '23:30'),
        rec('legacy', 'owen', '2026-12-20', '23:40'),
        rec('r2', 'moyu', '2026-12-27', '01:10'),
        rec('r2', 'owen', '2026-12-27', '01:20'),
      ],
    });
    const yearbook = selectYearbook(data);
    expect(yearbook.tickets).toHaveLength(2);
    expect(yearbook.tickets.every((ticket) => ticket.redeemedAt === null)).toBe(true);
    expect(yearbook.tickets.every((ticket) => ticket.redeemedBy === null)).toBe(true);
    expect(yearbook.pendingMealCount).toBe(2);
    expect(yearbook.redeemedMealCount).toBe(0);
    expect(yearbook.tickets.map((ticket) => ticket.roundNumber)).toEqual([2, 1]);
  });

  it('tickets：新请客记录映射 restaurant/dinedAt；旧票缺省为 null，排序仍按 roundNumber 倒序', () => {
    const withDine = weekRound({
      id: 'r1',
      number: 1,
      startNight: '2026-12-20',
      closedAt: '2026-12-25T12:00:00.000Z',
      play: {
        meal: {
          redeemedAt: '2026-12-26T10:00:00.000Z',
          redeemedBy: 'moyu',
          restaurant: '海底捞（万象城店）',
          dinedAt: '2026-12-26T19:30',
        },
      },
    });
    const legacyMeal = weekRound({
      id: 'r2',
      number: 2,
      startNight: '2026-12-27',
      closedAt: '2027-01-01T12:00:00.000Z',
      play: { meal: { redeemedAt: '2027-01-02T10:00:00.000Z', redeemedBy: 'owen' } },
    });
    const noPlay = weekRound({ id: 'r3', number: 3, startNight: '2027-01-03' });
    const data = makeLedger({
      rounds: [noPlay, withDine, legacyMeal],
      activeRoundId: 'r3',
      records: [
        rec('r1', 'moyu', '2026-12-20', '23:30'),
        rec('r2', 'moyu', '2026-12-27', '01:10'),
        rec('r2', 'owen', '2026-12-27', '01:20'),
        rec('r3', 'moyu', '2027-01-03', '23:00'),
      ],
    });
    const yearbook = selectYearbook(data);
    expect(yearbook.tickets.map((ticket) => ticket.roundId)).toEqual(['r3', 'r2', 'r1']);
    expect(yearbook.tickets[2]).toMatchObject({
      roundId: 'r1',
      restaurant: '海底捞（万象城店）',
      dinedAt: '2026-12-26T19:30',
      redeemedAt: '2026-12-26T10:00:00.000Z',
      redeemedBy: 'moyu',
    });
    expect(yearbook.tickets[1]).toMatchObject({
      roundId: 'r2',
      restaurant: null,
      dinedAt: null,
      redeemedAt: '2027-01-02T10:00:00.000Z',
      redeemedBy: 'owen',
    });
    expect(yearbook.tickets[0]).toMatchObject({
      roundId: 'r3',
      restaurant: null,
      dinedAt: null,
      redeemedAt: null,
      redeemedBy: null,
    });
    expect(yearbook.redeemedMealCount).toBe(2);
    expect(yearbook.pendingMealCount).toBe(1);
  });

  describe('徽章逐枚边界', () => {
    const round = makeRound({ id: 'r1', number: 1, startNight: null });

    function yearbookOf(records: SleepRecord[], rounds: Round[] = [round]) {
      return selectYearbook(
        makeLedger({
          rounds,
          records,
          activeRoundId: rounds[rounds.length - 1].id,
        }),
      );
    }

    function badgeOf(yearbook: ReturnType<typeof selectYearbook>, id: string) {
      const badge = yearbook.badges.find((item) => item.id === id);
      if (!badge) throw new Error(`找不到徽章 ${id}`);
      return badge;
    }

    it('first-slip：0 张 locked，1 张 unlocked', () => {
      const none = yearbookOf([]);
      expect(badgeOf(none, 'first-slip')).toMatchObject({ unlocked: false, progressLabel: '0 / 1 张' });
      const one = yearbookOf([rec('r1', 'moyu', '2026-12-20', '23:30')]);
      expect(badgeOf(one, 'first-slip')).toMatchObject({ unlocked: true, progressLabel: '1 / 1 张' });
    });

    it('before-midnight：00:00（含）算，00:01 不算', () => {
      const midnight = yearbookOf([rec('r1', 'moyu', '2026-12-20', '00:00')]);
      expect(midnight.earliest?.minutesIntoNight).toBe(360);
      expect(badgeOf(midnight, 'before-midnight').unlocked).toBe(true);

      const justAfter = yearbookOf([rec('r1', 'moyu', '2026-12-20', '00:01')]);
      expect(justAfter.earliest?.minutesIntoNight).toBe(361);
      const badge = badgeOf(justAfter, 'before-midnight');
      expect(badge.unlocked).toBe(false);
      expect(badge.progressLabel).toBe('目前最早 00:01');

      const before = yearbookOf([rec('r1', 'moyu', '2026-12-20', '23:59')]);
      expect(badgeOf(before, 'before-midnight').unlocked).toBe(true);
    });

    it('gatekeeper：只有刚好 01:00 才解锁', () => {
      const exact = yearbookOf([rec('r1', 'moyu', '2026-12-20', '01:00')]);
      expect(exact.exactCutoffCount).toBe(1);
      expect(badgeOf(exact, 'gatekeeper')).toMatchObject({
        unlocked: true,
        progressLabel: '刚好压线 1 次',
      });

      const around = yearbookOf([
        rec('r1', 'moyu', '2026-12-20', '00:59'),
        rec('r1', 'owen', '2026-12-21', '01:01'),
      ]);
      expect(around.exactCutoffCount).toBe(0);
      expect(badgeOf(around, 'gatekeeper')).toMatchObject({
        unlocked: false,
        progressLabel: '还没人卡过 01:00',
      });
    });

    it('full-week：缺一张即 locked，10 张齐全才 unlocked', () => {
      const full = NIGHTS.flatMap((night) => [
        rec('r1', 'moyu', night, '23:30'),
        rec('r1', 'owen', night, '23:40'),
      ]);
      const nine = yearbookOf(full.slice(0, 9), [weekRound()]);
      expect(nine.perfectWeeks).toBe(0);
      expect(nine.bestCompleteNights).toBe(4);
      expect(badgeOf(nine, 'full-week')).toMatchObject({
        unlocked: false,
        progressLabel: '目前最齐 4 / 5 夜',
      });

      const complete = yearbookOf(full, [weekRound()]);
      expect(complete.perfectWeeks).toBe(1);
      expect(complete.bestCompleteNights).toBe(5);
      expect(badgeOf(complete, 'full-week')).toMatchObject({
        unlocked: true,
        progressLabel: '全勤 1 周',
      });
    });

    it('tie-master：平局周触发解锁，非平局不解锁', () => {
      const tied = yearbookOf(
        [
          rec('r1', 'moyu', '2026-12-20', '01:01'),
          rec('r1', 'owen', '2026-12-20', '01:02'),
        ],
        [weekRound()],
      );
      expect(tied.tieCount).toBe(1);
      expect(badgeOf(tied, 'tie-master')).toMatchObject({
        unlocked: true,
        progressLabel: '平局触发 1 次',
      });

      const notTied = yearbookOf(
        [
          rec('r1', 'moyu', '2026-12-20', '23:30'),
          rec('r1', 'owen', '2026-12-20', '01:01'),
          rec('r1', 'owen', '2026-12-21', '01:02'),
        ],
        [weekRound()],
      );
      expect(notTied.tieCount).toBe(0);
      expect(badgeOf(notTied, 'tie-master')).toMatchObject({
        unlocked: false,
        progressLabel: '还没触发过平局',
      });
    });

    it('ten-records：9 张 locked，10 张 unlocked', () => {
      const records: SleepRecord[] = [];
      for (let index = 0; index < 10; index += 1) {
        const nightDate = addDays('2026-12-20', Math.floor(index / 2));
        records.push(
          rec('r1', index % 2 === 0 ? 'moyu' : 'owen', nightDate, '23:30', `n-${index}`),
        );
      }
      const nine = yearbookOf(records.slice(0, 9));
      expect(nine.totalRecords).toBe(9);
      expect(badgeOf(nine, 'ten-records')).toMatchObject({
        unlocked: false,
        progressLabel: '9 / 10 张',
      });

      const ten = yearbookOf(records);
      expect(ten.totalRecords).toBe(10);
      expect(badgeOf(ten, 'ten-records')).toMatchObject({
        unlocked: true,
        progressLabel: '10 / 10 张',
      });
    });

    it('three-weeks：closedRounds 达到 3 才解锁', () => {
      const roundWith = (id: string, number: number, closed: boolean) =>
        makeRound({
          id,
          number,
          closedAt: closed ? '2026-12-25T12:00:00.000Z' : null,
        });
      const twoClosed = [
        roundWith('r1', 1, true),
        roundWith('r2', 2, true),
        roundWith('r3', 3, false),
      ];
      const before = yearbookOf([], twoClosed);
      expect(before.closedRounds).toBe(2);
      expect(badgeOf(before, 'three-weeks')).toMatchObject({
        unlocked: false,
        progressLabel: '2 / 3 周',
      });

      const threeClosed = [
        roundWith('r1', 1, true),
        roundWith('r2', 2, true),
        roundWith('r3', 3, true),
        roundWith('r4', 4, false),
      ];
      const after = yearbookOf([], threeClosed);
      expect(after.closedRounds).toBe(3);
      expect(badgeOf(after, 'three-weeks')).toMatchObject({
        unlocked: true,
        progressLabel: '3 / 3 周',
      });
    });

    it('hundred-records：99 张 locked，100 张 unlocked', () => {
      function manyWeeks(recordCount: number): LedgerData {
        const rounds: Round[] = [];
        const records: SleepRecord[] = [];
        for (let week = 0; week < 10; week += 1) {
          const roundId = `h${week + 1}`;
          const startNight = addDays('2026-01-04', week * 7);
          rounds.push(
            makeRound({
              id: roundId,
              number: week + 1,
              startNight,
              closedAt: week < 9 ? '2026-12-31T00:00:00.000Z' : null,
            }),
          );
          for (let day = 0; day < 5; day += 1) {
            const nightDate = addDays(startNight, day);
            records.push(rec(roundId, 'moyu', nightDate, '23:30'));
            records.push(rec(roundId, 'owen', nightDate, '23:30'));
          }
        }
        return makeLedger({
          rounds,
          records: records.slice(0, recordCount),
          activeRoundId: 'h10',
        });
      }

      const ninetyNine = selectYearbook(manyWeeks(99));
      expect(ninetyNine.totalRecords).toBe(99);
      expect(badgeOf(ninetyNine, 'hundred-records')).toMatchObject({
        unlocked: false,
        progressLabel: '99 / 100 张',
      });

      const hundred = selectYearbook(manyWeeks(100));
      expect(hundred.totalRecords).toBe(100);
      expect(hundred.totalNights).toBe(50);
      expect(badgeOf(hundred, 'hundred-records')).toMatchObject({
        unlocked: true,
        progressLabel: '100 / 100 张',
      });
    });
  });
});

describe('formatWeekRange 与 EARLY_SLEEP_OFFSET_MINUTES', () => {
  it('EARLY_SLEEP_OFFSET_MINUTES 为 390（18:00 起 390 分钟 = 次日 00:30）', () => {
    expect(EARLY_SLEEP_OFFSET_MINUTES).toBe(390);
    expect(EARLY_SLEEP_OFFSET_MINUTES - (24 - 18) * 60).toBe(30);
  });

  it('formatWeekRange 输出周日到周四的短日期范围，空值返回空串', () => {
    expect(formatWeekRange('2026-12-20')).toBe('12.20–12.24');
    expect(formatWeekRange('2026-12-27')).toBe('12.27–12.31');
    expect(formatWeekRange('2026-12-29')).toBe('12.29–01.02');
    expect(formatWeekRange('2027-01-03')).toBe('01.03–01.07');
    expect(formatWeekRange(null)).toBe('');
  });
});

describe('契约状态文案：预览不提前结案，封账后才定稿', () => {
  it('进行中、已达线、封账达成依次变化，进度与状态文案共用同一口径', () => {
    const round = weekRound();
    const first = roundData(round, [rec('r1', 'moyu', NIGHTS[0], '23:30')]);
    const ongoing = selectGoalProgress(first, round, 'moyu', 'three-on-time', false);
    expect(ongoing).toMatchObject({ status: 'on-track', met: false, ended: false });
    expect(goalOutcomeLabel(ongoing)).toBe('进行中');
    expect(formatGoalStatus(ongoing)).toBe('进行中 · 1 / 3 夜准点');
    expect(formatGoalStatus(selectGoalProgress(first, round, 'moyu', 'three-on-time', true)))
      .toBe('没达成 · 1 / 3 夜准点');

    const three = roundData(round, NIGHTS.slice(0, 3).map((night, index) => rec('r1', 'moyu', night, '23:30', `ok-${index}`)));
    const reached = selectGoalProgress(three, round, 'moyu', 'three-on-time', false);
    expect(reached).toMatchObject({ status: 'done', met: true, ended: false });
    expect(goalOutcomeLabel(reached)).toBe('已达线 · 保持到封账');
    expect(formatGoalStatus(reached)).toBe('已达线 · 保持到封账 · 3 / 3 夜准点');
    expect(formatGoalStatus(selectGoalProgress(three, round, 'moyu', 'three-on-time', true)))
      .toBe('说到做到 · 3 / 3 夜准点');
  });

  it('零过点未落笔/提前破功/封账未达成不混淆；未封账的 pending 不重复进度词', () => {
    const round = weekRound();
    const empty = roundData(round, []);
    const pending = selectGoalProgress(empty, round, 'owen', 'zero-late', false);
    expect(pending).toMatchObject({ status: 'pending', met: false, ended: false });
    expect(goalOutcomeLabel(pending)).toBe('还没落笔');
    expect(formatGoalStatus(pending)).toBe('还没落笔');
    expect(formatGoalStatus(selectGoalProgress(empty, round, 'owen', 'zero-late', true)))
      .toBe('没达成 · 这周没交凭证，不算达成');

    const late = roundData(round, [rec('r1', 'moyu', NIGHTS[0], '01:01')]);
    const broken = selectGoalProgress(late, round, 'moyu', 'zero-late', false);
    expect(broken).toMatchObject({ status: 'broken', met: false, ended: false });
    expect(formatGoalStatus(broken)).toBe('已破功 · 已经过点 1 次，下周再来');
    expect(formatGoalStatus(selectGoalProgress(late, round, 'moyu', 'zero-late', true)))
      .toBe('已破功 · 已经过点 1 次，下周再来');
  });
});

describe('年鉴历史统计与逐周比拼夜口径一致', () => {
  it('周五、周六及没有对应周次的凭证不进入累计、纪录、徽章或饭票', () => {
    const round = weekRound();
    const valid = rec('r1', 'moyu', NIGHTS[0], '23:30', 'valid-sun');
    const friday = makeRecord({
      id: 'friday-late',
      roundId: 'r1',
      playerId: 'owen',
      nightDate: '2026-12-25',
      sleptAt: '2026-12-26T01:40',
    });
    const orphan = makeRecord({
      id: 'orphan-late',
      roundId: 'ghost-round',
      playerId: 'moyu',
      nightDate: '2026-12-21',
      sleptAt: '2026-12-22T01:45',
    });
    const data = makeLedger({
      rounds: [round],
      activeRoundId: 'r1',
      records: [orphan, valid, friday],
    });
    const baseline = selectYearbook({ ...data, records: [valid] });
    const yearbook = selectYearbook(data);
    expect(yearbook).toEqual(baseline);
    expect(yearbook).toMatchObject({
      totalRecords: 1,
      totalNights: 1,
      totalLate: 0,
      decidedRounds: 1,
      payerCounts: { moyu: 1, owen: 0 },
      pendingMealCount: 1,
      earliest: { playerId: 'moyu', clock: '23:30' },
      latest: { playerId: 'moyu', clock: '23:30' },
    });
    expect(yearbook.badges.find((badge) => badge.id === 'ten-records')?.progressLabel).toBe('1 / 10 张');
  });
});
