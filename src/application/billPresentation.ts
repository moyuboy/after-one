import { PLAYER_META, type PlayerId } from '../domain/model';
import type { Settlement } from '../domain/settlement';

export interface BillCopy {
  payerName: string;
  payerId: PlayerId | null;
  verdict: string;
  title: string;
}

/**
 * 对账单的展示文案。只消费 Settlement，不重新判断次数大小或平局，
 * 这样“谁买单”的规则永远由 domain/settlement.ts 单独决定。
 */
export function getBillCopy(settlement: Settlement): BillCopy {
  if (!settlement.hasRecords || !settlement.payer) {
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
export function getGapLabel(settlement: Settlement): string {
  if (!settlement.hasRecords) return '还没开单';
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
