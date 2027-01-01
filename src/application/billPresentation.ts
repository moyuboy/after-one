import { PLAYER_META, type PlayerId } from '../domain/model';
import type { Settlement } from '../domain/settlement';
import type { WeekPhase } from '../domain/week';

export interface BillCopy {
  payerName: string;
  payerId: PlayerId | null;
  verdict: string;
  title: string;
}

/**
 * 对账单的展示文案。只消费 Settlement，不重新判断次数大小或平局，
 * 这样“谁买单”的规则永远由 domain/settlement.ts 单独决定。
 * weekStatus 只影响「空账」时的措辞：未开账 / 周末封账 / 比拼进行中。
 */
export function getBillCopy(settlement: Settlement, weekStatus: WeekPhase = 'open'): BillCopy {
  if (!settlement.hasRecords || !settlement.payer) {
    if (weekStatus === 'not_started') {
      return {
        payerName: '还没开账',
        payerId: null,
        verdict: '新一周还没开账，先不讨债。周日 18:00 正式开账后，交了第一张凭证再来算这顿归谁。',
        title: '等开账',
      };
    }
    if (weekStatus === 'weekend_closed') {
      return {
        payerName: '还没开张',
        payerId: null,
        verdict: '这一周暂时还没人入账，先不讨债。周末休息，但你还没交的比拼夜可在下周日 18:00 前补交；之后自动开新一周。',
        title: '周末休息',
      };
    }
    return {
      payerName: '还没开张',
      payerId: null,
      verdict: '先交第一张凭证，账单才有人认领。老规矩还在：平局算摸鱼的。',
      title: '还没落座',
    };
  }

  const { moyu, owen } = settlement.late;
  const payer = settlement.payer;
  const payerName = PLAYER_META[payer].name;

  if (settlement.tie) {
    return {
      payerName,
      payerId: payer,
      verdict: `${moyu} : ${owen}，平局。按老规矩，这顿摸鱼请。菜单让 Owen 先看。`,
      title: '老规矩本人',
    };
  }

  if (settlement.leader === 'moyu') {
    return {
      payerName,
      payerId: payer,
      verdict: `摸鱼比 Owen 多熬了 ${settlement.gap} 晚。这顿摸鱼请，Owen，菜单慢慢看。`,
      title: '账单快递员',
    };
  }

  return {
    payerName,
    payerId: payer,
    verdict: `Owen 比摸鱼多熬了 ${settlement.gap} 晚。这顿 Owen 请，摸鱼，别跟请客的人客气。`,
    title: '开饭报幕员',
  };
}

/** 对账进度条右侧的短标签；注意开账 0:0 是“平手”，不是“还没开单”。 */
export function getGapLabel(settlement: Settlement, weekStatus: WeekPhase = 'open'): string {
  if (!settlement.hasRecords) return weekStatus === 'not_started' ? '还没开账' : '还没开单';
  if (settlement.tie) return `平手 · ${settlement.late.moyu} : ${settlement.late.owen}`;
  return `相差 ${settlement.gap} 次`;
}

/** 进度条对读屏的无障碍描述，同样区分空账、开账 0:0、有来有回。 */
export function getBarAriaLabel(settlement: Settlement): string {
  const total = settlement.late.moyu + settlement.late.owen;
  if (total > 0) {
    return `过点次数占比：摸鱼 ${settlement.late.moyu} 次，Owen ${settlement.late.owen} 次`;
  }
  return settlement.hasRecords ? '双方都还没有过点记录，暂时平手' : '还没有过点记录';
}
