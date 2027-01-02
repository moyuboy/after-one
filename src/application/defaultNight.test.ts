import { describe, expect, it } from 'vitest';
import { selectBackfillNight, selectDefaultNight } from './defaultNight';
import { makeLedger, makeRecord, makeRound } from '../test/fixtures';
import type { LedgerData, PlayerId } from '../domain/model';
import { currentNightDate } from '../domain/night';
import {
  getWeekInfo,
  isNightInCompetingWeek,
  maxNightForWeek,
  minNightForWeek,
  weekStartNightAt,
} from '../domain/week';

/** 注意：时间戳用真实 UTC 瞬间表示北京时间墙上时间（UTC+8）。 */
function beijingInstant(isoWall: string): Date {
  const [date, time] = isoWall.split('T');
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hh - 8, mm));
}

// 2026-12-20 是周日；该周比拼夜为 12-20(日) ~ 12-24(四)，12-25(五) / 12-26(六) 不比拼。
const WEEK_START = '2026-12-20';
const WEEK_END = '2026-12-24';

function ledgerOfWeek(overrides: Partial<LedgerData> = {}): LedgerData {
  return makeLedger({
    rounds: [makeRound({ id: 'r1', number: 1, startNight: WEEK_START })],
    ...overrides,
  });
}

function expectWithinWeek(result: ReturnType<typeof selectDefaultNight>, startNight = WEEK_START) {
  expect(result.minNight).toBe(startNight);
  expect(result.nightDate >= result.minNight).toBe(true);
  expect(result.nightDate <= result.maxNight).toBe(true);
  expect(isNightInCompetingWeek(result.nightDate, startNight)).toBe(true);
}

describe('默认夜选择：贴合自然工作周（周日~周四比拼，周五 18:00 封账）', () => {
  it('周日夜开账后 19:30：昨夜（周六）不属于本周，默认今夜周日且不标 pendingLastNight', () => {
    const result = selectDefaultNight(ledgerOfWeek(), 'moyu', beijingInstant('2026-12-20T19:30'));
    expect(result.nightDate).toBe('2026-12-20');
    expect(result.minNight).toBe('2026-12-20');
    expect(result.maxNight).toBe('2026-12-20');
    expect(result.isCurrentNight).toBe(true);
    expect(result.isPendingLastNight).toBe(false);
    expectWithinWeek(result);
  });

  it('周一上午 10:30 醒来：currentNight 仍是周日夜 12-20，默认昨夜（周日）且不是 pendingLastNight', () => {
    const result = selectDefaultNight(ledgerOfWeek(), 'moyu', beijingInstant('2026-12-21T10:30'));
    expect(result.nightDate).toBe('2026-12-20');
    expect(result.maxNight).toBe('2026-12-20');
    expect(result.isCurrentNight).toBe(true);
    expect(result.isPendingLastNight).toBe(false);
    expectWithinWeek(result);
  });

  it('周一晚 19:30 昨夜（周日）未交：默认昨夜周日 12-20 并标记 isPendingLastNight；已交则默认今夜周一', () => {
    const pending = selectDefaultNight(ledgerOfWeek(), 'moyu', beijingInstant('2026-12-21T19:30'));
    expect(pending.nightDate).toBe('2026-12-20');
    expect(pending.maxNight).toBe('2026-12-21');
    expect(pending.isCurrentNight).toBe(false);
    expect(pending.isPendingLastNight).toBe(true);
    expect(pending.reason).toContain('昨夜还没交');

    const data = ledgerOfWeek({
      records: [
        makeRecord({
          roundId: 'r1',
          playerId: 'moyu',
          nightDate: '2026-12-20',
          sleptAt: '2026-12-21T00:40',
        }),
      ],
    });
    const done = selectDefaultNight(data, 'moyu', beijingInstant('2026-12-21T19:30'));
    expect(done.nightDate).toBe('2026-12-21');
    expect(done.isCurrentNight).toBe(true);
    expect(done.isPendingLastNight).toBe(false);
    expect(done.reason).toContain('昨夜已交');
  });

  it('周二凌晨 02:30 还没睡：currentNight 是周一夜 12-21，默认周一夜', () => {
    const result = selectDefaultNight(ledgerOfWeek(), 'owen', beijingInstant('2026-12-22T02:30'));
    expect(result.nightDate).toBe('2026-12-21');
    expect(result.isCurrentNight).toBe(true);
    expectWithinWeek(result);
  });

  it('不串人：Owen 昨夜已交不代表摸鱼昨夜已交；摸鱼仍默认昨夜待补', () => {
    const data = ledgerOfWeek({
      records: [
        makeRecord({
          roundId: 'r1',
          playerId: 'owen',
          nightDate: '2026-12-23',
          sleptAt: '2026-12-24T00:30',
        }),
      ],
    });
    expect(selectDefaultNight(data, 'moyu', beijingInstant('2026-12-24T19:30')).nightDate).toBe('2026-12-23');
    expect(selectDefaultNight(data, 'owen', beijingInstant('2026-12-24T19:30')).nightDate).toBe('2026-12-24');
  });

  it('周四晚 19:30：周四夜 12-24 已是最晚可交夜；17:59 仍记昨夜，18:00 起昨夜未交回退昨夜', () => {
    const at1759 = selectDefaultNight(ledgerOfWeek(), 'moyu', beijingInstant('2026-12-24T17:59'));
    expect(at1759.nightDate).toBe('2026-12-23');
    expect(at1759.maxNight).toBe('2026-12-23');
    expect(at1759.reason).toContain('补昨夜');

    const at1800 = selectDefaultNight(ledgerOfWeek(), 'moyu', beijingInstant('2026-12-24T18:00'));
    expect(at1800.maxNight).toBe('2026-12-24');
    expect(at1800.nightDate).toBe('2026-12-23');
    expect(at1800.isPendingLastNight).toBe(true);
  });

  it('周五 18:00 前（周四夜补交期）仍开放且默认周四夜，maxNight 封顶周四 12-24 不碰周五', () => {
    const data = ledgerOfWeek();
    for (const wall of ['2026-12-25T02:30', '2026-12-25T10:30', '2026-12-25T17:59']) {
      const result = selectDefaultNight(data, 'moyu', beijingInstant(wall));
      expect(result.nightDate).toBe('2026-12-24');
      expect(result.maxNight).toBe('2026-12-24');
      expectWithinWeek(result);
    }
  });

  it('周五 18:00 整与封账切换口径同 getWeekInfo 一致；18:01 起到下周日 17:59 均封账只读且不选周五/周六夜', () => {
    const data = ledgerOfWeek();

    // 周五 18:00 整这一瞬间直接以领域层 getWeekInfo 为准（按时交截止整点口径）
    const at1800Now = beijingInstant('2026-12-25T18:00');
    const at1800 = selectDefaultNight(data, 'moyu', at1800Now);
    if (getWeekInfo(WEEK_START, at1800Now).status === 'open') {
      expect(at1800.reason).not.toContain('封账');
      expect(at1800.nightDate).toBe('2026-12-24');
    } else {
      expect(at1800.reason).toContain('封账');
    }
    expect(at1800.maxNight).toBe(WEEK_END);
    expectWithinWeek(at1800);

    const closedInstants = [
      '2026-12-25T18:01',
      '2026-12-25T20:00',
      '2026-12-25T23:59',
      '2026-12-26T02:30',
      '2026-12-26T12:00',
      '2026-12-26T23:00',
      '2026-12-27T00:30',
      '2026-12-27T17:59',
    ];
    for (const wall of closedInstants) {
      const result = selectDefaultNight(data, 'moyu', beijingInstant(wall));
      expect(result.reason).toContain('封账');
      expect(result.reason).toContain('周五');
      expect(result.isPendingLastNight).toBe(false);
      expect(result.nightDate).toBe('2026-12-24');
      expectWithinWeek(result);
      expect(result.nightDate).not.toBe('2026-12-25');
      expect(result.nightDate).not.toBe('2026-12-26');
    }
  });

  it('未开账周（如手动切到未来起始周）在周日 18:00 前返回 not_started 说明并夹紧到本周起始夜', () => {
    const futureStart = '2026-12-27'; // 下周日
    const data = makeLedger({
      activeRoundId: 'r2',
      rounds: [
        makeRound({ id: 'r1', number: 1, closedAt: '2026-12-27T10:00:00.000Z', startNight: WEEK_START }),
        makeRound({ id: 'r2', number: 2, startNight: futureStart }),
      ],
    });
    const result = selectDefaultNight(data, 'moyu', beijingInstant('2026-12-27T17:00'));
    expect(result.nightDate).toBe(futureStart);
    expect(result.minNight).toBe(futureStart);
    expect(result.maxNight).toBe(futureStart);
    expect(result.reason).toContain('尚未开账');
    expect(result.reason).toContain('周日 18:00');
    expectWithinWeek(result, futureStart);
  });

  it('跨周不选到本周以外：新周 startNight 是周日 12-27，周一晚昨夜若未交只回退到本周周日，绝不碰上周六', () => {
    const nextStart = '2026-12-27';
    const data = makeLedger({
      activeRoundId: 'r2',
      rounds: [
        makeRound({ id: 'r1', number: 1, closedAt: '2026-12-27T10:00:00.000Z', startNight: WEEK_START }),
        makeRound({ id: 'r2', number: 2, startNight: nextStart }),
      ],
      records: [
        makeRecord({
          roundId: 'r1',
          playerId: 'moyu',
          nightDate: '2026-12-24',
          sleptAt: '2026-12-25T01:26',
        }),
      ],
    });

    // 下周日 18:00 刚开新周：prevNight=12-26（上周六）不在本周，默认新周周日 12-27
    const sundayEvening = selectDefaultNight(data, 'moyu', beijingInstant('2026-12-27T19:30'));
    expect(sundayEvening.nightDate).toBe('2026-12-27');
    expect(sundayEvening.isPendingLastNight).toBe(false);
    expectWithinWeek(sundayEvening, nextStart);

    // 周一晚：昨夜是本周周日 12-27，未交回退 12-27，绝不退到 12-26 或上周
    const mondayEvening = selectDefaultNight(data, 'moyu', beijingInstant('2026-12-28T19:30'));
    expect(mondayEvening.nightDate).toBe('2026-12-27');
    expect(mondayEvening.maxNight).toBe('2026-12-28');
    expect(mondayEvening.isPendingLastNight).toBe(true);
    expectWithinWeek(mondayEvening, nextStart);
  });

  it('开放窗口内所有时刻与玩家都绝不低于 minNight、不超过 maxNight，且只落在周日~周四', () => {
    const players: readonly PlayerId[] = ['moyu', 'owen'];
    const instants = [
      '2026-12-20T18:00',
      '2026-12-20T23:45',
      '2026-12-21T00:15',
      '2026-12-21T11:00',
      '2026-12-21T18:00',
      '2026-12-22T05:00',
      '2026-12-23T19:15',
      '2026-12-24T23:59',
      '2026-12-25T11:59',
      '2026-12-25T17:59',
    ];
    for (const wall of instants) {
      for (const player of players) {
        const result = selectDefaultNight(ledgerOfWeek(), player, beijingInstant(wall));
        expectWithinWeek(result);
        expect(getWeekInfo(WEEK_START, beijingInstant(wall)).isOpen).toBe(true);
      }
    }
  });
});

describe('selectBackfillNight：周末补交遗漏夜的入口', () => {
  const nights = ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'];

  it('周末封账期返回本人最晚的遗漏夜；开放期、未开账返回 null', () => {
    const data = ledgerOfWeek({
      records: [
        makeRecord({ roundId: 'r1', playerId: 'moyu', nightDate: '2026-12-20', sleptAt: '2026-12-20T23:30' }),
        makeRecord({ roundId: 'r1', playerId: 'moyu', nightDate: '2026-12-22', sleptAt: '2026-12-22T23:30' }),
      ],
    });
    // 遗漏 12-21、12-23、12-24 → 最晚 12-24；owen 一晚都没交 → 同样取最晚 12-24。
    expect(selectBackfillNight(data, 'moyu', beijingInstant('2026-12-26T12:00'))).toBe('2026-12-24');
    expect(selectBackfillNight(data, 'owen', beijingInstant('2026-12-26T12:00'))).toBe('2026-12-24');
    // 开放期（含周五 18:00 整）与未开账都不可走补交入口。
    expect(selectBackfillNight(data, 'moyu', beijingInstant('2026-12-21T19:30'))).toBeNull();
    expect(selectBackfillNight(data, 'moyu', beijingInstant('2026-12-25T18:00'))).toBeNull();
    expect(selectBackfillNight(data, 'moyu', beijingInstant('2026-12-20T17:59'))).toBeNull();
  });

  it('全部交齐返回 null；旧局 startNight=null 返回 null，不崩溃', () => {
    const full = ledgerOfWeek({
      records: nights.map((nightDate) =>
        makeRecord({
          roundId: 'r1',
          playerId: 'moyu',
          nightDate,
          sleptAt: `${nightDate}T23:30`,
        }),
      ),
    });
    expect(selectBackfillNight(full, 'moyu', beijingInstant('2026-12-26T12:00'))).toBeNull();
    expect(selectBackfillNight(full, 'owen', beijingInstant('2026-12-26T12:00'))).toBe('2026-12-24');

    const legacy = makeLedger({
      rounds: [makeRound({ id: 'legacy', number: 1, startNight: null })],
      activeRoundId: 'legacy',
      records: [],
    });
    expect(selectBackfillNight(legacy, 'moyu', beijingInstant('2026-12-26T12:00'))).toBe('2026-12-24');
  });
});

describe('旧局 startNight=null：默认夜与自然周服务端窗口一致', () => {
  function legacyLedger(): LedgerData {
    return makeLedger({
      rounds: [makeRound({ id: 'legacy', number: 1, startNight: null })],
      activeRoundId: 'legacy',
    });
  }

  function expectNaturalWeekRange(
    result: ReturnType<typeof selectDefaultNight>,
    now: Date,
  ): string {
    const anchor = weekStartNightAt(now);
    const expectedMin = minNightForWeek(anchor);
    const expectedMax = maxNightForWeek(anchor, currentNightDate(now));
    expect(result.minNight).toBe(expectedMin);
    expect(result.maxNight).toBe(expectedMax);
    expect(result.nightDate >= result.minNight).toBe(true);
    expect(result.nightDate <= result.maxNight).toBe(true);
    expect(isNightInCompetingWeek(result.nightDate, anchor)).toBe(true);
    return anchor;
  }

  it('周一晚以当前自然周周日为锚点：未交昨夜默认周日，已交则默认周一', () => {
    const now = beijingInstant('2026-12-21T19:30');
    const empty = selectDefaultNight(legacyLedger(), 'moyu', now);
    expect(expectNaturalWeekRange(empty, now)).toBe('2026-12-20');
    expect(empty.nightDate).toBe('2026-12-20');
    expect(empty.isPendingLastNight).toBe(true);

    const submitted = selectDefaultNight(
      ledgerOfWeek({
        rounds: [makeRound({ id: 'legacy', number: 1, startNight: null })],
        activeRoundId: 'legacy',
        records: [
          makeRecord({
            roundId: 'legacy',
            playerId: 'moyu',
            nightDate: '2026-12-20',
            sleptAt: '2026-12-21T00:40',
          }),
        ],
      }),
      'moyu',
      now,
    );
    expect(submitted.nightDate).toBe('2026-12-21');
    expect(submitted.isPendingLastNight).toBe(false);
    expect(submitted.isCurrentNight).toBe(true);
  });

  it('周五 18:00 整仍开放并可直接补周四，18:00:01 起封账且默认夜仍在周日至周四内', () => {
    const at1800 = beijingInstant('2026-12-25T18:00');
    expect(getWeekInfo(weekStartNightAt(at1800), at1800).status).toBe('open');
    const open = selectDefaultNight(legacyLedger(), 'moyu', at1800);
    expect(expectNaturalWeekRange(open, at1800)).toBe('2026-12-20');
    expect(open.minNight).toBe('2026-12-20');
    expect(open.maxNight).toBe('2026-12-24');
    expect(open.nightDate).toBe('2026-12-24');
    expect(open.reason).not.toContain('封账');

    const closedNow = new Date(at1800.getTime() + 1);
    expect(getWeekInfo(weekStartNightAt(closedNow), closedNow).status).toBe('weekend_closed');
    const closed = selectDefaultNight(legacyLedger(), 'moyu', closedNow);
    expect(expectNaturalWeekRange(closed, closedNow)).toBe('2026-12-20');
    expect(closed.nightDate).toBe('2026-12-24');
    expect(closed.isPendingLastNight).toBe(false);
    expect(closed.reason).toContain('封账');
  });

  it('周五晚、周六与周日 17:59 均按上一自然周封账处理，不落到周五/周六夜', () => {
    for (const wall of ['2026-12-25T19:00', '2026-12-26T12:00', '2026-12-27T17:59']) {
      const now = beijingInstant(wall);
      const result = selectDefaultNight(legacyLedger(), 'moyu', now);
      expect(expectNaturalWeekRange(result, now)).toBe('2026-12-20');
      expect(result.nightDate).toBe('2026-12-24');
      expect(result.reason).toContain('封账');
    }
  });

  it('周日 18:00 切到新自然周；周一晚回看新周周日', () => {
    const sunday1800 = beijingInstant('2026-12-27T18:00');
    const fresh = selectDefaultNight(legacyLedger(), 'moyu', sunday1800);
    expect(expectNaturalWeekRange(fresh, sunday1800)).toBe('2026-12-27');
    expect(fresh.minNight).toBe('2026-12-27');
    expect(fresh.maxNight).toBe('2026-12-27');
    expect(fresh.nightDate).toBe('2026-12-27');
    expect(fresh.isCurrentNight).toBe(true);

    const monday = beijingInstant('2026-12-28T19:30');
    const pending = selectDefaultNight(legacyLedger(), 'moyu', monday);
    expect(expectNaturalWeekRange(pending, monday)).toBe('2026-12-27');
    expect(pending.minNight).toBe('2026-12-27');
    expect(pending.maxNight).toBe('2026-12-28');
    expect(pending.nightDate).toBe('2026-12-27');
    expect(pending.isPendingLastNight).toBe(true);
  });
});
