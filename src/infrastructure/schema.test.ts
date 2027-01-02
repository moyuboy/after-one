import { describe, expect, it } from 'vitest';
import { normalizeLedgerForCompare, parseLedgerDocument, serializeLedger } from './schema';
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
      data.rounds.push({ id: 'r2', number: 2, createdAt, closedAt: null, startNight: '2026-12-27' });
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
        makeRound({ id: 'r2', number: 2, startNight: '2026-12-27' }),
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

  it.each([
    ['周三', '2026-12-23'],
    ['周五', '2026-12-25'],
    ['周六', '2026-12-26'],
  ])('起始夜 %s 不是周日 → VALIDATION', (_label, startNight) => {
    const data: any = clone(validData());
    data.rounds[0].startNight = startNight;
    const result = parseLedgerDocument(data);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('VALIDATION');
      expect(result.error.message).toContain('起始夜无效');
      expect(result.error.message).toContain('周日');
    }
  });

  it('起始夜为周日或 null（旧局）都通过校验', () => {
    const sunday = makeLedger({
      rounds: [makeRound({ id: 'r1', number: 1, startNight: '2026-12-27' })],
      activeRoundId: 'r1',
      records: [],
    });
    expect(parseLedgerDocument(sunday).ok).toBe(true);

    const legacy = makeLedger({
      rounds: [makeRound({ id: 'r1', number: 1, startNight: null })],
      activeRoundId: 'r1',
      records: [],
    });
    expect(parseLedgerDocument(legacy).ok).toBe(true);
  });
});

describe('时间戳时区安全与快照信封统一解析', () => {
  it('拒绝无时区裸时间（避免不同时区设备算出不同按时/迟交），接受规范 UTC 与带偏移 ISO', () => {
    const bare = clone(validData());
    (bare.records[0] as any).createdAt = '2026-12-24T10:00:00';
    expect(parseLedgerDocument(bare).ok).toBe(false);

    const offsetIso = clone(validData());
    (offsetIso.records[0] as any).evidence.submittedAt = '2026-12-24T10:00:00+08:00';
    expect(parseLedgerDocument(offsetIso).ok).toBe(true);

    const utcIso = clone(validData());
    (utcIso.records[0] as any).evidence.submittedAt = '2026-12-24T02:00:00.000Z';
    expect(parseLedgerDocument(utcIso).ok).toBe(true);
  });

  it('parseRemoteSnapshotBody 统一校验 rev / serverNow 与账本数据', async () => {
    const { parseRemoteSnapshotBody } = await import('./schema');
    expect(parseRemoteSnapshotBody({ rev: 2, updatedAt: '2026-12-24T00:00:00.000Z', data: validData() }).ok).toBe(true);
    expect(parseRemoteSnapshotBody({ rev: 0, updatedAt: 'x', data: validData() }).ok).toBe(false);
    expect(parseRemoteSnapshotBody({ rev: 2, updatedAt: 'x', serverNow: '2026-12-24T00:00:00Z', data: validData() }).ok).toBe(false);
    expect(parseRemoteSnapshotBody({ rev: 2, updatedAt: 'x', serverNow: '2026-12-24T00:00:00.000Z', data: { bad: 1 } }).ok).toBe(false);
  });
});

describe('云端账本结构校验（支线 play）', () => {
  const validPlay = () => ({
    predictions: { moyu: 'owen', owen: 'moyu' },
    stickers: { moyu: 'early-sleep', owen: 'let-you' },
    goals: { moyu: 'three-early', owen: null },
    menu: { dish: 'hotpot', pickedBy: 'owen', pickedAt: '2026-12-24T12:00:00.000Z' },
    meal: { redeemedAt: '2026-12-25T12:00:00.000Z', redeemedBy: 'moyu' },
  });

  function ledgerWithPlay(play: unknown) {
    const data: any = clone(validData());
    data.rounds[0].play = play;
    return data;
  }

  it('没有 play 的旧账本照常通过，且不会凭空生成 play 字段', () => {
    const data: any = clone(validData());
    delete data.rounds[0].play;
    const result = parseLedgerDocument(data);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect('play' in result.value.rounds[0]).toBe(false);
    expect(result.value.rounds[0].play).toBeUndefined();
  });

  it('完整合法的 play 通过，解析值深度保留全部字段', () => {
    const play = validPlay();
    const result = parseLedgerDocument(ledgerWithPlay(clone(play)));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rounds[0].play).toEqual(play);
    expect(result.value.rounds[0].play).toStrictEqual(play);
    const serialized = JSON.parse(serializeLedger(result.value));
    expect(serialized.rounds[0].play).toEqual(play);
  });

  it('parse 规范化排序 round / record 后仍保留每局各自的 play', () => {
    const play1 = validPlay();
    const play2 = { goals: { owen: 'full-week' } };
    const data: any = clone(validData());
    data.rounds = [
      { id: 'r2', number: 2, createdAt, closedAt: null, startNight: '2026-12-27', play: clone(play2) },
      {
        id: 'r1',
        number: 1,
        createdAt,
        closedAt: '2026-12-25T12:00:00.000Z',
        startNight: null,
        play: clone(play1),
      },
    ];
    data.activeRoundId = 'r2';
    data.records[0].roundId = 'r1';
    data.records[1].roundId = 'r1';
    const result = parseLedgerDocument(data);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rounds.map((round) => round.id)).toEqual(['r1', 'r2']);
    expect(result.value.rounds[0].play).toStrictEqual(play1);
    expect(result.value.rounds[1].play).toStrictEqual(play2);
    expect(result.value.rounds[0].play).not.toBe(play1);
  });

  it('goals 值为 null 合法，解析后保留 null', () => {
    const result = parseLedgerDocument(ledgerWithPlay({ goals: { moyu: null } }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rounds[0].play).toStrictEqual({ goals: { moyu: null } });
  });

  it('menu / meal 为 null 合法，解析后保留 null', () => {
    const result = parseLedgerDocument(ledgerWithPlay({ menu: null, meal: null }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rounds[0].play).toStrictEqual({ menu: null, meal: null });
  });

  it('空对象与各字段分别单独出现都合法且原样保留', () => {
    const cases = [
      {},
      { predictions: {} },
      { predictions: { owen: 'moyu' } },
      { stickers: { owen: 'no-stubborn' } },
      { goals: { moyu: 'zero-late', owen: null } },
      { menu: { dish: 'dumplings', pickedBy: 'moyu', pickedAt: '2026-12-24T12:00:00.000Z' } },
      { meal: { redeemedAt: '2026-12-25T12:00:00.000Z', redeemedBy: 'owen' } },
    ];
    for (const play of cases) {
      const result = parseLedgerDocument(ledgerWithPlay(clone(play)));
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.value.rounds[0].play).toStrictEqual(play);
    }
  });

  it.each([
    ['play 为 null', null],
    ['play 为数组', []],
    ['play 为字符串', 'early-sleep'],
    ['play 含未知字段', { unknown: true }],
    ['play 含未知字段（与合法字段并存）', { goals: { moyu: null }, extra: 1 }],
    ['predictions 不是对象', { predictions: [] }],
    ['predictions 为 null', { predictions: null }],
    ['predictions 键非法', { predictions: { stranger: 'moyu' } }],
    ['predictions 值非法', { predictions: { moyu: 'stranger' } }],
    ['predictions 值不是字符串', { predictions: { moyu: 1 } }],
    ['stickers 不是对象', { stickers: [] }],
    ['stickers 为 null', { stickers: null }],
    ['stickers 键非法', { stickers: { stranger: 'early-sleep' } }],
    ['stickers 值非法', { stickers: { moyu: 'not-a-sticker' } }],
    ['goals 不是对象', { goals: [] }],
    ['goals 键非法', { goals: { stranger: 'zero-late' } }],
    ['goals 值非法', { goals: { moyu: 'not-a-goal' } }],
    ['goals 值不是字符串或 null', { goals: { moyu: 1 } }],
    ['menu 为字符串', { menu: 'hotpot' }],
    [
      'menu.dish 非法',
      { menu: { dish: 'not-a-dish', pickedBy: 'moyu', pickedAt: '2026-12-24T12:00:00.000Z' } },
    ],
    [
      'menu.pickedBy 非法',
      { menu: { dish: 'hotpot', pickedBy: 'stranger', pickedAt: '2026-12-24T12:00:00.000Z' } },
    ],
    ['menu.pickedAt 不是时间', { menu: { dish: 'hotpot', pickedBy: 'moyu', pickedAt: 'yesterday' } }],
    ['menu 缺 pickedAt', { menu: { dish: 'hotpot', pickedBy: 'moyu' } }],
    [
      'menu 含未约定字段',
      { menu: { dish: 'hotpot', pickedBy: 'moyu', pickedAt: '2026-12-24T12:00:00.000Z', extra: true } },
    ],
    [
      'menu.pickedAt 为可解析但非规范的时间 0',
      { menu: { dish: 'hotpot', pickedBy: 'moyu', pickedAt: '0' } },
    ],
    [
      'menu.pickedAt 缺少毫秒',
      { menu: { dish: 'hotpot', pickedBy: 'moyu', pickedAt: '2026-12-24T12:00:00Z' } },
    ],
    [
      'menu.pickedAt 是带偏移的非 UTC 写法',
      { menu: { dish: 'hotpot', pickedBy: 'moyu', pickedAt: '2026-12-24T20:00:00.000+08:00' } },
    ],
    [
      'menu.pickedAt 不存在的日期',
      { menu: { dish: 'hotpot', pickedBy: 'moyu', pickedAt: '2026-02-30T12:00:00.000Z' } },
    ],
    ['meal 为字符串', { meal: 'redeemed' }],
    [
      'meal.redeemedBy 非法',
      { meal: { redeemedAt: '2026-12-25T12:00:00.000Z', redeemedBy: 'stranger' } },
    ],
    ['meal.redeemedAt 不是时间', { meal: { redeemedAt: 'yesterday', redeemedBy: 'moyu' } }],
    ['meal 缺 redeemedBy', { meal: { redeemedAt: '2026-12-25T12:00:00.000Z' } }],
    [
      'meal 含未约定字段',
      { meal: { redeemedAt: '2026-12-25T12:00:00.000Z', redeemedBy: 'moyu', extra: true } },
    ],
    ['meal.redeemedAt 为可解析但非规范的时间 0', { meal: { redeemedAt: '0', redeemedBy: 'moyu' } }],
    [
      'meal.redeemedAt 缺少毫秒',
      { meal: { redeemedAt: '2026-12-25T12:00:00Z', redeemedBy: 'moyu' } },
    ],
  ])('play 不合法：%s → ok false 且 VALIDATION', (_label, play) => {
    const result = parseLedgerDocument(ledgerWithPlay(play));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('VALIDATION');
      expect(result.error.message).toContain('互动数据');
    }
  });

  it('任一局的 play 不合法则整份账本拒绝并指明局号', () => {
    const data: any = clone(validData());
    data.rounds[0].closedAt = '2026-12-25T12:00:00.000Z';
    data.rounds.push({
      id: 'r2',
      number: 2,
      createdAt,
      closedAt: null,
      startNight: '2026-12-27',
      play: { predictions: { moyu: 'ghost' } },
    });
    data.activeRoundId = 'r2';
    const result = parseLedgerDocument(data);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('VALIDATION');
      expect(result.error.message).toContain('第 2 局');
    }
  });

  it('normalizeLedgerForCompare 保留 play 字段', () => {
    const play = validPlay();
    const result = parseLedgerDocument(ledgerWithPlay(clone(play)));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const normalized = normalizeLedgerForCompare(result.value);
    expect(normalized.rounds[0].play).toStrictEqual(play);
    expect(normalized).toStrictEqual(result.value);
  });
});

describe('请客记录校验（meal.restaurant / meal.dinedAt）', () => {
  const baseMeal = { redeemedAt: '2026-12-25T12:00:00.000Z', redeemedBy: 'moyu' };

  function parseMeal(meal: unknown) {
    const data: any = clone(validData());
    data.rounds[0].play = { meal };
    return parseLedgerDocument(data);
  }

  it('旧 meal 只有 redeemedAt/redeemedBy 时照常合法，解析结果不凭空多出新字段', () => {
    const result = parseMeal({ ...baseMeal });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const meal = result.value.rounds[0].play?.meal;
    expect(meal).toStrictEqual(baseMeal);
    expect(meal !== null && meal !== undefined && 'restaurant' in meal).toBe(false);
    expect(meal !== null && meal !== undefined && 'dinedAt' in meal).toBe(false);
  });

  it('同时带合法 restaurant/dinedAt 的新 meal 通过，解析后保留并 trim 餐厅名', () => {
    const result = parseMeal({
      ...baseMeal,
      restaurant: '  海底捞（万象城店）  ',
      dinedAt: '2026-12-25T19:30',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const expected = {
      ...baseMeal,
      restaurant: '海底捞（万象城店）',
      dinedAt: '2026-12-25T19:30',
    };
    expect(result.value.rounds[0].play?.meal).toStrictEqual(expected);
    const serialized = JSON.parse(serializeLedger(result.value));
    expect(serialized.rounds[0].play.meal).toStrictEqual(expected);
  });

  it.each([
    ['40 个 ASCII 字符（上限）', { ...baseMeal, restaurant: 'a'.repeat(40), dinedAt: '2026-12-25T23:59' }],
    ['40 个 emoji（按 Unicode 字符计，上限）', { ...baseMeal, restaurant: '🔥'.repeat(40), dinedAt: '2028-02-29T00:00' }],
    ['前后空白 trim 后合法', { ...baseMeal, restaurant: '\t 烧烤 \n', dinedAt: '2026-12-25T19:30' }],
  ])('新 meal 合法边界：%s', (_label, meal) => {
    const result = parseMeal(clone(meal));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rounds[0].play?.meal).toMatchObject({
      redeemedAt: baseMeal.redeemedAt,
      redeemedBy: baseMeal.redeemedBy,
      dinedAt: (meal as { dinedAt: string }).dinedAt,
    });
  });

  it.each([
    ['只写 restaurant，缺 dinedAt', { ...baseMeal, restaurant: '海底捞' }],
    ['只写 dinedAt，缺 restaurant', { ...baseMeal, dinedAt: '2026-12-25T19:30' }],
    ['restaurant 与 dinedAt 同时为 null', { ...baseMeal, restaurant: null, dinedAt: null }],
    ['restaurant 为 null、dinedAt 合法', { ...baseMeal, restaurant: null, dinedAt: '2026-12-25T19:30' }],
    ['restaurant 合法、dinedAt 为 null', { ...baseMeal, restaurant: '海底捞', dinedAt: null }],
    ['restaurant 为空字符串', { ...baseMeal, restaurant: '', dinedAt: '2026-12-25T19:30' }],
    ['restaurant 全是空白', { ...baseMeal, restaurant: '   ', dinedAt: '2026-12-25T19:30' }],
    ['restaurant 超过 40 个 ASCII 字符', { ...baseMeal, restaurant: 'a'.repeat(41), dinedAt: '2026-12-25T19:30' }],
    ['restaurant 超过 40 个 Unicode 字符', { ...baseMeal, restaurant: '🔥'.repeat(41), dinedAt: '2026-12-25T19:30' }],
    ['restaurant 中部含换行', { ...baseMeal, restaurant: '海底\n捞', dinedAt: '2026-12-25T19:30' }],
    ['restaurant 中部含回车', { ...baseMeal, restaurant: '海底\r捞', dinedAt: '2026-12-25T19:30' }],
    ['restaurant 中部含制表符', { ...baseMeal, restaurant: '海底\t捞', dinedAt: '2026-12-25T19:30' }],
    ['restaurant 含 NUL 控制字符', { ...baseMeal, restaurant: '海底\u0000捞', dinedAt: '2026-12-25T19:30' }],
    ['restaurant 含 C1 控制字符', { ...baseMeal, restaurant: '海底\u0085捞', dinedAt: '2026-12-25T19:30' }],
    ['restaurant 含 Unicode 行分隔符', { ...baseMeal, restaurant: '海底\u2028捞', dinedAt: '2026-12-25T19:30' }],
    ['restaurant 不是字符串', { ...baseMeal, restaurant: 123, dinedAt: '2026-12-25T19:30' }],
    ['restaurant 是数组', { ...baseMeal, restaurant: ['海底捞'], dinedAt: '2026-12-25T19:30' }],
    ['dinedAt 为不存在的日期', { ...baseMeal, restaurant: '海底捞', dinedAt: '2026-02-30T19:30' }],
    ['dinedAt 平年 2 月 29 日', { ...baseMeal, restaurant: '海底捞', dinedAt: '2026-02-29T19:30' }],
    ['dinedAt 含秒', { ...baseMeal, restaurant: '海底捞', dinedAt: '2026-12-25T19:30:00' }],
    ['dinedAt 为 ISO UTC', { ...baseMeal, restaurant: '海底捞', dinedAt: '2026-12-25T19:30:00.000Z' }],
    ['dinedAt 带时区偏移', { ...baseMeal, restaurant: '海底捞', dinedAt: '2026-12-25T19:30+08:00' }],
    ['dinedAt 用空格分隔', { ...baseMeal, restaurant: '海底捞', dinedAt: '2026-12-25 19:30' }],
    ['dinedAt 小时越界', { ...baseMeal, restaurant: '海底捞', dinedAt: '2026-12-25T24:00' }],
    ['dinedAt 分钟越界', { ...baseMeal, restaurant: '海底捞', dinedAt: '2026-12-25T19:60' }],
    ['dinedAt 缺前导零', { ...baseMeal, restaurant: '海底捞', dinedAt: '2026-12-25T9:30' }],
    ['dinedAt 只有日期', { ...baseMeal, restaurant: '海底捞', dinedAt: '2026-12-25' }],
    ['dinedAt 为空字符串', { ...baseMeal, restaurant: '海底捞', dinedAt: '' }],
    ['dinedAt 是数字', { ...baseMeal, restaurant: '海底捞', dinedAt: 20261225 }],
    ['dinedAt 前后带空格', { ...baseMeal, restaurant: '海底捞', dinedAt: ' 2026-12-25T19:30 ' }],
    ['新字段齐全但 meal 仍有未知字段', { ...baseMeal, restaurant: '海底捞', dinedAt: '2026-12-25T19:30', extra: true }],
  ])('请客记录不合法：%s → ok false 且 VALIDATION', (_label, meal) => {
    const result = parseMeal(meal);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('VALIDATION');
      expect(result.error.message).toContain('互动数据');
    }
  });
});

describe('normalizeLedgerForCompare 的规范顺序不受输入数组顺序影响', () => {
  it('rounds 乱序或 records 倒序时仍得到同一份规范结果，记录按局号分组', () => {
    const r1 = makeRound({
      id: 'r1',
      number: 1,
      closedAt: '2026-12-27T10:00:00.000Z',
      startNight: '2026-12-20',
    });
    const r2 = makeRound({ id: 'r2', number: 2, startNight: '2026-12-27' });
    const rec1 = makeRecord({
      id: 'rec-r1',
      roundId: 'r1',
      playerId: 'moyu',
      nightDate: '2026-12-20',
      sleptAt: '2026-12-20T23:30',
    });
    const rec2 = makeRecord({
      id: 'rec-r2',
      roundId: 'r2',
      playerId: 'owen',
      nightDate: '2026-12-27',
      sleptAt: '2026-12-28T00:30',
    });
    const a = makeLedger({ rounds: [r1, r2], activeRoundId: 'r2', records: [rec1, rec2] });
    const b = makeLedger({ rounds: [r2, r1], activeRoundId: 'r2', records: [rec2, rec1] });

    const normalizedA = normalizeLedgerForCompare(a);
    const normalizedB = normalizeLedgerForCompare(b);

    expect(normalizedA).toEqual(normalizedB);
    expect(normalizedA.rounds.map((round) => round.id)).toEqual(['r1', 'r2']);
    expect(normalizedA.records.map((record) => record.roundId)).toEqual(['r1', 'r2']);
  });
});

describe('屏幕使用时间截图可选（证据为 null）', () => {
  it('有图与无图记录可同时合法存在，无图记录保留 null 并仍按入睡时间展示', () => {
    const data: any = clone(validData());
    data.records[1].evidence = null;
    const result = parseLedgerDocument(data);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.records.find((record) => record.id === 'rec-1')?.evidence?.id).toBe('ev-1');
    const noPhoto = result.value.records.find((record) => record.id === 'rec-2');
    expect(noPhoto?.evidence).toBeNull();
    expect(noPhoto?.sleptAt).toBe(data.records[1].sleptAt);
    expect(noPhoto?.nightDate).toBe(data.records[1].nightDate);
  });

  it('旧式缺省 evidence 字段按无图 null 读入；null 无图记录不占用证据编号', () => {
    const data: any = clone(validData());
    delete data.records[0].evidence;
    data.records[1].evidence = null;
    const result = parseLedgerDocument(data);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.records.map((record) => record.evidence)).toEqual([null, null]);
    expect(() => normalizeLedgerForCompare(result.value)).not.toThrow();
  });

  it.each([
    ['空字符串', ''],
    ['数字', 0],
    ['数组', []],
    ['空对象', {}],
  ])('非 null 且畸形的 evidence（%s）仍拒绝', (_label, bad) => {
    const data: any = clone(validData());
    data.records[0].evidence = bad;
    const result = parseLedgerDocument(data);
    expect(result.ok).toBe(false);
  });
});
