import {
  PLAYERS,
  SCHEMA_VERSION,
  formatRoundNumber,
  type LedgerData,
  type SleepRecord,
} from '../../domain/model';
import type { ViewModel } from '../../application/selectors';
import { getBarAriaLabel, getBillCopy, getGapLabel } from '../../application/billPresentation';
import {
  getAvatarAccessories,
  selectWeeklyAwards,
  type WeeklyAwards,
} from '../../application/funSelectors';
import { AvatarAccessory } from '../components/AvatarAccessory';
import { IconCamera } from '../components/Icons';
import { PixelMoyu, PixelOwen } from '../components/PixelAvatars';
import styles from './BillSection.module.css';

interface BillSectionProps {
  vm: ViewModel;
  /** 支线头像挂件需要本周全量凭证派生「本周之最」；App 接入后请传入 data。 */
  data?: LedgerData;
  offline: boolean;
  onRecord: () => void;
  onOpenReport?: (roundId: string) => void;
}

/**
 * 派生出本周之最所需的最小账本。App 传入 data 时以 data 为准；
 * 尚未接入 data 的过渡期用 vm.recentNights 里本周夜账的凭证兜底（仅覆盖当前局本周，结果一致）。
 */
function awardsForBill(vm: ViewModel, data: LedgerData | undefined): WeeklyAwards {
  if (data) return selectWeeklyAwards(data, vm.activeRound);
  const seen = new Set<string>();
  const records: SleepRecord[] = [];
  for (const night of vm.recentNights) {
    for (const id of PLAYERS) {
      const record = night.records[id];
      if (record && !seen.has(record.id)) {
        seen.add(record.id);
        records.push(record);
      }
    }
  }
  return selectWeeklyAwards(
    {
      schemaVersion: SCHEMA_VERSION,
      activeRoundId: vm.activeRound.id,
      rounds: [vm.activeRound],
      records,
    },
    vm.activeRound,
  );
}

export function BillSection({ vm, data, offline, onRecord, onOpenReport }: BillSectionProps) {
  const { settlement, tally, activeRound } = vm;
  const weekStatus = vm.week.status;
  const copy = getBillCopy(settlement, weekStatus);
  const totalLate = tally.totalLate;
  const moyuWidth = totalLate > 0 ? `${(tally.late.moyu / totalLate) * 100}%` : '0%';
  const owenWidth = totalLate > 0 ? `${(tally.late.owen / totalLate) * 100}%` : '0%';
  const roundLabel = formatRoundNumber(activeRound.number);
  const payerIsMoyu = copy.payerId === 'moyu';
  const payerIsOwen = copy.payerId === 'owen';
  const gapText = getGapLabel(settlement, weekStatus);
  const awards = awardsForBill(vm, data);
  const payerId = settlement.hasRecords ? settlement.payer : null;
  const showReportCta =
    !vm.canSubmit && weekStatus === 'weekend_closed' && tally.hasRecords && onOpenReport !== undefined;

  return (
    <section className={styles.bill} id="bill" aria-labelledby="bill-title">
      <div className="container">
        <header className={styles.head}>
          <div>
            <p className="kicker kicker--light">BATTLE · 本周对账（周日~周四 5 夜）</p>
            <h2 id="bill-title" className={`sectionTitle ${styles.title}`}>这顿，归谁请？</h2>
          </div>
          <div className={styles.metaGroup}>
            <span className={styles.weekTag}>本周规则 · 周日~周四 5 夜</span>
            <p className={styles.meta}>
              第 {roundLabel} 周 · 已交 {tally.recordedNights} 夜 · 过点共 {totalLate} 次
            </p>
          </div>
        </header>

        <div className={styles.grid}>
          <div
            className={styles.scoreBoard}
            aria-label={`本周过点次数：摸鱼 ${tally.late.moyu} 次，Owen ${tally.late.owen} 次。${copy.payerId ? `当前买单人：${copy.payerName}。` : copy.payerName + '。'}`}
          >
            <div className={styles.boardBar}>
              <span className={styles.boardBarText}>WEEK {roundLabel} · VS MODE</span>
              <span className={styles.boardBarBlocks} aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            </div>

            <div className={styles.scoreRow}>
              <div className={`${styles.playerCell} ${styles.playerMoyu}`}>
                <div className={styles.playerHead}>
                  <span className={styles.avatarBox} aria-hidden="true">
                    <PixelMoyu size={64} mood="normal" fitParent />
                    <AvatarAccessory accessories={getAvatarAccessories(awards, 'moyu', payerId)} size="md" />
                  </span>
                  <div className={styles.playerNameWrap}>
                    <span className={styles.playerName}>摸鱼</span>
                    <small className={styles.playerLatin}>1P · MOYU</small>
                  </div>
                </div>
                <div className={styles.scoreFigure}>
                  <strong className={styles.scoreNumber} data-testid="score-moyu">
                    {tally.late.moyu}
                  </strong>
                  <span className={styles.scoreUnit}>次</span>
                </div>
                <span className={styles.scoreLabel}>1 点后入睡次数</span>
                <span
                  className={`${styles.payerTag} ${payerIsMoyu && settlement.hasRecords ? styles.payerTagActive : ''} ${payerIsMoyu ? '' : styles.payerTagHidden}`}
                  aria-hidden={!payerIsMoyu}
                >
                  {settlement.hasRecords && payerIsMoyu ? '这顿他请' : '暂时安全'}
                </span>
              </div>

              <div className={styles.vsCol} aria-hidden="true">
                <span className={styles.vs}>VS</span>
              </div>

              <div className={`${styles.playerCell} ${styles.playerCellRight} ${styles.playerOwen}`}>
                <div className={styles.playerHead}>
                  <span className={styles.avatarBox} aria-hidden="true">
                    <PixelOwen size={64} mood="normal" fitParent />
                    <AvatarAccessory accessories={getAvatarAccessories(awards, 'owen', payerId)} size="md" />
                  </span>
                  <div className={styles.playerNameWrap}>
                    <span className={styles.playerName}>Owen</span>
                    <small className={styles.playerLatin}>2P · OWEN</small>
                  </div>
                </div>
                <div className={styles.scoreFigure}>
                  <strong className={styles.scoreNumber} data-testid="score-owen">
                    {tally.late.owen}
                  </strong>
                  <span className={styles.scoreUnit}>次</span>
                </div>
                <span className={styles.scoreLabel}>1 点后入睡次数</span>
                <span
                  className={`${styles.payerTag} ${payerIsOwen && settlement.hasRecords ? styles.payerTagActive : ''} ${payerIsOwen ? '' : styles.payerTagHidden}`}
                  aria-hidden={!payerIsOwen}
                >
                  {settlement.hasRecords && payerIsOwen ? '这顿他请' : '暂时安全'}
                </span>
              </div>
            </div>

            <div className={styles.barArea}>
              <div className={styles.barLabels}>
                <span>本周过点 / 周日~周四有效</span>
                <span>{gapText}</span>
              </div>
              <div
                className={styles.barTrack}
                role="img"
                aria-label={getBarAriaLabel(settlement)}
              >
                {totalLate > 0 ? (
                  <>
                    <span className={styles.barMoyu} style={{ width: moyuWidth }} />
                    <span className={styles.barOwen} style={{ width: owenWidth }} />
                  </>
                ) : (
                  <span className={styles.barEmpty} />
                )}
              </div>
              <div className={styles.barTicks} aria-hidden="true">
                {Array.from({ length: 12 }, (_, i) => (
                  <i key={i} />
                ))}
              </div>

              {tally.hasRecords && tally.pendingNights > 0 && (
                <p className={styles.pendingNote}>
                  还有 {tally.pendingNights} 夜只有一位交了凭证，先按已入账的算；补上后自动重算。
                </p>
              )}
              {!tally.hasRecords && (
                <p className={styles.pendingNote}>
                  {weekStatus === 'not_started'
                    ? '账本先空着——还没开账，不讨债；周日 18:00 开账后交了第一张凭证再算。'
                    : weekStatus === 'weekend_closed'
                      ? '这一周没人交凭证——空账不讨债，周日 18:00 开新一周再来。'
                      : '账本还空着。没有记录的时候不讨债，交了第一张凭证再算。'}
                </p>
              )}
              <p className={styles.weekNote}>
                周五晚、周六晚不计入本周过点；周五 18:00 封账，周日 18:00 自动开新周
              </p>
            </div>
          </div>

          <div className={styles.slipStage}>
            <div className={styles.slipFrame}>
              <aside className={styles.slip} data-testid="bill-slip">
                <div className={styles.slipHead}>
                  <span>RESULT</span>
                  <span>待结账单 / 第 {roundLabel} 周</span>
                </div>

                <div className={styles.slipMain}>
                  <div className={styles.slipMainText}>
                    <p className={styles.slipLabel}>
                      {settlement.hasRecords ? '本周买单人' : '本周状态'}
                    </p>
                    <p
                      className={`${styles.payerName} ${payerIsMoyu ? styles.payerMoyu : ''} ${payerIsOwen ? styles.payerOwen : ''} ${settlement.hasRecords ? '' : styles.payerEmpty}`}
                      data-testid="payer-name"
                    >
                      {copy.payerName}
                    </p>
                  </div>
                  {settlement.hasRecords && (
                    <span className={styles.stamp} aria-hidden="true">请客</span>
                  )}
                </div>

                <p className={styles.payerNote}>{copy.verdict}</p>

                <div className={styles.slipMeta}>
                  <span className={styles.slipMetaLabel}>夜猫鉴定</span>
                  <b className={styles.titleBadge}>{copy.title}</b>
                </div>

                <div className={styles.slipFoot}>
                  <span>{vm.canSubmit ? '照次数，不照嗓门' : vm.weekStatusLabel}</span>
                  {vm.canSubmit && (
                    <button
                      type="button"
                      className={styles.slipAction}
                      onClick={onRecord}
                      disabled={offline}
                    >
                      <IconCamera size={16} aria-hidden="true" />
                      <span>{offline ? '离线中 · 先看账' : '去交凭证 ▶'}</span>
                    </button>
                  )}
                  {showReportCta && onOpenReport && (
                    <button
                      type="button"
                      className={styles.slipReport}
                      data-testid="bill-report-cta"
                      onClick={() => onOpenReport(vm.activeRound.id)}
                    >
                      看周报 ▶
                    </button>
                  )}
                </div>
              </aside>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
