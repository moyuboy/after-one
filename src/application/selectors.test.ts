import { describe, expect, it } from 'vitest';
import { currentNightDate, resolveSleptAt } from '../domain/night';
import type { LedgerData, PlayerId, SleepRecord } from '../domain/model';
import {
  competingNightsOfWeek,
  getWeekInfo,
  isNightInCompetingWeek,
  maxNightForWeek,
  minNightForWeek,
  weekStartNightAt,
} from '../domain/week';
import { makeLedger, makeRecord, makeRound } from '../test/fixtures';
import {
  recordsForRound,
  selectGoalProgress,
  selectWeeklyAwards,
  selectYearbook,
} from './funSelectors';
import { selectBackfillNight, selectDefaultNight } from './defaultNight';
import {
  selectMissedNights,
  selectRoundOptions,
  selectViewModel,
} from './selectors';

/** 北京时间墙上时间 → 真实瞬间（不依赖本机时区）。 */
function beijingInstant(wall: string): Date {
  const [date, time] = wall.split('T');
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm, ss] = time.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hh - 8, mm, ss || 0));
}

function rec(
  roundId: string,
  playerId: PlayerId,
  nightDate: string,
  clock: string,
  id?: string,
): SleepRecord {
  return makeRecord({
    ...(id === undefined ? {} : { id }),
    roundId,
    playerId,
    nightDate,
    sleptAt: resolveSleptAt(nightDate, clock),
  });
}

describe('selectViewModel 旧局 startNight=null：提交窗口与自然周服务端口径一致', () => {
  function legacyLedger(records: readonly SleepRecord[] = []): LedgerData {
    return makeLedger({
      rounds: [makeRound({ id: 'legacy', number: 1, startNight: null })],
      activeRoundId: 'legacy',
      records,
    });
  }

  const cases: readonly {
    wall: string;
    anchor: string;
    status: 'open' | 'weekend_closed';
    min: string;
    max: string;
    defaultNight: string;
  }[] = [
    {
      wall: '2026-12-21T19:30',
      anchor: '2026-12-20',
      status: 'open',
      min: '2026-12-20',
      max: '2026-12-21',
      defaultNight: '2026-12-20',
    },
    {
      wall: '2026-12-25T18:00',
      anchor: '2026-12-20',
      status: 'open',
      min: '2026-12-20',
      max: '2026-12-24',
      defaultNight: '2026-12-24',
    },
    {
      wall: '2026-12-25T18:00:01',
      anchor: '2026-12-20',
      status: 'weekend_closed',
      min: '2026-12-20',
      max: '2026-12-24',
      defaultNight: '2026-12-24',
    },
    {
      wall: '2026-12-26T12:00',
      anchor: '2026-12-20',
      status: 'weekend_closed',
      min: '2026-12-20',
      max: '2026-12-24',
      defaultNight: '2026-12-24',
    },
    {
      wall: '2026-12-27T17:59',
      anchor: '2026-12-20',
      status: 'weekend_closed',
      min: '2026-12-20',
      max: '2026-12-24',
      defaultNight: '2026-12-24',
    },
    {
      wall: '2026-12-27T18:00',
      anchor: '2026-12-27',
      status: 'open',
      min: '2026-12-27',
      max: '2026-12-27',
      defaultNight: '2026-12-27',
    },
    {
      wall: '2026-12-28T19:30',
      anchor: '2026-12-27',
      status: 'open',
      min: '2026-12-27',
      max: '2026-12-28',
      defaultNight: '2026-12-27',
    },
  ];

  it.each(cases)('$wall：锚点/状态/min/max/weekNights 与周起点一致', (item) => {
    const now = beijingInstant(item.wall);
    const data = legacyLedger();
    const vm = selectViewModel(data, now);
    const serverAnchor = weekStartNightAt(now);
    const serverWeek = getWeekInfo(serverAnchor, now);

    expect(serverAnchor).toBe(item.anchor);
    expect(vm.week.startNight).toBe(serverAnchor);
    expect(vm.week.status).toBe(serverWeek.status);
    expect(vm.week.status).toBe(item.status);
    expect(vm.canSubmit).toBe(serverWeek.isOpen);
    expect(vm.canSubmit).toBe(item.status === 'open');
    expect(vm.submitMinNight).toBe(item.min);
    expect(vm.submitMaxNight).toBe(item.max);
    expect(vm.submitMinNight).toBe(minNightForWeek(item.anchor));
    expect(vm.submitMaxNight).toBe(maxNightForWeek(item.anchor, currentNightDate(now)));
    expect(vm.weekNights).toEqual(competingNightsOfWeek(item.anchor));
    expect(vm.weekNights.every((night) => isNightInCompetingWeek(night, item.anchor))).toBe(true);

    const chosen = selectDefaultNight(data, 'moyu', now);
    expect(chosen.minNight).toBe(vm.submitMinNight);
    expect(chosen.maxNight).toBe(vm.submitMaxNight);
    expect(chosen.nightDate).toBe(item.defaultNight);
    expect(chosen.nightDate >= vm.submitMinNight).toBe(true);
    expect(chosen.nightDate <= vm.submitMaxNight).toBe(true);
    expect(isNightInCompetingWeek(chosen.nightDate, item.anchor)).toBe(true);
  });

  it('旧局历史计分兼容不变：周五旧记录仍进入当前局 tally，但提交窗口不被周五/周六撑开', () => {
    const data = legacyLedger([
      rec('legacy', 'moyu', '2026-12-20', '23:30'),
      rec('legacy', 'moyu', '2026-12-25', '01:01'),
    ]);
    const now = beijingInstant('2026-12-26T12:00');
    const vm = selectViewModel(data, now);
    expect(vm.week.status).toBe('weekend_closed');
    expect(vm.canSubmit).toBe(false);
    expect(vm.tally.totalRecords).toBe(2);
    expect(vm.tally.totalLate).toBe(1);
    expect(vm.tally.nights.map((night) => night.nightDate)).toEqual(['2026-12-25', '2026-12-20']);
    expect(vm.submitMinNight).toBe('2026-12-20');
    expect(vm.submitMaxNight).toBe('2026-12-24');
  });
});

describe('selectRoundOptions：现代周只计合法比拼夜，旧局保留兼容口径', () => {
  it('排除现代周的周五/周六与孤立 round 记录，并与 tally/年鉴一致', () => {
    const legacyRound = makeRound({
      id: 'legacy',
      number: 1,
      startNight: null,
      closedAt: '2026-12-20T00:00:00.000Z',
    });
    const modernRound = makeRound({
      id: 'modern',
      number: 2,
      startNight: '2026-12-20',
    });
    const records: SleepRecord[] = [
      // 旧局 startNight=null：保留按 roundId 统计全部历史记录的兼容口径
      rec('legacy', 'moyu', '2026-12-25', '23:00', 'legacy-fri'),
      rec('legacy', 'owen', '2026-12-20', '23:30', 'legacy-sun'),
      // 孤立 round 记录：不计入任何选项
      rec('ghost', 'moyu', '2026-12-21', '23:30', 'ghost-rec'),
      // 现代周：只计周日~周四
      rec('modern', 'moyu', '2026-12-20', '23:30', 'modern-sun'),
      rec('modern', 'owen', '2026-12-24', '23:40', 'modern-thu'),
      rec('modern', 'moyu', '2026-12-25', '23:00', 'modern-fri'),
      rec('modern', 'owen', '2026-12-26', '23:00', 'modern-sat'),
      rec('modern', 'moyu', '2026-12-19', '23:00', 'modern-before-start'),
    ];
    const data = makeLedger({ rounds: [legacyRound, modernRound], activeRoundId: 'modern', records });
    const options = selectRoundOptions(data);

    expect(options).toEqual([
      { id: 'modern', number: 2, active: true, recordCount: 2, nightCount: 2 },
      { id: 'legacy', number: 1, active: false, recordCount: 2, nightCount: 2 },
    ]);

    const modernOption = options[0];
    const now = beijingInstant('2026-12-26T12:00');
    const vm = selectViewModel(data, now);
    expect(modernOption.recordCount).toBe(vm.tally.totalRecords);
    expect(modernOption.nightCount).toBe(vm.tally.recordedNights);
    expect(selectRoundOptions(data)[0].recordCount).toBe(recordsForRound(data, modernRound).length);
    expect(selectYearbook(data).totalRecords).toBe(
      recordsForRound(data, legacyRound).length + recordsForRound(data, modernRound).length,
    );
    expect(selectYearbook(data).totalRecords).toBe(4);
  });

  it('空局选项为 0，排序仍按 roundNumber 倒序', () => {
    const data = makeLedger({
      rounds: [
        makeRound({ id: 'a', number: 1, startNight: null, closedAt: '2026-12-20T00:00:00.000Z' }),
        makeRound({ id: 'b', number: 2, startNight: '2026-12-20' }),
      ],
      activeRoundId: 'b',
      records: [],
    });
    expect(selectRoundOptions(data)).toEqual([
      { id: 'b', number: 2, active: true, recordCount: 0, nightCount: 0 },
      { id: 'a', number: 1, active: false, recordCount: 0, nightCount: 0 },
    ]);
  });

  it('selectViewModel 的当前局统计与 recordsForRound 共用比拼夜口径（防御非周日 startNight）', () => {
    const modernRound = makeRound({ id: 'modern', number: 1, startNight: '2026-12-23' }); // 周三：绕过 schema 的防御性输入
    const records: SleepRecord[] = [
      rec('modern', 'moyu', '2026-12-24', '23:30', 'thu-valid'),
      rec('modern', 'moyu', '2026-12-25', '23:30', 'fri-excluded'),
      rec('modern', 'owen', '2026-12-26', '23:30', 'sat-excluded'),
    ];
    const data = makeLedger({ rounds: [modernRound], activeRoundId: 'modern', records });
    const now = beijingInstant('2026-12-26T12:00');
    const vm = selectViewModel(data, now);

    expect(recordsForRound(data, modernRound).map((record) => record.id)).toEqual(['thu-valid']);
    expect(vm.tally.totalRecords).toBe(recordsForRound(data, modernRound).length);
    expect(vm.tally.totalRecords).toBe(1);
    expect(vm.tally.nights.map((night) => night.nightDate)).toEqual(['2026-12-24']);
    expect(selectRoundOptions(data)[0].recordCount).toBe(vm.tally.totalRecords);
    expect(selectYearbook(data).totalRecords).toBe(vm.tally.totalRecords);
  });
});

describe('周末补交遗漏（canBackfill / selectMissedNights / 补交入口）', () => {
  const START = '2026-12-20'; // 周日；比拼夜 12-20(日) ~ 12-24(四)，12-25(五) 18:00 封账

  function modernLedger(records: readonly SleepRecord[] = []): LedgerData {
    return makeLedger({
      rounds: [makeRound({ id: 'r1', number: 1, startNight: START })],
      activeRoundId: 'r1',
      records,
    });
  }

  const phaseCases: readonly {
    label: string;
    wall: string;
    status: 'not_started' | 'open' | 'weekend_closed';
    canSubmit: boolean;
    canBackfill: boolean;
  }[] = [
    { label: '开账前 1 分钟', wall: '2026-12-20T17:59', status: 'not_started', canSubmit: false, canBackfill: false },
    { label: '周日 18:00 开账整点', wall: '2026-12-20T18:00', status: 'open', canSubmit: true, canBackfill: false },
    { label: '周中开放期', wall: '2026-12-23T12:00', status: 'open', canSubmit: true, canBackfill: false },
    { label: '周五 18:00 封账整点仍开放', wall: '2026-12-25T18:00', status: 'open', canSubmit: true, canBackfill: false },
    { label: '周五 18:00:01 进入周末封账', wall: '2026-12-25T18:00:01', status: 'weekend_closed', canSubmit: false, canBackfill: true },
    { label: '周六封账期', wall: '2026-12-26T12:00', status: 'weekend_closed', canSubmit: false, canBackfill: true },
    { label: '下周日 18:00 前仍属周末封账', wall: '2026-12-27T17:59', status: 'weekend_closed', canSubmit: false, canBackfill: true },
  ];

  it.each(phaseCases)(
    '$label：canSubmit 与 canBackfill 各阶段值正确',
    (item) => {
      const now = beijingInstant(item.wall);
      const data = modernLedger();
      const vm = selectViewModel(data, now);
      expect(vm.week.status).toBe(item.status);
      expect(vm.canSubmit).toBe(item.canSubmit);
      expect(vm.canBackfill).toBe(item.canBackfill);
      expect(vm.canBackfill).toBe(vm.week.status === 'weekend_closed');
      expect(vm.canSubmit).toBe(vm.week.isOpen);

      // 没有任何遗漏以外的前提：只有周末封账期才给出补交入口，且默认选最晚的遗漏夜（此刻全漏 → 周四）。
      if (item.status === 'weekend_closed') {
        expect(selectBackfillNight(data, 'moyu', now)).toBe('2026-12-24');
      } else {
        expect(selectBackfillNight(data, 'moyu', now)).toBeNull();
      }
    },
  );

  it('selectMissedNights：两人各自独立，返回本人本局缺失的比拼夜（升序）', () => {
    const data = modernLedger([
      rec('r1', 'moyu', '2026-12-20', '23:30'),
      rec('r1', 'moyu', '2026-12-22', '23:30'),
      rec('r1', 'owen', '2026-12-20', '23:40'),
      rec('r1', 'owen', '2026-12-24', '23:50'),
    ]);
    const round = data.rounds[0];
    expect(selectMissedNights(data, round, 'moyu')).toEqual(['2026-12-21', '2026-12-23', '2026-12-24']);
    expect(selectMissedNights(data, round, 'owen')).toEqual(['2026-12-21', '2026-12-22', '2026-12-23']);
  });

  it('selectMissedNights：不混旧周/他局/周五周六记录；无截图记录也算已交', () => {
    const data = modernLedger([
      rec('old-round', 'moyu', '2026-12-21', '23:30', 'old-mon'),
      rec('ghost', 'moyu', '2026-12-22', '23:30', 'ghost-tue'),
      rec('r1', 'moyu', '2026-12-21', '23:30', 'r1-mon'),
      makeRecord({
        id: 'r1-sun-no-photo',
        roundId: 'r1',
        playerId: 'moyu',
        nightDate: '2026-12-20',
        sleptAt: '2026-12-20T23:30',
        evidence: null,
      }),
      rec('r1', 'moyu', '2026-12-25', '23:30', 'r1-fri'),
      rec('r1', 'owen', '2026-12-22', '23:30', 'r1-owen-tue'),
    ]);
    const round = data.rounds[0];
    expect(selectMissedNights(data, round, 'moyu')).toEqual(['2026-12-22', '2026-12-23', '2026-12-24']);
    expect(selectMissedNights(data, round, 'owen')).toEqual([
      '2026-12-20',
      '2026-12-21',
      '2026-12-23',
      '2026-12-24',
    ]);
  });

  it('selectMissedNights：补交一条后对应夜移除，不影响对方；全部交齐返回空', () => {
    const nights = competingNightsOfWeek(START);
    const before = modernLedger([
      ...nights.slice(0, 4).map((night) => rec('r1', 'moyu', night, '23:30')),
    ]);
    const round = before.rounds[0];
    expect(selectMissedNights(before, round, 'moyu')).toEqual(['2026-12-24']);
    expect(selectMissedNights(before, round, 'owen')).toEqual([...nights]);
    expect(selectBackfillNight(before, 'moyu', beijingInstant('2026-12-26T12:00'))).toBe('2026-12-24');

    const after = modernLedger([
      ...nights.slice(0, 4).map((night) => rec('r1', 'moyu', night, '23:30')),
      makeRecord({
        id: 'backfill-moyu',
        roundId: 'r1',
        playerId: 'moyu',
        nightDate: '2026-12-24',
        sleptAt: '2026-12-24T23:40',
        evidence: null,
      }),
    ]);
    expect(selectMissedNights(after, after.rounds[0], 'moyu')).toEqual([]);
    expect(selectMissedNights(after, after.rounds[0], 'owen')).toEqual([...nights]);
    expect(selectBackfillNight(after, 'moyu', beijingInstant('2026-12-26T12:00'))).toBeNull();
    expect(selectBackfillNight(after, 'owen', beijingInstant('2026-12-26T12:00'))).toBe('2026-12-24');
  });

  it('selectMissedNights / selectBackfillNight：旧局 startNight=null 未传锚点时安全返回空，传自然周锚点则与服务端一致', () => {
    const legacy = makeRound({ id: 'legacy', number: 1, startNight: null });
    const data = makeLedger({
      rounds: [legacy],
      activeRoundId: 'legacy',
      records: [rec('legacy', 'moyu', '2026-12-21', '23:30')],
    });
    const anchor = '2026-12-20'; // 2026-12-26 所在的自然周周日
    expect(() => selectMissedNights(data, legacy, 'moyu')).not.toThrow();
    expect(selectMissedNights(data, legacy, 'moyu')).toEqual([]);
    const missed = selectMissedNights(data, legacy, 'moyu', anchor);
    expect(missed).toEqual(['2026-12-20', '2026-12-22', '2026-12-23', '2026-12-24']);
    // 与服务端 evidenceNightWritableError 的 legacy 锚点一致：旧局周末也可补本人缺失的本周比拼夜
    expect(selectBackfillNight(data, 'moyu', beijingInstant('2026-12-26T12:00'))).toBe('2026-12-24');
    expect(selectBackfillNight(data, 'moyu', beijingInstant('2026-12-21T19:30'))).toBeNull();
  });

  it('旧局 startNight=null：canBackfill 表示当前周处于周末封账窗口，canSubmit 仍保持开放期语义', () => {
    const legacy = makeRound({ id: 'legacy', number: 1, startNight: null });
    const data = makeLedger({ rounds: [legacy], activeRoundId: 'legacy', records: [] });

    const weekend = selectViewModel(data, beijingInstant('2026-12-26T12:00'));
    expect(weekend.week.status).toBe('weekend_closed');
    expect(weekend.canSubmit).toBe(false);
    expect(weekend.canBackfill).toBe(true);

    const open = selectViewModel(data, beijingInstant('2026-12-21T19:30'));
    expect(open.week.status).toBe('open');
    expect(open.canSubmit).toBe(true);
    expect(open.canBackfill).toBe(false);
  });

  it('现代周近夜列表：周五/周六存在历史记录时排在最前并标 inCompetition=false，不计入比拼夜', () => {
    const r = makeRound({ id: 'r1', number: 1, startNight: '2026-12-20' });
    const data = makeLedger({
      rounds: [r],
      activeRoundId: 'r1',
      records: [
        rec('r1', 'moyu', '2026-12-25', '01:30'), // 周五夜（非比拼夜）
        rec('r1', 'moyu', '2026-12-24', '00:30'), // 周四夜
      ],
    });
    // 2026-12-26 周六 12:00 北京（周末封账）
    const vm = selectViewModel(data, beijingInstant('2026-12-26T12:00'));
    const fri = vm.recentNights.find((n) => n.nightDate === '2026-12-25');
    expect(fri).toBeDefined();
    expect(fri?.inCompetition).toBe(false);
    const thu = vm.recentNights.find((n) => n.nightDate === '2026-12-24');
    expect(thu?.inCompetition).toBe(true);
    expect(vm.tally.late.moyu).toBe(0);
  });

  it('周末补交的新记录自动进入比分、年鉴、契约与周之最，无需特判', () => {
    const now = beijingInstant('2026-12-26T12:00');
    const baseRecords: SleepRecord[] = [
      // owen：周日夜过点 1 次，其余 4 夜准点
      rec('r1', 'owen', '2026-12-20', '01:05'),
      rec('r1', 'owen', '2026-12-21', '23:00'),
      rec('r1', 'owen', '2026-12-22', '23:00'),
      rec('r1', 'owen', '2026-12-23', '23:00'),
      rec('r1', 'owen', '2026-12-24', '23:00'),
      // moyu：周日~周三 4 夜准点，缺周四
      rec('r1', 'moyu', '2026-12-20', '23:00'),
      rec('r1', 'moyu', '2026-12-21', '23:00'),
      rec('r1', 'moyu', '2026-12-22', '23:00'),
      rec('r1', 'moyu', '2026-12-23', '23:00'),
    ];
    const before = modernLedger(baseRecords);
    const roundBefore = before.rounds[0];
    const vmBefore = selectViewModel(before, now);
    expect(vmBefore.canBackfill).toBe(true);
    expect(vmBefore.canSubmit).toBe(false);
    expect(selectMissedNights(before, roundBefore, 'moyu')).toEqual(['2026-12-24']);
    expect(vmBefore.tally.totalRecords).toBe(9);
    expect(vmBefore.tally.totalLate).toBe(1);
    expect(vmBefore.settlement).toMatchObject({ payer: 'owen', tie: false, gap: 1 });
    const yearbookBefore = selectYearbook(before);
    expect(yearbookBefore.totalRecords).toBe(9);
    expect(yearbookBefore.perfectWeeks).toBe(0);
    expect(yearbookBefore.payerCounts).toEqual({ moyu: 0, owen: 1 });
    expect(yearbookBefore.tickets[0]).toMatchObject({ roundId: 'r1', payerId: 'owen', totalLate: 1 });
    expect(selectGoalProgress(before, roundBefore, 'moyu', 'full-week', true)).toMatchObject({
      recorded: 4,
      status: 'missed',
      met: false,
    });
    expect(selectWeeklyAwards(before, roundBefore)).toMatchObject({
      totalRecords: 9,
      perfect: false,
    });

    // 周末补交周四夜（01:10 过点，无截图）：moyu 过点 1 次，与 owen 打平 → 按老规矩归摸鱼请客。
    const backfilled = makeRecord({
      id: 'backfill-moyu-thu',
      roundId: 'r1',
      playerId: 'moyu',
      nightDate: '2026-12-24',
      sleptAt: '2026-12-25T01:10',
      evidence: null,
    });
    const after = modernLedger([...baseRecords, backfilled]);
    const roundAfter = after.rounds[0];
    const vmAfter = selectViewModel(after, now);
    expect(selectMissedNights(after, roundAfter, 'moyu')).toEqual([]);
    expect(vmAfter.week.status).toBe('weekend_closed');
    expect(vmAfter.canSubmit).toBe(false);
    expect(vmAfter.canBackfill).toBe(true);
    expect(vmAfter.tally.totalRecords).toBe(10);
    expect(vmAfter.tally.totalLate).toBe(2);
    expect(vmAfter.tally.late).toEqual({ moyu: 1, owen: 1 });
    expect(vmAfter.settlement).toMatchObject({ payer: 'moyu', tie: true, gap: 0 });
    const yearbookAfter = selectYearbook(after);
    expect(yearbookAfter.totalRecords).toBe(10);
    expect(yearbookAfter.totalLate).toBe(2);
    expect(yearbookAfter.perfectWeeks).toBe(1);
    expect(yearbookAfter.bestCompleteNights).toBe(5);
    expect(yearbookAfter.payerCounts).toEqual({ moyu: 1, owen: 0 });
    expect(yearbookAfter.tickets[0]).toMatchObject({
      roundId: 'r1',
      payerId: 'moyu',
      totalLate: 2,
      redeemedAt: null,
      redeemedBy: null,
    });
    expect(selectGoalProgress(after, roundAfter, 'moyu', 'full-week', true)).toMatchObject({
      recorded: 5,
      status: 'done',
      met: true,
    });
    expect(selectWeeklyAwards(after, roundAfter)).toMatchObject({
      totalRecords: 10,
      perfect: true,
    });
  });
});
