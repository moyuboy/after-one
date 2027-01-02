import { useState } from 'react';
import {
  PLAYER_META,
  formatRoundNumber,
  type LedgerData,
  type PlayerId,
} from '../../domain/model';
import { formatNumericDate, formatSubmittedAt } from '../../domain/night';
import {
  formatWeekRange,
  selectYearbook,
  type MealTicketView,
} from '../../application/funSelectors';
import type { ViewModel } from '../../application/selectors';
import type { LedgerStore } from '../../application/ledgerStore';
import { SheetHeader } from '../components/SheetHeader';
import { MealNoteEditor } from '../components/MealNoteEditor';
import { Sheet, useSheetClose } from './Sheet';
import ui from './Sheets.module.css';
import styles from './FunSheets.module.css';

export interface YearbookSheetProps {
  store: LedgerStore;
  data: LedgerData;
  vm: ViewModel;
  playerId: PlayerId;
  offline: boolean;
  onClose: () => void;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
}

export function YearbookSheet(props: YearbookSheetProps) {
  return (
    <Sheet onClose={props.onClose} labelledBy="yearbook-title" size="wide">
      <YearbookContent {...props} />
    </Sheet>
  );
}

function YearbookContent({
  store,
  data,
  vm,
  playerId,
  offline,
  onClose,
  onNotify,
}: YearbookSheetProps) {
  const close = useSheetClose(onClose);
  const [busyRoundId, setBusyRoundId] = useState<string | null>(null);
  const [redeemError, setRedeemError] = useState<string | null>(null);
  const book = selectYearbook(data);
  const unlockedCount = book.badges.filter((badge) => badge.unlocked).length;
  const hasHighlights = book.totalRecords > 0 && book.earliest !== null && book.latest !== null;

  /** 往期（已封存）任意可盖；当前周必须已到周末封账；开放中/未开账只能等封账。 */
  function isRedeemable(ticket: MealTicketView): boolean {
    return ticket.roundId !== vm.activeRound.id || vm.week.status === 'weekend_closed';
  }

  async function handleRedeem(ticket: MealTicketView) {
    if (busyRoundId !== null) return;
    setBusyRoundId(ticket.roundId);
    setRedeemError(null);
    try {
      const result = await store.redeemMeal(ticket.roundId);
      if (result.ok) {
        onNotify('饭票已兑现，这一顿画上句号。', 'success');
      } else {
        setRedeemError(result.error.message);
        onNotify(result.error.message, 'error');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : '盖戳失败，请稍后再试。';
      setRedeemError(message);
      onNotify(message, 'error');
    } finally {
      setBusyRoundId(null);
    }
  }

  return (
    <div className={styles.yearbook} data-testid="yearbook">
      <SheetHeader
        titleId="yearbook-title"
        closeLabel="关闭同桌年鉴"
        onClose={close}
        kicker="YEARBOOK · 同桌年鉴"
        title={
          <>
            把每一夜，翻成一本旧账。
            <span className="visuallyHidden">（同桌年鉴）</span>
          </>
        }
        sub="第一张凭证、没兑现的饭票，都夹在这里。"
      />
      {redeemError && (
        <p className={ui.formError} role="alert" data-testid="yearbook-redeem-error">
          {redeemError}
        </p>
      )}

      <section className={styles.ybSection} data-testid="yearbook-stats" aria-labelledby="yearbook-stats-heading">
        <div className={styles.sectionHead}>
          <h3 id="yearbook-stats-heading" className={styles.sectionTitle}>同桌档案</h3>
        </div>
        <div className={styles.statGrid}>
          <div className={styles.statCard}>
            <span className={styles.statLabel}>累计凭证</span>{' '}
            <strong className={styles.statValue}>{book.totalRecords} <small>张</small></strong>
          </div>
          <div className={styles.statCard}>
            <span className={styles.statLabel}>存档夜数</span>{' '}
            <strong className={styles.statValue}>{book.totalNights} <small>夜</small></strong>
          </div>
          <div className={styles.statCard}>
            <span className={styles.statLabel}>已走周数</span>{' '}
            <strong className={styles.statValue}>{book.totalRounds} <small>周</small></strong>{' '}
            <span className={styles.statSub}>已归档 {book.closedRounds} 周</span>
          </div>
          <div className={styles.statCard}>
            <span className={styles.statLabel}>累计过点</span>{' '}
            <strong className={styles.statValue}>{book.totalLate} <small>次</small></strong>
          </div>
        </div>

        {hasHighlights && book.earliest && book.latest && (
          <div className={styles.highlightStrip} data-testid="yearbook-highlights">
            <div className={styles.highlightRow}>
              <span className={styles.highlightLabel}>最早睡纪录</span>{' '}
              <span className={styles.highlightValue}>
                {PLAYER_META[book.earliest.playerId].name} · {book.earliest.clock} · {formatNumericDate(book.earliest.nightDate)}
              </span>
            </div>
            <div className={styles.highlightRow}>
              <span className={styles.highlightLabel}>最晚收工</span>{' '}
              <span className={styles.highlightValue}>
                {PLAYER_META[book.latest.playerId].name} · {book.latest.clock} · {formatNumericDate(book.latest.nightDate)}
              </span>
            </div>
            {book.decidedRounds > 0 && (
              <div className={styles.highlightRow}>
                <span className={styles.highlightLabel}>请客次数</span>{' '}
                <span className={styles.highlightValue}>
                  {PLAYER_META.moyu.name} {book.payerCounts.moyu} 次 · {PLAYER_META.owen.name} {book.payerCounts.owen} 次
                </span>
              </div>
            )}
          </div>
        )}
      </section>

      <section className={styles.ybSection} data-testid="yearbook-badges" aria-labelledby="yearbook-badges-heading">
        <div className={styles.sectionHead}>
          <h3 id="yearbook-badges-heading" className={styles.sectionTitle}>成就徽章墙</h3>
          <span className={styles.sectionNote}>已解锁 {unlockedCount} / {book.badges.length} 枚</span>
        </div>
        <div className={styles.badgeGrid}>
          {book.badges.map((badge) => (
            <article
              key={badge.id}
              className={`${styles.badgeCard}${badge.unlocked ? ` ${styles.badgeCardUnlocked}` : ''}`}
              data-testid={`yearbook-badge-${badge.id}`}
              data-unlocked={badge.unlocked ? 'true' : 'false'}
              aria-label={`${badge.name} · ${badge.unlocked ? '已解锁' : '未解锁'} · ${badge.condition}`}
            >
              <div className={styles.badgeTop}>
                <span className={styles.badgeGlyph} aria-hidden="true">{badge.glyph}</span>{' '}
                <span className={badge.unlocked ? styles.badgeStateOn : styles.badgeStateOff}>
                  {badge.unlocked ? '已解锁' : '未解锁'}
                </span>
              </div>{' '}
              <h4 className={styles.badgeName}>{badge.name}</h4>{' '}
              <p className={styles.badgeCondition}>{badge.condition}</p>{' '}
              <p className={styles.badgeProgress}>
                <span className={styles.badgeProgressMark} aria-hidden="true">
                  {badge.unlocked ? '◆' : '◇'}
                </span>{' '}
                <span>{badge.progressLabel}</span>
              </p>
            </article>
          ))}
        </div>
      </section>

      <section className={styles.ybSection} data-testid="yearbook-tickets" aria-labelledby="yearbook-tickets-heading">
        <div className={styles.sectionHead}>
          <h3 id="yearbook-tickets-heading" className={styles.sectionTitle}>饭票夹</h3>
          <span className={styles.sectionNote}>
            已兑现 {book.redeemedMealCount} 顿 · 待兑现 {book.pendingMealCount} 顿
          </span>
        </div>
        {offline && book.pendingMealCount > 0 && (
          <p className={styles.offlineNote}>当前离线：账本照常翻看，饭票等联网后再盖戳。</p>
        )}
        {book.tickets.length === 0 ? (
          <p className={styles.emptyNote}>
          还没有饭票。某一周交出第一张凭证后会生成一张，封账后可盖戳。
          </p>
        ) : (
          <ul className={styles.ticketList}>
            {book.tickets.map((ticket) => {
              const redeemed = ticket.redeemedAt !== null;
              const redeemable = isRedeemable(ticket);
              const payerName = ticket.payerId ? PLAYER_META[ticket.payerId].name : '还没开张';
              const redeemerName = ticket.redeemedBy ? PLAYER_META[ticket.redeemedBy].name : '同桌';
              const busy = busyRoundId === ticket.roundId;
              const range = formatWeekRange(ticket.startNight);
              return (
                <li
                  key={ticket.roundId}
                  className={`${styles.ticketCard}${redeemed ? ` ${styles.ticketCardDone}` : ''}`}
                  data-testid={`meal-ticket-${ticket.roundId}`}
                >
                  <div className={styles.ticketHead}>
                    <div className={styles.ticketRound}>
                      <strong>第 {formatRoundNumber(ticket.roundNumber)} 周</strong>
                      {' '}
                      {range ? <span className={styles.ticketRange}>{range}</span> : null}
                    </div>{' '}
                    <span className={redeemed ? styles.tagDone : styles.tagPending}>
                      {redeemed ? '已兑现' : '待兑现'}
                    </span>
                  </div>{' '}
                  <div className={styles.ticketBody}>
                    <p className={styles.ticketMeal}>
                      <strong>{payerName}</strong> 请客
                    </p>{' '}
                    <p className={styles.ticketLate}>过点 {ticket.totalLate} 次</p>
                  </div>{' '}
                  {redeemed && ticket.redeemedAt ? (
                    <>
                      <p className={styles.ticketStatus}>
                        {formatSubmittedAt(ticket.redeemedAt)} · {redeemerName} 盖戳
                      </p>
                      {/* 饭票夹里每张已兑现的票都能补记/修改；归档周同样可改，旧票没有字段时显示空提示。 */}
                      <MealNoteEditor
                        roundId={ticket.roundId}
                        restaurant={ticket.restaurant}
                        dinedAt={ticket.dinedAt}
                        offline={offline}
                        store={store}
                        onNotify={onNotify}
                        surface="theme"
                        testIdPrefix="meal-note"
                      />
                    </>
                  ) : redeemable && offline ? (
                    <>
                      <button
                        type="button"
                        className={`btn btn--primary ${styles.redeemBtn}`}
                        data-testid={`redeem-meal-${ticket.roundId}`}
                        disabled
                      >
                        已请了，盖戳
                      </button>
                      <p className={styles.ticketHint}>离线中，联网后才能盖戳。</p>
                    </>
                  ) : redeemable ? (
                    <button
                      type="button"
                      className={`btn btn--primary ${styles.redeemBtn}`}
                      data-testid={`redeem-meal-${ticket.roundId}`}
                      disabled={busyRoundId !== null}
                      onClick={() => void handleRedeem(ticket)}
                    >
                      {busy ? '盖戳中…' : '已请了，盖戳'}
                    </button>
                  ) : (
                    <p className={styles.ticketLocked}>
                      <span className={styles.ticketLockedTag}>封账后可兑现</span>{' '}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <p className={styles.yearbookFoot}>
          {PLAYER_META[playerId].name} 正在翻这本旧账
      </p>

      <div className={styles.yearbookActions}>
        <button
          type="button"
          className={`btn btn--primary ${styles.actionBtn}`}
          data-testid="yearbook-close"
          onClick={close}
        >
          合上年鉴
        </button>
      </div>
    </div>
  );
}
