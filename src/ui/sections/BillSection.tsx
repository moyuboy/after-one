import {
  formatRoundNumber,
} from '../../domain/model';
import type { ViewModel } from '../../application/selectors';
import { getBarAriaLabel, getBillCopy, getGapLabel } from '../../application/billPresentation';
import styles from './BillSection.module.css';

interface BillSectionProps {
  vm: ViewModel;
  offline: boolean;
  onRecord: () => void;
}

export function BillSection({ vm, offline, onRecord }: BillSectionProps) {
  const { settlement, tally, activeRound } = vm;
  const copy = getBillCopy(settlement);
  const totalLate = tally.totalLate;
  const moyuWidth = totalLate > 0 ? `${(tally.late.moyu / totalLate) * 100}%` : '0%';
  const owenWidth = totalLate > 0 ? `${(tally.late.owen / totalLate) * 100}%` : '0%';
  const roundLabel = formatRoundNumber(activeRound.number);
  const payerIsMoyu = copy.payerId === 'moyu';
  const payerIsOwen = copy.payerId === 'owen';
  const gapText = getGapLabel(settlement);

  return (
    <section className={styles.bill} id="bill" aria-labelledby="bill-title">
      <div className="container">
        <header className={styles.head}>
          <div>
            <p className="kicker kicker--light">THE BILL / 本轮对账单</p>
            <h2 id="bill-title" className={`sectionTitle ${styles.title}`}>这顿，归谁请？</h2>
          </div>
          <p className={styles.meta}>
            第 {roundLabel} 局 · 已交 {tally.recordedNights} 夜 · 过点共 {totalLate} 次
          </p>
        </header>

        <div className={styles.grid}>
          <div
            className={styles.scoreBoard}
            aria-label={`本轮过点次数：摸鱼 ${tally.late.moyu} 次，Owen ${tally.late.owen} 次。${copy.payerId ? `当前买单人：${copy.payerName}。` : '账本还没开张。'}`}
          >
            <div className={styles.scoreRow}>
              <div className={`${styles.playerCell} ${styles.playerMoyu}`}>
                <div className={styles.playerHead}>
                  <i className={`${styles.personDot} ${styles.dotMoyu}`} aria-hidden="true" />
                  <span>摸鱼</span>
                  <small>MOYU</small>
                </div>
                <div className={styles.scoreFigure}>
                  <strong className={styles.scoreNumber} data-testid="score-moyu">
                    {tally.late.moyu}
                  </strong>
                  <span className={styles.scoreUnit}>次</span>
                </div>
                <span className={styles.scoreLabel}>1 点后入睡次数</span>
                <span className={`${styles.payerTag} ${payerIsMoyu ? '' : styles.payerTagHidden}`} aria-hidden={!payerIsMoyu}>
                  {settlement.hasRecords && payerIsMoyu ? '这顿他请' : '暂时安全'}
                </span>
              </div>

              <span className={styles.vs} aria-hidden="true">比</span>

              <div className={`${styles.playerCell} ${styles.playerCellRight} ${styles.playerOwen}`}>
                <div className={styles.playerHead}>
                  <i className={`${styles.personDot} ${styles.dotOwen}`} aria-hidden="true" />
                  <span>Owen</span>
                  <small>OWEN</small>
                </div>
                <div className={styles.scoreFigure}>
                  <strong className={styles.scoreNumber} data-testid="score-owen">
                    {tally.late.owen}
                  </strong>
                  <span className={styles.scoreUnit}>次</span>
                </div>
                <span className={styles.scoreLabel}>1 点后入睡次数</span>
                <span className={`${styles.payerTag} ${payerIsOwen ? '' : styles.payerTagHidden}`} aria-hidden={!payerIsOwen}>
                  {settlement.hasRecords && payerIsOwen ? '这顿他请' : '暂时安全'}
                </span>
              </div>
            </div>

            <div className={styles.barArea}>
              <div className={styles.barLabels}>
                <span>晚睡次数 / 越多越该买单</span>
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
                    <i className={styles.barMid} aria-hidden="true" />
                  </>
                ) : (
                  <span className={styles.barEmpty} />
                )}
              </div>

              {tally.hasRecords && tally.pendingNights > 0 && (
                <p className={styles.pendingNote}>
                  还有 {tally.pendingNights} 夜只有一位交了凭证，先按已入账的算；补上后自动重算。
                </p>
              )}
              {!tally.hasRecords && (
                <p className={styles.pendingNote}>账本还空着。没有记录的时候不讨债，交了第一张凭证再算。</p>
              )}
            </div>
          </div>

          <div className={styles.slipStage}>
            <div className={styles.slipFrame}>
              <aside className={styles.slip} data-testid="bill-slip">
                <div className={styles.slipHead}>
                  <span>TO BE SETTLED</span>
                  <span>待结账单 / 第 {roundLabel} 局</span>
                </div>

                <p className={styles.slipLabel}>{settlement.hasRecords ? '本局买单人' : '本局状态'}</p>
                <p
                  className={`${styles.payerName} ${payerIsMoyu ? styles.payerMoyu : ''} ${payerIsOwen ? styles.payerOwen : ''} ${settlement.hasRecords ? '' : styles.payerEmpty}`}
                  data-testid="payer-name"
                >
                  {copy.payerName}
                </p>
                <p className={styles.payerNote}>{copy.verdict}</p>

                <div className={styles.slipMeta}>
                  <span>夜猫鉴定</span>
                  <b>{copy.title}</b>
                </div>

                {settlement.hasRecords && (
                  <span className={styles.stamp} aria-hidden="true">请客</span>
                )}

                <div className={`ruleDotted ${styles.slipRule}`} />
                <div className={styles.slipFoot}>
                  <span>照次数，不照嗓门</span>
                  <button type="button" className={styles.slipAction} onClick={onRecord} disabled={offline}>
                    {offline ? '离线中 · 先看账' : '去交凭证 →'}
                  </button>
                </div>
              </aside>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
