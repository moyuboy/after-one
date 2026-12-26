import { useEffect, useRef, useState } from 'react';
import {
  PLAYER_META,
  PLAYERS,
  formatRoundNumber,
  getRound,
  type LedgerData,
  type PlayerId,
} from '../../domain/model';
import { formatNumericDate, sleepClockParts, weekdayLabel } from '../../domain/night';
import { LATE_OFFSET_MINUTES, minutesIntoNight } from '../../domain/rules';
import {
  dishChoice,
  goalChoice,
  stickerChoice,
  type StickerTone,
} from '../../domain/play';
import { settle } from '../../domain/settlement';
import { tallyRound } from '../../domain/tally';
import { getBillCopy } from '../../application/billPresentation';
import {
  evaluatePredictions,
  formatGoalStatus,
  formatWeekRange,
  goalOutcomeLabel,
  recordsForRound,
  selectGoalProgress,
  selectPayerStreak,
  selectRoundNights,
  selectWeeklyAwards,
  type ClosestPick,
} from '../../application/funSelectors';
import type { ViewModel } from '../../application/selectors';
import { copyText } from '../../lib/clipboard';
import { IconCheck, IconClose, IconCopy } from '../components/Icons';
import { Sheet, useSheetClose } from './Sheet';
import ui from './Sheets.module.css';
import styles from './FunSheets.module.css';

export interface WeeklyReportSheetProps {
  data: LedgerData;
  vm: ViewModel;
  roundId: string;
  onClose: () => void;
  onNotify?: (message: string, tone?: 'success' | 'error') => void;
}

const STICKER_TONE_CLASS: Record<StickerTone, string> = {
  green: styles.stickerGreen,
  yellow: styles.stickerYellow,
  blue: styles.stickerBlue,
  pink: styles.stickerPink,
  orange: styles.stickerOrange,
  purple: styles.stickerPurple,
};

function closestNote(closest: ClosestPick): string {
  if (closest.diffMinutes === 0) return '刚好 01:00 压线';
  return closest.late
    ? `过线 ${closest.diffMinutes} 分钟`
    : `离过线只差 ${closest.diffMinutes} 分钟`;
}

function predictionOutcomeLabel(pick: PlayerId | null, hit: boolean | null): string {
  if (pick === null) return '没押';
  if (hit === null) return '空账流局';
  return hit ? '猜中' : '没猜中';
}

/** 纯函数、确定性的像素评语：同一周数据永远得到同一句。 */
function buildWeeklyComment(input: {
  hasRecords: boolean;
  perfect: boolean;
  tie: boolean;
  gap: number;
  payerName: string;
  closestDiffMinutes: number | null;
}): string {
  if (!input.hasRecords) return '这周没人开张，饭票先欠着，下周再战。';
  if (input.perfect) return '五夜全勤、十张凭证，这周你俩谁也没偷懒。';
  if (input.tie) return '过点打平，老规矩出手，这顿摸鱼请。';
  if (input.gap >= 3) return `差距不小，这顿 ${input.payerName} 请得一点不冤。`;
  if (input.closestDiffMinutes === 0) return '有人刚好卡在 01:00，把打烊线走成了平衡木。';
  return '有来有回，账单已经定格，下一周继续。';
}

export function WeeklyReportSheet(props: WeeklyReportSheetProps) {
  return (
    <Sheet onClose={props.onClose} labelledBy="weekly-report-title" size="wide">
      <WeeklyReportContent {...props} />
    </Sheet>
  );
}

function WeeklyReportContent({ data, vm, roundId, onClose, onNotify }: WeeklyReportSheetProps) {
  const close = useSheetClose(onClose);
  const [copied, setCopied] = useState(false);
  const [textOpen, setTextOpen] = useState(false);
  const resetTimer = useRef<number | null>(null);
  const textDetailsRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    return () => {
      if (resetTimer.current !== null) window.clearTimeout(resetTimer.current);
    };
  }, []);

  const round = getRound(data, roundId);
  if (!round) {
    return (
      <>
        <div className={ui.sheetHeader}>
          <div>
            <p className={`kicker ${ui.kicker}`}>WEEKLY REPORT / 本周周报</p>
            <h2 id="weekly-report-title" className={ui.sheetTitle}>这周的战报找不到了</h2>
            <p className={ui.sheetSub}>账本里没有这一周的记录，可能换了新的一本。</p>
          </div>
          <button type="button" className="iconBtn" aria-label="关闭周报" onClick={close}>
            <IconClose size={20} />
          </button>
        </div>
        <div className={styles.report} data-testid="weekly-report">
          <p className={styles.missingNote}>这周的战报找不到了，合上抽屉，回账本再看看别的周。</p>
          <div className={styles.missingActions}>
            <button
              type="button"
              className={`btn btn--primary ${styles.actionBtn}`}
              data-testid="weekly-report-close"
              onClick={close}
            >
              合上，周末愉快
            </button>
          </div>
        </div>
      </>
    );
  }

  const numberLabel = formatRoundNumber(round.number);
  const range = formatWeekRange(round.startNight);
  const archived = round.id !== vm.activeRound.id;
  const activeStatus = vm.week.status;
  const final = archived || activeStatus === 'weekend_closed';
  const statusForCopy = archived ? 'weekend_closed' : activeStatus;

  const records = recordsForRound(data, round);
  const tally = tallyRound({ ...data, records }, round.id);
  const settlement = settle(tally.late, tally.hasRecords);
  const copy = getBillCopy(settlement, statusForCopy);
  const awards = selectWeeklyAwards(data, round);
  const nights = selectRoundNights(data, round);
  const streak = selectPayerStreak(data, roundId);
  const preds = evaluatePredictions(round, settlement.hasRecords ? settlement.payer : null);
  const play = round.play;
  const menu = play?.menu ?? null;
  const dish = menu ? dishChoice(menu.dish) : undefined;
  const menuPickerName = menu ? PLAYER_META[menu.pickedBy]?.name ?? '有人' : '';

  const stickerRows = PLAYERS.flatMap((playerId) => {
    const choice = stickerChoice(play?.stickers?.[playerId]);
    return choice ? [{ playerId, choice }] : [];
  });

  const goalRows = PLAYERS.flatMap((playerId) => {
    const goalId = play?.goals?.[playerId];
    if (!goalId) return [];
    const goal = goalChoice(goalId);
    if (!goal) return [];
    return [{
      playerId,
      goal,
      progress: selectGoalProgress(data, round, playerId, goalId, final),
    }];
  });

  const predictedPlayers = PLAYERS.filter((playerId) => preds[playerId].pick !== null);
  const closest = awards.closest;
  const comment = buildWeeklyComment({
    hasRecords: settlement.hasRecords,
    perfect: awards.perfect,
    tie: settlement.tie,
    gap: settlement.gap,
    payerName: copy.payerName,
    closestDiffMinutes: closest ? closest.diffMinutes : null,
  });
  const tallySummary = `已入账 ${tally.recordedNights} / 5 夜 · 过点共 ${tally.totalLate} 次`;

  const streakText = streak
    ? streak.weeks <= 1
      ? `${PLAYER_META[streak.playerId].name} 这一周请客`
      : `${PLAYER_META[streak.playerId].name}已连续 ${streak.weeks} 周请客`
    : '';

  // —— 战报文字：复制按钮与 <pre> 共用同一份纯文本 ——
  let predictionText: string;
  if (!final) {
    predictionText = '周末封账后揭晓（已押的人已封票）';
  } else if (predictedPlayers.length === 0) {
    predictionText = '这周没人押注';
  } else {
    predictionText = PLAYERS.map((playerId) => {
      const { pick, hit } = preds[playerId];
      if (!pick) return `${PLAYER_META[playerId].name} 没押`;
      return `${PLAYER_META[playerId].name} 押 ${PLAYER_META[pick].name} · ${predictionOutcomeLabel(pick, hit)}`;
    }).join('；');
  }

  const menuText = dish && menu
    ? `本周菜单：${dish.name}（${menuPickerName} 摇出）`
    : '这周没摇菜单';

  const stickersText = stickerRows.length > 0
    ? stickerRows.map(({ playerId, choice }) => `${PLAYER_META[playerId].name} 贴「${choice.text}」`).join('；')
    : '这周没贴贴纸';

  const goalsText = goalRows.length > 0
    ? goalRows.map(({ playerId, goal, progress }) =>
        `${PLAYER_META[playerId].name}：${goal.name} → ${formatGoalStatus(progress)}`,
      ).join('；')
    : '这周没人定早睡契约';

  const awardLines: string[] = [];
  if (!awards.hasRecords) {
    awardLines.push('这一周没有凭证入账，本周之最空缺。');
  } else {
    if (awards.earliest) {
      awardLines.push(`最早睡：${PLAYER_META[awards.earliest.playerId].name} ${awards.earliest.clock}（${formatNumericDate(awards.earliest.nightDate)}）`);
    }
    if (awards.latest) {
      awardLines.push(`最晚睡：${PLAYER_META[awards.latest.playerId].name} ${awards.latest.clock}（${formatNumericDate(awards.latest.nightDate)}）`);
    }
    if (closest) {
      awardLines.push(`最惊险：${PLAYER_META[closest.playerId].name} ${closest.clock}（${closestNote(closest)}）`);
    }
    if (awards.steadiest.length > 0) {
      const names = awards.steadiest.map((item) => PLAYER_META[item.playerId].name).join('、');
      awardLines.push(`最稳：${names}（${awards.steadiest[0].onTimeNights} 夜准点）`);
    } else {
      awardLines.push('最稳：暂无准点夜');
    }
    if (awards.perfect) awardLines.push('全勤搭子 · 10 / 10 张');
  }

  const nightLines = nights.map((night) => {
    const dateLabel = `${formatNumericDate(night.nightDate)} ${weekdayLabel(night.nightDate)}`;
    const parts = PLAYERS.map((playerId) => {
      const record = night.records[playerId];
      if (!record) return `${PLAYER_META[playerId].name} 未交`;
      const clock = sleepClockParts(record.sleptAt);
      const late = minutesIntoNight(record.sleptAt) > LATE_OFFSET_MINUTES;
      return `${PLAYER_META[playerId].name} ${clock.nextDay ? '次日 ' : ''}${clock.clock} ${late ? '过点' : '准点'}`;
    });
    return `${dateLabel}｜${parts.join('｜')}`;
  });

  const reportLines: string[] = [
    `第 ${numberLabel} 周 · 本周战报${range ? `（${range}）` : ''}`,
    '',
    '【本周账单】',
  ];
  if (settlement.hasRecords) {
    reportLines.push(`本周买单人：${copy.payerName}（请客）`);
    reportLines.push(`过点比分：摸鱼 ${tally.late.moyu} : ${tally.late.owen} Owen${settlement.tie ? '（平局）' : ''}`);
    reportLines.push(copy.verdict);
    if (streakText) reportLines.push(streakText);
    if (awards.perfect) reportLines.push('全勤搭子 · 10 / 10 张');
  } else {
    reportLines.push(copy.payerName);
    reportLines.push(copy.verdict);
  }
  reportLines.push('');
  reportLines.push('【5 夜时间轴】');
  reportLines.push(...nightLines);
  reportLines.push(tallySummary);
  reportLines.push('');
  reportLines.push('【本周之最】');
  reportLines.push(...awardLines);
  reportLines.push('');
  reportLines.push('【本周支线回放】');
  reportLines.push(`预言：${predictionText}`);
  reportLines.push(`菜单：${menuText}`);
  reportLines.push(`贴纸：${stickersText}`);
  reportLines.push(`早睡契约：${goalsText}`);
  reportLines.push('');
  reportLines.push(`【本周评语】${comment}`);
  const reportText = reportLines.join('\n');

  async function handleCopy() {
    let ok = false;
    try {
      ok = await copyText(reportText);
    } catch {
      ok = false;
    }
    if (ok) {
      setCopied(true);
      onNotify?.('本周周报已复制，可以发给同桌了。');
      if (resetTimer.current !== null) window.clearTimeout(resetTimer.current);
      resetTimer.current = window.setTimeout(() => setCopied(false), 2400);
      return;
    }
    setTextOpen(true);
    if (textDetailsRef.current) textDetailsRef.current.open = true;
    onNotify?.('浏览器不让自动复制，请手动选中下面的战报文字复制。', 'error');
  }

  return (
    <div className={styles.report} data-testid="weekly-report">
      <div className={ui.sheetHeader}>
        <div>
          <p className={`kicker ${ui.kicker}`}>
            WEEKLY REPORT · 第 {numberLabel} 周{range ? ` · ${range}` : ''}
          </p>
          <h2 id="weekly-report-title" className={ui.sheetTitle}>
            第 {numberLabel} 周 · 打烊结算
            <span className="visuallyHidden">（本周周报）</span>
          </h2>
          <p className={ui.sheetSub}>
            {!final
              ? '比赛进行中 · 封账后定稿'
              : archived
                ? '封存周报 · 只读回看'
                : '本周已封账 · 周末休息'}
          </p>
        </div>
        <button type="button" className="iconBtn" aria-label="关闭周报" onClick={close}>
          <IconClose size={20} />
        </button>
      </div>

      <section className={styles.resultCard} data-testid="weekly-report-result" aria-labelledby="weekly-result-heading">
        <div className={styles.resultTop}>
          <h3 id="weekly-result-heading" className={styles.resultLabel}>
            {settlement.hasRecords ? '本周买单人' : '本周账单'}
          </h3>{' '}
          <span className={styles.resultSerial} aria-hidden="true">
            NO.{numberLabel} · {settlement.hasRecords ? 'WEEKLY BILL' : 'BLANK'}
          </span>
        </div>
        <div className={styles.resultMain}>
          <div className={styles.payerBlock}>
            <strong className={styles.resultPayer}>{copy.payerName}</strong>{' '}
            {settlement.hasRecords && <span className={styles.payStamp}>请客</span>}
          </div>
        </div>
        {settlement.hasRecords && (
          <>
            <div className={styles.scoreRow} role="group" aria-label={`过点比分：摸鱼 ${tally.late.moyu}，Owen ${tally.late.owen}`}>
              <span className={styles.scorePlayer}>摸鱼</span>{' '}
              <strong className={styles.scoreNum}>{tally.late.moyu}</strong>{' '}
              <span className={styles.scoreColon}>:</span>{' '}
              <strong className={styles.scoreNum}>{tally.late.owen}</strong>{' '}
              <span className={styles.scorePlayer}>Owen</span>
            </div>
            <p className={styles.scoreCaption}>过点比分 · 01:00 后入睡算过点</p>
          </>
        )}
        <div className={styles.resultBody}>
          {settlement.hasRecords && (
            <span className={styles.tieChip}>
              {settlement.tie ? '平局 · 老规矩归摸鱼' : `过点差 ${settlement.gap} 次 · 多的人请客`}
            </span>
          )}{' '}
          <p className={styles.resultVerdict}>{copy.verdict}</p>
          {' '}
          {settlement.hasRecords && streakText && (
            <p className={styles.streakNote}>{streakText}</p>
          )}
        </div>
      </section>

      <section className={styles.section} data-testid="weekly-report-awards" aria-labelledby="weekly-awards-heading">
        <div className={styles.sectionHead}>
          <h3 id="weekly-awards-heading" className={styles.sectionTitle}>本周之最</h3>
          <span className={styles.sectionNote}>WEEKLY PICKS</span>
        </div>
        {!awards.hasRecords ? (
          <p className={styles.emptyNote}>这一周没有凭证入账，本周之最空缺。</p>
        ) : (
          <>
            <div className={styles.awardGrid}>
              {awards.earliest && (
                <div className={styles.awardCard}>
                  <span className={styles.awardLabel}>最早睡</span>{' '}
                  <strong className={styles.awardWho}>{PLAYER_META[awards.earliest.playerId].name}</strong>{' '}
                  <span className={styles.awardClock}>{awards.earliest.clock}</span>{' '}
                  <span className={styles.awardSub}>{formatNumericDate(awards.earliest.nightDate)} 夜</span>
                </div>
              )}
              {awards.latest && (
                <div className={styles.awardCard}>
                  <span className={styles.awardLabel}>最晚睡</span>{' '}
                  <strong className={styles.awardWho}>{PLAYER_META[awards.latest.playerId].name}</strong>{' '}
                  <span className={styles.awardClock}>{awards.latest.clock}</span>{' '}
                  <span className={styles.awardSub}>{formatNumericDate(awards.latest.nightDate)} 夜</span>
                </div>
              )}
              {closest && (
                <div className={styles.awardCard}>
                  <span className={styles.awardLabel}>最惊险</span>{' '}
                  <strong className={styles.awardWho}>{PLAYER_META[closest.playerId].name}</strong>{' '}
                  <span className={styles.awardClock}>{closest.clock}</span>{' '}
                  <span className={styles.awardSub}>{closestNote(closest)}</span>
                </div>
              )}
              <div className={styles.awardCard}>
                <span className={styles.awardLabel}>最稳</span>{' '}
                {awards.steadiest.length > 0 ? (
                  <>
                    <strong className={styles.awardWho}>
                      {awards.steadiest.map((item) => PLAYER_META[item.playerId].name).join('、')}
                    </strong>{' '}
                    <span className={styles.awardClock}>
                      （{awards.steadiest[0].onTimeNights} 夜准点）
                    </span>{' '}
                    <span className={styles.awardSub}>准点夜数最多</span>
                  </>
                ) : (
                  <span className={styles.awardSub}>这一周没有准点夜</span>
                )}
              </div>
            </div>
            {awards.perfect && (
              <p className={styles.perfectBadge}>
                <span className={styles.perfectGlyph} aria-hidden="true">5×2</span>{' '}
                全勤搭子 · 10 / 10 张
              </p>
            )}
          </>
        )}
      </section>

      <section className={styles.section} data-testid="weekly-report-nights" aria-labelledby="weekly-nights-heading">
        <div className={styles.sectionHead}>
          <h3 id="weekly-nights-heading" className={styles.sectionTitle}>5 夜时间轴</h3>
          <span className={styles.sectionNote}>{tallySummary}</span>
        </div>
        <ol className={styles.nightList}>
          {nights.map((night) => (
            <li key={night.nightDate} className={styles.nightRow}>
              <div className={styles.nightDate}>
                <strong>{formatNumericDate(night.nightDate)}</strong>{' '}
                <span>{weekdayLabel(night.nightDate)}</span>
              </div>{' '}
              {PLAYERS.map((playerId) => {
                const record = night.records[playerId];
                const name = PLAYER_META[playerId].name;
                if (!record) {
                  return (
                    <div key={playerId} className={`${styles.nightPlayer} ${styles.nightPlayerMissing}`}>
                      <div className={styles.nightPlayerHead}>
                        <span className={styles.nightName}>{name}</span>{' '}
                        <span className={styles.tagMissing}>未交</span>
                      </div>{' '}
                      <span className={styles.nightClockMiss} aria-hidden="true">—</span>
                    </div>
                  );
                }
                const clock = sleepClockParts(record.sleptAt);
                const late = minutesIntoNight(record.sleptAt) > LATE_OFFSET_MINUTES;
                return (
                  <div key={playerId} className={styles.nightPlayer}>
                    <div className={styles.nightPlayerHead}>
                      <span className={styles.nightName}>{name}</span>{' '}
                      <span className={late ? styles.tagLate : styles.tagCalm}>{late ? '过点' : '准点'}</span>
                    </div>{' '}
                    <strong className={styles.nightClock}>
                      {clock.nextDay ? '次日 ' : ''}{clock.clock}
                    </strong>
                  </div>
                );
              })}
            </li>
          ))}
        </ol>
      </section>

      <section className={styles.section} data-testid="weekly-report-play" aria-labelledby="weekly-play-heading">
        <div className={styles.sectionHead}>
          <h3 id="weekly-play-heading" className={styles.sectionTitle}>本周支线回放</h3>
          <span className={styles.sectionNote}>SIDE QUESTS</span>
        </div>
        <div className={styles.playGrid}>
          <div className={styles.playBlock}>
            <h4 className={styles.playTitle}>预言</h4>
            {!final ? (
              <p className={styles.playText}>周末封账后揭晓（已押的人已封票）</p>
            ) : predictedPlayers.length === 0 ? (
              <p className={styles.playText}>这周没人押注</p>
            ) : (
              <ul className={styles.playList}>
                {PLAYERS.map((playerId) => {
                  const { pick, hit } = preds[playerId];
                  return (
                    <li key={playerId} className={styles.predRow}>
                      <span className={styles.playWho}>{PLAYER_META[playerId].name}</span>{' '}
                      {pick ? (
                        <>
                          <span className={styles.predPick}>押 {PLAYER_META[pick].name}</span>{' '}
                          <span
                            className={
                              hit === true
                                ? styles.tagCalm
                                : hit === false
                                  ? styles.tagLate
                                  : styles.tagNeutral
                            }
                          >
                            {predictionOutcomeLabel(pick, hit)}
                          </span>
                        </>
                      ) : (
                        <span className={styles.predPick}>没押</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className={styles.playBlock}>
            <h4 className={styles.playTitle}>菜单</h4>
            {dish && menu ? (
              <>
                <p className={styles.playLead}>本周菜单：{dish.name}</p>
                <p className={styles.playSub}>{menuPickerName} 摇出</p>
              </>
            ) : (
              <p className={styles.playText}>这周没摇菜单</p>
            )}
          </div>

          <div className={styles.playBlock}>
            <h4 className={styles.playTitle}>贴纸</h4>
            {stickerRows.length === 0 ? (
              <p className={styles.playText}>这周没贴贴纸</p>
            ) : (
              <ul className={styles.stickerList}>
                {stickerRows.map(({ playerId, choice }) => (
                  <li
                    key={playerId}
                    className={`${styles.stickerChip} ${STICKER_TONE_CLASS[choice.tone]}`}
                  >
                    <span className={styles.stickerWho}>{PLAYER_META[playerId].name}</span>{' '}
                    <span>{choice.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className={styles.playBlock}>
            <h4 className={styles.playTitle}>早睡契约</h4>
            {goalRows.length === 0 ? (
              <p className={styles.playText}>这周没人定早睡契约</p>
            ) : (
              <ul className={styles.goalList}>
                {goalRows.map(({ playerId, goal, progress }) => (
                  <li key={playerId} className={styles.goalRow}>
                    <div className={styles.goalHead}>
                      <span className={styles.playWho}>{PLAYER_META[playerId].name}：</span>
                      <span className={styles.goalName}>{goal.name}</span>{' '}
                      <span
                        className={
                          progress.met
                            ? styles.tagDone
                            : progress.status === 'broken' || progress.status === 'missed'
                              ? styles.tagMissed
                              : styles.tagPending
                        }
                      >
                        → {goalOutcomeLabel(progress)}
                      </span>
                    </div>{' '}
                    {goalOutcomeLabel(progress) !== progress.progressLabel && (
                      <span className={styles.goalProgress}>{progress.progressLabel}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      <section className={styles.commentCard} aria-label="本周像素评语">
        <p className={styles.commentLabel}>像素评语</p>
        <p className={styles.commentText} data-testid="weekly-report-comment">{comment}</p>
      </section>

      <details
        ref={textDetailsRef}
        className={styles.textDetails}
        onToggle={(event) => setTextOpen(event.currentTarget.open)}
      >
        <summary className={styles.textSummary}>
          <span>{textOpen ? '收起战报文字' : '查看战报文字（可手动复制）'}</span>
          <span className={styles.summaryArrow} aria-hidden="true">{textOpen ? '▲' : '▼'}</span>
        </summary>
        <pre data-testid="weekly-report-text" className={styles.reportText}>{reportText}</pre>
      </details>

      <div className={styles.reportActions}>
        <button
          type="button"
          className={`btn ${styles.actionBtn}`}
          data-testid="weekly-report-copy"
          onClick={() => void handleCopy()}
        >
          {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
          {copied ? '已复制 ✓' : '复制本周战报'}
        </button>
        <button
          type="button"
          className={`btn btn--primary ${styles.actionBtn}`}
          data-testid="weekly-report-close"
          onClick={close}
        >
          合上，周末愉快
        </button>
      </div>
    </div>
  );
}
