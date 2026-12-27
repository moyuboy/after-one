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
import { recordsForRound, selectYearbook } from './funSelectors';
import { selectDefaultNight } from './defaultNight';
import { selectRoundOptions, selectViewModel } from './selectors';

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
