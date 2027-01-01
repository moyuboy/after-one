import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import {
  PLAYER_META,
  PLAYERS,
  formatRoundNumber,
  type LedgerData,
  type PlayerId,
} from '../../domain/model';
import { formatNumericDate, formatSubmittedAt } from '../../domain/night';
import {
  DISH_CHOICES,
  GOAL_CHOICES,
  STICKER_CHOICES,
  dishChoice,
  goalChoice,
  stickerChoice,
  type DishId,
  type GoalId,
  type StickerId,
  type StickerTone,
} from '../../domain/play';
import {
  evaluatePredictions,
  formatGoalStatus,
  selectGoalProgress,
  selectWeeklyAwards,
  type GoalProgress,
} from '../../application/funSelectors';
import type { ViewModel } from '../../application/selectors';
import type { LedgerStore } from '../../application/ledgerStore';
import type { Result } from '../../application/ports';
import { MealNoteEditor } from '../components/MealNoteEditor';
import styles from './PlaySection.module.css';

export interface PlaySectionProps {
  store: LedgerStore;
  vm: ViewModel;
  data: LedgerData;
  playerId: PlayerId;
  offline: boolean;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
  onOpenReport: (roundId: string) => void;
  onOpenYearbook: () => void;
}

type ThreeReels = readonly [DishId, DishId, DishId];

/** 每个贴纸 tone 对应的浅底深字 / 深底亮字配色（定义在 PlaySection.module.css）。 */
const TONE_CLASS: Record<StickerTone, string> = {
  green: styles.toneGreen,
  yellow: styles.toneYellow,
  blue: styles.toneBlue,
  pink: styles.tonePink,
  orange: styles.toneOrange,
  purple: styles.tonePurple,
};

const OFFLINE_TITLE = '离线中，先联网再说';

/** at least one random dish; used for both the reels and the final result. */
function randomDish(): DishId {
  return DISH_CHOICES[Math.floor(Math.random() * DISH_CHOICES.length)].id;
}

function rollThree(): ThreeReels {
  return [randomDish(), randomDish(), randomDish()];
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function predictionToast(pick: PlayerId): string {
  if (pick === 'owen') return '预言已封票：你押了 Owen 请客，周末封账揭晓。';
  return '预言已封票：你押了摸鱼请客，周末封账揭晓。';
}

function closestNote(closest: { late: boolean; diffMinutes: number }): string {
  if (closest.diffMinutes === 0) return '刚好 01:00 压线';
  if (closest.late) return `过线 ${closest.diffMinutes} 分钟`;
  return `离过线只差 ${closest.diffMinutes} 分钟`;
}

function goalStatusClass(progress: GoalProgress): string {
  if (progress.status === 'done') return progress.ended ? styles.goalGold : styles.goalCalm;
  switch (progress.status) {
    case 'broken':
      return styles.goalDanger;
    case 'missed':
      return styles.goalMissed;
    case 'on-track':
      return styles.goalTrack;
    default:
      return styles.goalPending;
  }
}

/**
 * 同桌活动室（支线任务）：本周之最 / 本周预言家 / 本周贴纸 / 早睡契约 / 开饭事务所。
 * 这里只读写 round.play（可选字段），不改过点次数，也不换买单人；
 * 所有写入都走 store 的 CAS 方法，成功后由新快照驱动重渲染，本地只维护 busy 与滚轮动画。
 */
export function PlaySection({
  store,
  vm,
  data,
  playerId,
  offline,
  onNotify,
  onOpenReport,
  onOpenYearbook,
}: PlaySectionProps): JSX.Element {
  const weekStatus = vm.week.status;
  const round = vm.activeRound;
  const roundLabel = formatRoundNumber(round.number);
  const play = round.play;
  const hasRecords = vm.settlement.hasRecords;
  const ended = weekStatus !== 'open';
  const isOpen = weekStatus === 'open';
  const revealed = weekStatus === 'weekend_closed';

  const payerId = hasRecords ? vm.settlement.payer : null;
  const payerName = payerId ? PLAYER_META[payerId].name : '';
  const awards = selectWeeklyAwards(data, round);
  const outcomes = evaluatePredictions(round, payerId);

  const predictions = play?.predictions;
  const stickers = play?.stickers;
  const goals = play?.goals;
  const ownPick = predictions?.[playerId] ?? null;
  const myStickerId = stickers?.[playerId];
  const myGoalId = goals?.[playerId] ?? null;
  const meal = play?.meal ?? null;
  const menu = play?.menu ?? null;
  const currentDish = dishChoice(menu?.dish);
  const menuReady = revealed && hasRecords;

  const reportReady = revealed || vm.tally.hasRecords;
  const reportInProgress = isOpen && vm.tally.hasRecords;
  const reportTitle = reportReady
    ? `看第 ${roundLabel} 周周报`
    : weekStatus === 'not_started'
      ? '本周还没开账；周日开账、交凭证并封账后出周报。'
      : '本周还没有凭证入账；封账后出周报。';

  let awardsEmptyCopy: string;
  if (weekStatus === 'not_started') {
    awardsEmptyCopy = '周日开账、交出第一张凭证后，这里会揭晓最早睡、最惊险、最稳。';
  } else if (weekStatus === 'weekend_closed') {
    awardsEmptyCopy = '这一周没有凭证入账，本周之最空缺。';
  } else {
    awardsEmptyCopy = '交出第一张凭证后，最早睡、最惊险、最稳会在这里揭晓。';
  }

  let ticketEmptyCopy: string;
  if (weekStatus === 'not_started') {
    ticketEmptyCopy = '周日开账并交出第一张凭证后，这里会出现本周饭票。';
  } else if (weekStatus === 'open') {
    ticketEmptyCopy = '交出第一张凭证后，这里会生成一张待兑现的饭票。';
  } else {
    ticketEmptyCopy = '这一周空账没开张，没有饭票。';
  }

  let menuEmptyCopy: string;
  if (weekStatus === 'not_started') {
    menuEmptyCopy = '周日开账、封账后开摇这顿吃什么。';
  } else if (weekStatus === 'weekend_closed' && !hasRecords) {
    menuEmptyCopy = '这一周没人请客，老虎机先歇着。';
  } else {
    menuEmptyCopy = '本周封账、买单人定下来后，就能来摇这顿吃什么。';
  }

  const redeemLine = meal
    ? `已兑现 · ${formatSubmittedAt(meal.redeemedAt)} · ${PLAYER_META[meal.redeemedBy].name} 盖戳`
    : '待兑现';

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const busyRef = useRef<string | null>(null);
  const [spinning, setSpinning] = useState(false);
  const [reels, setReels] = useState<ThreeReels | null>(null);
  const spinIntervalRef = useRef<number | null>(null);
  const spinTimeoutRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (spinIntervalRef.current !== null) {
        window.clearInterval(spinIntervalRef.current);
        spinIntervalRef.current = null;
      }
      if (spinTimeoutRef.current !== null) {
        window.clearTimeout(spinTimeoutRef.current);
        spinTimeoutRef.current = null;
      }
    };
  }, []);

  function lock(key: string): boolean {
    if (busyRef.current !== null) return false;
    busyRef.current = key;
    setBusyKey(key);
    return true;
  }

  function unlock(): void {
    busyRef.current = null;
    if (mountedRef.current) setBusyKey(null);
  }

  /** 所有一次性互动写入的共同外壳：先占 busy，再等 store；成功/失败只认返回的 Result，不做乐观更新。 */
  async function runAction(
    key: string,
    request: () => Promise<Result<void>>,
    onSuccess: () => void,
    fallbackErrorMessage: string,
  ): Promise<void> {
    if (!lock(key)) return;
    try {
      const result = await request();
      if (!mountedRef.current) return;
      if (result.ok) onSuccess();
      else onNotify(result.error.message, 'error');
    } catch (error) {
      if (mountedRef.current) onNotify(errorMessage(error, fallbackErrorMessage), 'error');
    } finally {
      unlock();
    }
  }

  function submitPrediction(pick: PlayerId): void {
    if (offline || !isOpen || ownPick !== null) return;
    void runAction(
      `predict-${pick}`,
      () => store.setPrediction(pick),
      () => onNotify(predictionToast(pick)),
      '封票没成功，请稍后再押一次。',
    );
  }

  function submitSticker(id: StickerId): void {
    if (offline || !isOpen) return;
    const chosen = stickerChoice(id);
    void runAction(
      `sticker-${id}`,
      () => store.setSticker(id),
      () => onNotify(`本周贴纸换好了：${chosen?.text ?? ''}。`),
      '贴纸没贴上，请稍后再换一次。',
    );
  }

  function submitGoal(goalId: GoalId | null): void {
    if (offline || !isOpen) return;
    const key = goalId === null ? 'goal-clear' : `goal-${goalId}`;
    if (goalId === null) {
      void runAction(
        key,
        () => store.setGoal(null),
        () => onNotify('已取消本周早睡契约。'),
        '契约没取消成功，请稍后再试一次。',
      );
      return;
    }
    const goal = goalChoice(goalId);
    void runAction(
      key,
      () => store.setGoal(goalId),
      () => onNotify(`早睡契约已定：${goal?.name ?? goalId}，说到做到。`),
      '契约没定上，请稍后再试一次。',
    );
  }

  function handleGoalClick(goalId: GoalId): void {
    // 再点一次已选中的目标＝取消；显式的「不设目标」按钮始终保留。
    if (myGoalId === goalId) submitGoal(null);
    else submitGoal(goalId);
  }

  function submitRedeem(): void {
    if (offline || weekStatus !== 'weekend_closed' || !hasRecords || meal !== null) return;
    void runAction(
      'redeem',
      () => store.redeemMeal(round.id),
      () => onNotify('饭票已兑现，这一顿画上句号。'),
      '盖戳没成功，请稍后再试一次。',
    );
  }

  function clearSpinTimers(): void {
    if (spinIntervalRef.current !== null) {
      window.clearInterval(spinIntervalRef.current);
      spinIntervalRef.current = null;
    }
    if (spinTimeoutRef.current !== null) {
      window.clearTimeout(spinTimeoutRef.current);
      spinTimeoutRef.current = null;
    }
  }

  async function finishSpin(finalDish: DishId): Promise<void> {
    try {
      const result = await store.pickMenu(finalDish);
      if (!mountedRef.current) return;
      if (result.ok) {
        const name = dishChoice(finalDish)?.name ?? '';
        onNotify(`老虎机定了：这顿吃${name}！`);
      } else {
        onNotify(result.error.message, 'error');
      }
    } catch (error) {
      if (mountedRef.current) {
        onNotify(errorMessage(error, '老虎机卡了一下，这道菜没记上，请再摇一次。'), 'error');
      }
    } finally {
      clearSpinTimers();
      if (mountedRef.current) {
        setSpinning(false);
        setReels(null);
      }
      unlock();
    }
  }

  function startSpin(): void {
    if (offline || !menuReady || busyRef.current !== null) return;
    if (!lock('menu')) return;
    clearSpinTimers();
    setSpinning(true);
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      // 减少动效：不做连续换格，只定格最终菜名，仍交给服务端记下这一次结果。
      const finalDish = randomDish();
      setReels([finalDish, finalDish, finalDish]);
      void finishSpin(finalDish);
      return;
    }
    setReels(rollThree());
    // 每 80ms 三格各自换一道菜；约 1.1s 后停轮，再以最后一摇的结果写入账单。
    spinIntervalRef.current = window.setInterval(() => {
      if (!mountedRef.current) return;
      setReels(rollThree());
    }, 80);
    spinTimeoutRef.current = window.setTimeout(() => {
      spinTimeoutRef.current = null;
      if (spinIntervalRef.current !== null) {
        window.clearInterval(spinIntervalRef.current);
        spinIntervalRef.current = null;
      }
      const finalDish = randomDish();
      void finishSpin(finalDish);
    }, 1100);
  }

  const reelNames: string[] = [0, 1, 2].map((index) => {
    const dishId = spinning && reels ? reels[index] : menu?.dish;
    return dishChoice(dishId)?.name ?? '？？？';
  });
  const spinAriaLabel = spinning
    ? '老虎机滚轮转动中'
    : currentDish && menu
      ? `老虎机滚轮：${currentDish.name}`
      : '老虎机滚轮还没开摇';
  const anyBusy = busyKey !== null;

  // 未开账：四张卡都只能显示空态，不必占满一屏半；收成一张「待开账」预告卡，开账后再展开全部互动。
  if (weekStatus === 'not_started') {
    return (
      <section id="play" className={styles.play} data-testid="play-section" aria-labelledby="play-title">
        <div className="container">
          <header className={styles.head}>
            <div className={styles.headMain}>
              <p className="kicker">SIDE QUEST · 同桌活动室</p>
              <h2 id="play-title" className={`sectionTitle ${styles.title}`}>
                支线任务，只图一乐。
              </h2>
            </div>
            <p className={styles.lead}>不碰主账：不改过点次数，也不换买单人。</p>
          </header>

          <div className={styles.preview} data-testid="play-preview">
            <div className={styles.previewHead}>
              <span className={styles.previewBadge}>待开账</span>
              <p>
                <b>第 {roundLabel} 周支线</b> · {formatNumericDate(vm.week.startNight)} 周日 18:00 开账后开放
              </p>
            </div>
            <ul className={styles.previewList}>
              <li>
                <span className={styles.previewNo}>01</span>
                <b>本周预言家</b>
                <span className={styles.previewDesc}>押这周谁请客</span>
              </li>
              <li>
                <span className={styles.previewNo}>02</span>
                <b>本周贴纸</b>
                <span className={styles.previewDesc}>贴一句本周宣言</span>
              </li>
              <li>
                <span className={styles.previewNo}>03</span>
                <b>早睡契约</b>
                <span className={styles.previewDesc}>给自己定个小目标</span>
              </li>
              <li>
                <span className={styles.previewNo}>04</span>
                <b>开饭事务所</b>
                <span className={styles.previewDesc}>饭票存根 + 这顿吃什么</span>
              </li>
            </ul>
            <p className={styles.previewHint}>
              开账后才会出现交互按钮；每周日 18:00 自动清零，只图一乐，不改过点次数，也不换买单人。
            </p>
          </div>

          <div className={styles.footerBar}>
            <div className={styles.footerButtons}>
              <button
                type="button"
                className={`${styles.btn} ${styles.footerBtn} ${styles.reportBtn}`}
                data-testid="play-weekly-report"
                disabled
                title="本周还没开账；周日开账、交凭证并封账后出周报。"
              >
                封账后出周报
              </button>
              <button
                type="button"
                className={`${styles.btn} ${styles.footerBtn} ${styles.yearbookBtn}`}
                data-testid="play-yearbook"
                onClick={onOpenYearbook}
              >
                翻同桌年鉴 ▶
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section id="play" className={styles.play} data-testid="play-section" aria-labelledby="play-title">
      <div className="container">
        <header className={styles.head}>
          <div className={styles.headMain}>
            <p className="kicker">SIDE QUEST · 同桌活动室</p>
            <h2 id="play-title" className={`sectionTitle ${styles.title}`}>
              支线任务，只图一乐。
            </h2>
          </div>
          <p className={styles.lead}>不碰主账：不改过点次数，也不换买单人。</p>
        </header>

        {/* A. 本周之最：只读派生，不带任何按钮 */}
        <div className={styles.awards} data-testid="weekly-awards" role="group" aria-label="本周之最">
          <div className={styles.awardsHead}>
            <span className={styles.awardsTitle}>本周之最</span>
            <span className={styles.awardsCode} aria-hidden="true">
              WEEKLY BEST
            </span>
          </div>
          {awards.hasRecords ? (
            <ul className={styles.awardChips}>
              {awards.earliest && (
                <li className={`${styles.awardChip} ${styles.awardChipEarliest}`}>
                  <span className={styles.awardName}>最早睡</span>
                  <span className={styles.awardSep}>{' · '}</span>
                  <span className={styles.awardValue}>
                    {PLAYER_META[awards.earliest.playerId].name} · {awards.earliest.clock}
                  </span>
                  <span className={styles.awardDate}>{' · '}{formatNumericDate(awards.earliest.nightDate)}</span>
                </li>
              )}
              {awards.closest && (
                <li className={`${styles.awardChip} ${styles.awardChipClosest}`}>
                  <span className={styles.awardName}>最惊险</span>
                  <span className={styles.awardSep}>{' · '}</span>
                  <span className={styles.awardValue}>
                    {PLAYER_META[awards.closest.playerId].name} · {awards.closest.clock}
                  </span>
                  <span className={styles.awardSep}>{' · '}</span>
                  <span className={styles.awardNote}>{closestNote(awards.closest)}</span>
                </li>
              )}
              {awards.steadiest.length > 0 && (
                <li className={`${styles.awardChip} ${styles.awardChipSteady}`}>
                  <span className={styles.awardName}>最稳</span>
                  <span className={styles.awardSep}>{' · '}</span>
                  <span className={styles.awardValue}>
                    {awards.steadiest.map((item) => PLAYER_META[item.playerId].name).join('、')}（
                    {awards.steadiest[0].onTimeNights} 夜准点）
                  </span>
                </li>
              )}
              {awards.perfect && (
                <li className={`${styles.awardChip} ${styles.awardChipPerfect}`}>
                  <span className={styles.awardName}>全勤搭子</span>
                  <span className={styles.awardSep}>{' · '}</span>
                  <span className={styles.awardValue}>10 / 10 张</span>
                </li>
              )}
              {awards.gatekeepers.length > 0 && (
                <li className={`${styles.awardChip} ${styles.awardChipGate}`}>
                  <span className={styles.awardName}>01:00 守门员</span>
                  <span className={styles.awardSep}>：</span>
                  <span className={styles.awardValue}>
                    {awards.gatekeepers.map((id) => PLAYER_META[id].name).join('、')}
                  </span>
                </li>
              )}
            </ul>
          ) : (
            <p className={styles.awardsEmpty}>
              <strong className={styles.awardsEmptyTitle}>本周之最还空着</strong>
              <span className={styles.awardsEmptyCopy}>{awardsEmptyCopy}</span>
            </p>
          )}
        </div>

        <div className={styles.grid}>
          {/* B. 本周预言家 */}
          <article
            className={`${styles.card} ${styles.cardPrediction}`}
            data-testid="prediction-card"
            aria-labelledby="play-prediction-title"
          >
            <header className={styles.cardHead}>
              <div className={styles.cardTitleRow}>
                <span className={styles.cardNo} aria-hidden="true">
                  01
                </span>
                <h3 id="play-prediction-title" className={styles.cardTitle}>
                  本周预言家
                </h3>
                <span className={styles.cardCode} aria-hidden="true">
                  FORECAST
                </span>
              </div>
              <p className={styles.cardDesc}>开账后押一票：这周谁请客？押完封票，周末封账揭晓。</p>
            </header>

            {revealed ? (
              <>
                <ul className={styles.predictRows}>
                  {PLAYERS.map((id) => {
                    const outcome = outcomes[id];
                    const pick = outcome.pick;
                    const pickName = pick ? PLAYER_META[pick].name : null;
                    let hitBadge: ReactNode = null;
                    if (outcome.hit === true) {
                      hitBadge = <span className={styles.hitBadge}>猜中了 +1</span>;
                    } else if (outcome.hit === false) {
                      hitBadge = <span className={styles.missBadge}>没猜中</span>;
                    } else if (pickName !== null || payerId === null) {
                      hitBadge = <span className={styles.voidBadge}>空账流局</span>;
                    }
                    return (
                      <li key={id} className={`${styles.predictRow} ${styles.revealRow}`}>
                        <span className={styles.predictWho}>
                          <span className={styles.playerName}>{PLAYER_META[id].name}</span>
                          {id === playerId && <span className={styles.youTag}>你</span>}
                        </span>
                        <span className={styles.revealResult}>
                          <span className={styles.revealPick}>{pickName ? `押了 ${pickName} 请` : '没押'}</span>
                          {hitBadge}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                <p
                  className={`${styles.finalVerdict} ${payerId ? styles.finalVerdictPay : styles.finalVerdictEmpty}`}
                >
                  {payerId ? `本周买单人：${PLAYER_META[payerId].name}` : '本周空账，没人买单'}
                </p>
              </>
            ) : (
              <>
                <ul className={styles.predictRows}>
                  {PLAYERS.map((id) => {
                    const isOwn = id === playerId;
                    const pick = predictions?.[id] ?? null;
                    let status: ReactNode;
                    if (pick !== null) {
                      status = isOwn ? (
                        <span className={styles.statusSealed}>你押了：{PLAYER_META[pick].name} 请</span>
                      ) : (
                        <span className={styles.statusWaiting}>已押 · 封票中</span>
                      );
                    } else {
                      status = <span className={styles.statusEmpty}>还没押</span>;
                    }
                    return (
                      <li key={id} className={styles.predictRow}>
                        <span className={styles.predictWho}>
                          <span className={styles.playerName}>{PLAYER_META[id].name}</span>
                          {isOwn && <span className={styles.youTag}>你</span>}
                        </span>
                        {status}
                      </li>
                    );
                  })}
                </ul>
                {ownPick === null && (
                  <div className={styles.predictActions}>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.predictBtn}`}
                      data-testid="predict-moyu"
                      disabled={offline || anyBusy}
                      title={offline ? OFFLINE_TITLE : undefined}
                      onClick={() => submitPrediction('moyu')}
                    >
                      {busyKey === 'predict-moyu' ? '封票中…' : '押摸鱼请'}
                    </button>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.predictBtn}`}
                      data-testid="predict-owen"
                      disabled={offline || anyBusy}
                      title={offline ? OFFLINE_TITLE : undefined}
                      onClick={() => submitPrediction('owen')}
                    >
                      {busyKey === 'predict-owen' ? '封票中…' : '押 Owen 请'}
                    </button>
                  </div>
                )}
                {ownPick === null && offline && <p className={styles.offlineTip}>离线中：先联网，才能押票。</p>}
              </>
            )}
          </article>

          {/* C. 本周贴纸 */}
          <article
            className={`${styles.card} ${styles.cardSticker}`}
            data-testid="sticker-card"
            aria-labelledby="play-sticker-title"
          >
            <header className={styles.cardHead}>
              <div className={styles.cardTitleRow}>
                <span className={styles.cardNo} aria-hidden="true">
                  02
                </span>
                <h3 id="play-sticker-title" className={styles.cardTitle}>
                  本周贴纸
                </h3>
                <span className={styles.cardCode} aria-hidden="true">
                  STICKERS
                </span>
              </div>
              <p className={styles.cardDesc}>
                每周挑一张预设贴纸贴在首屏小票上；开放期间可以换，周末封账后定格。
              </p>
            </header>

            <div className={styles.stickerShowcase}>
              {PLAYERS.map((id) => {
                const choice = stickerChoice(stickers?.[id]);
                const isOwn = id === playerId;
                return (
                  <div key={id} className={styles.stickerShowRow}>
                    <span className={styles.stickerShowWho}>
                      <span>{PLAYER_META[id].name}</span>
                      {isOwn && <span className={styles.youTag}>你</span>}
                    </span>
                    {choice ? (
                      <span
                        className={`${styles.stickerBubble} ${TONE_CLASS[choice.tone]}`}
                        data-testid={`sticker-show-${id}`}
                      >
                        {choice.text}
                      </span>
                    ) : (
                      <span className={styles.stickerNone} data-testid={`sticker-show-${id}`}>
                        还没贴
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            {isOpen ? (
              <>
                <div className={styles.stickerPicker} role="group" aria-label="挑一张本周贴纸">
                  {STICKER_CHOICES.map((choice) => {
                    const chosen = myStickerId === choice.id;
                    const pending = busyKey === `sticker-${choice.id}`;
                    return (
                      <button
                        key={choice.id}
                        type="button"
                        className={`${styles.stickerOption} ${TONE_CLASS[choice.tone]}`}
                        aria-pressed={chosen}
                        aria-busy={pending}
                        data-testid={`sticker-option-${choice.id}`}
                        disabled={offline || anyBusy}
                        title={offline ? OFFLINE_TITLE : undefined}
                        onClick={() => submitSticker(choice.id)}
                      >
                        <span className={styles.stickerOptionText}>
                          {pending ? '换贴中…' : choice.text}
                        </span>
                        {chosen && (
                          <span className={styles.chosenFlag} aria-hidden="true">
                            已贴
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <p className={styles.cardNote}>开放期间可以随时换；周末封账后，贴纸会定格在首屏小票上。</p>
                {offline && <p className={styles.offlineTip}>离线中：先联网，才能换贴纸。</p>}
              </>
            ) : (
              <p className={styles.cardNote}>
                周末封账，本周贴纸已定格。
              </p>
            )}
          </article>

          {/* D. 早睡契约 */}
          <article
            className={`${styles.card} ${styles.cardGoal}`}
            data-testid="goal-card"
            aria-labelledby="play-goal-title"
          >
            <header className={styles.cardHead}>
              <div className={styles.cardTitleRow}>
                <span className={styles.cardNo} aria-hidden="true">
                  03
                </span>
                <h3 id="play-goal-title" className={styles.cardTitle}>
                  早睡契约
                </h3>
                <span className={styles.cardCode} aria-hidden="true">
                  PROMISE
                </span>
              </div>
              <p className={styles.cardDesc}>
                每周可选一个个人小目标，只跟自己较劲，不换买单人、不加过点。
              </p>
            </header>

            <div className={styles.goalList}>
              {PLAYERS.map((id) => {
                const goal = goalChoice(goals?.[id] ?? undefined);
                const isOwn = id === playerId;
                if (!goal) {
                  return (
                    <div
                      key={id}
                      className={`${styles.goalRow} ${isOwn ? styles.goalRowOwn : ''} ${styles.goalRowEmpty}`}
                    >
                      <div className={styles.goalHead}>
                        <span className={styles.goalWho}>{PLAYER_META[id].name}</span>
                        {isOwn && <span className={styles.youTag}>你</span>}
                        <span className={styles.goalUnset}>还没定目标</span>
                      </div>
                    </div>
                  );
                }
                const progress = selectGoalProgress(data, round, id, goal.id, ended);
                return (
                  <div key={id} className={`${styles.goalRow} ${isOwn ? styles.goalRowOwn : ''}`}>
                    <div className={styles.goalHead}>
                      <span className={styles.goalWho}>{PLAYER_META[id].name}</span>
                      {isOwn && <span className={styles.youTag}>你</span>}
                      <span className={styles.goalName}>{goal.name}</span>
                    </div>
                    <p className={`${styles.goalStatus} ${goalStatusClass(progress)}`}>
                      {formatGoalStatus(progress)}
                    </p>
                    <p className={styles.goalHint}>{goal.hint}</p>
                  </div>
                );
              })}
            </div>

            {isOpen ? (
              <>
                <div className={styles.goalPicker} role="group" aria-label="定下本周早睡契约">
                  {GOAL_CHOICES.map((goal) => {
                    const chosen = myGoalId === goal.id;
                    const pending = busyKey === `goal-${goal.id}`;
                    return (
                      <button
                        key={goal.id}
                        type="button"
                        className={styles.goalOption}
                        aria-pressed={chosen}
                        aria-busy={pending}
                        data-testid={`goal-option-${goal.id}`}
                        disabled={offline || anyBusy}
                        title={offline ? OFFLINE_TITLE : undefined}
                        onClick={() => handleGoalClick(goal.id)}
                      >
                        <span className={styles.goalOptionTop}>
                          <span className={styles.goalOptionName}>{goal.name}</span>
                          {chosen && <span className={styles.goalFlag}>已定</span>}
                        </span>
                        <span className={styles.goalOptionHint}>{goal.hint}</span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    className={`${styles.goalOption} ${styles.goalClear}`}
                    aria-pressed={myGoalId === null}
                    data-testid="goal-clear"
                    disabled={offline || anyBusy}
                    title={offline ? OFFLINE_TITLE : undefined}
                    onClick={() => submitGoal(null)}
                  >
                    <span className={styles.goalOptionTop}>
                      <span className={styles.goalOptionName}>不设目标</span>
                      {myGoalId === null && <span className={styles.goalFlag}>已选</span>}
                    </span>
                    <span className={styles.goalOptionHint}>这周先不跟自己较劲，轻松一点。</span>
                  </button>
                </div>
                <p className={styles.cardNote}>再点一次已选中的目标，或点「不设目标」，都可以取消本周契约。</p>
                {offline && <p className={styles.offlineTip}>离线中：先联网，才能定契约。</p>}
              </>
            ) : (
              <p className={styles.cardNote}>周末封账，本周契约已结算，下周开账再立新约。</p>
            )}
          </article>

          {/* E. 开饭事务所：饭票存根 + 这顿吃什么老虎机 */}
          <article
            className={`${styles.card} ${styles.cardMeal}`}
            data-testid="meal-card"
            aria-labelledby="play-meal-title"
          >
            <header className={styles.cardHead}>
              <div className={styles.cardTitleRow}>
                <span className={styles.cardNo} aria-hidden="true">
                  04
                </span>
                <h3 id="play-meal-title" className={styles.cardTitle}>
                  开饭事务所
                </h3>
                <span className={styles.cardCode} aria-hidden="true">
                  KITCHEN
                </span>
              </div>
              <p className={styles.cardDesc}>一张饭票、一台老虎机：都等账单定格后开张，只图一乐，不进主账。</p>
            </header>

            <section className={styles.ticketBlock} data-testid="meal-ticket" aria-label="饭票存根">
              <h4 className={styles.subTitle}>饭票存根</h4>
              {hasRecords ? (
                <>
                  <div className={`${styles.ticket} ${meal ? styles.ticketDone : ''}`}>
                    <div className={styles.ticketTop}>
                      <span className={styles.ticketLabel}>第 {roundLabel} 周 · 饭票</span>
                      <span className={styles.ticketNo} aria-hidden="true">
                        NO. {roundLabel}
                      </span>
                    </div>
                    <p className={styles.ticketPayer}>{payerName} 请客</p>
                    <p className={styles.ticketLate}>
                      过点 {vm.tally.late.moyu} : {vm.tally.late.owen}
                    </p>
                    <p className={`${styles.ticketRedeem} ${meal ? styles.ticketRedeemDone : ''}`}>
                      {redeemLine}
                    </p>
                    {meal && (
                      /* 已兑现的存根上补记「餐厅 + 用餐时间」；盖章人/盖章时间保持不变。
                         放在固定米白纸面的票根里，复用同一套 MealNoteEditor。 */
                      <MealNoteEditor
                        roundId={round.id}
                        restaurant={meal.restaurant ?? null}
                        dinedAt={meal.dinedAt ?? null}
                        offline={offline}
                        store={store}
                        onNotify={onNotify}
                        surface="paper"
                        testIdPrefix="active-meal-note"
                      />
                    )}
                  </div>
                  {!meal && weekStatus === 'weekend_closed' && !offline && (
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnRed} ${styles.blockBtn}`}
                      data-testid="redeem-meal-active"
                      disabled={anyBusy}
                      aria-busy={busyKey === 'redeem'}
                      onClick={submitRedeem}
                    >
                      {busyKey === 'redeem' ? '盖戳中…' : '已请了，盖戳'}
                    </button>
                  )}
                  {!meal && weekStatus === 'weekend_closed' && offline && (
                    <p className={styles.mealNote}>离线中：联网后才可以盖戳兑现。</p>
                  )}
                  {!meal && weekStatus !== 'weekend_closed' && (
                    <p className={styles.mealNote}>本周封账后才可以盖戳兑现</p>
                  )}
                </>
              ) : (
                <p className={styles.emptyCopy}>{ticketEmptyCopy}</p>
              )}
            </section>

            <hr className={styles.divider} />

            <section
              className={styles.slotBlock}
              data-testid="menu-slot"
              aria-label="这顿吃什么"
              aria-busy={spinning}
            >
              <h4 className={styles.subTitle}>这顿吃什么</h4>
              <p className={styles.slotDesc}>
                账单定格后，两个人谁想摇都可以：这顿听天由命，还是再摇一次。
              </p>
              {menuReady ? (
                <>
                  <div
                    className={`${styles.reels} ${spinning ? styles.reelsLive : ''}`}
                    data-testid="menu-reels"
                    role="group"
                    aria-label={spinAriaLabel}
                  >
                    {reelNames.map((name, index) => (
                      <span key={index} className={styles.reel} aria-hidden="true">
                        <span className={styles.reelText}>{name}</span>
                      </span>
                    ))}
                  </div>
                  {menu && currentDish && (
                    <p className={styles.menuResult} data-testid="menu-result">
                      <span className={styles.menuResultMain}>本周菜单：{currentDish.name}</span>
                      <span className={styles.menuResultBy}>{PLAYER_META[menu.pickedBy].name} 摇出</span>
                    </p>
                  )}
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.spinBtn} ${styles.blockBtn}`}
                    data-testid="menu-spin"
                    disabled={offline || anyBusy}
                    aria-busy={spinning}
                    title={offline ? OFFLINE_TITLE : undefined}
                    onClick={startSpin}
                  >
                    {spinning ? '摇一摇…' : menu?.dish ? '再摇一次 ▶' : '开摇 ▶'}
                  </button>
                  {offline && <p className={styles.offlineTip}>离线中：先联网，才能摇菜单。</p>}
                </>
              ) : (
                <>
                  <div className={`${styles.reels} ${styles.reelsIdle}`} aria-hidden="true">
                    <span className={styles.reel}>
                      <span className={styles.reelText}>？</span>
                    </span>
                    <span className={styles.reel}>
                      <span className={styles.reelText}>？</span>
                    </span>
                    <span className={styles.reel}>
                      <span className={styles.reelText}>？</span>
                    </span>
                  </div>
                  <p className={styles.emptyCopy}>{menuEmptyCopy}</p>
                </>
              )}
            </section>
          </article>
        </div>

        {/* F. 底部动作条：周报（按条件可点）＋ 年鉴（常开） */}
        <div className={styles.footerBar}>
          <div className={styles.footerButtons}>
            <button
              type="button"
              className={`${styles.btn} ${styles.footerBtn} ${styles.reportBtn}`}
              data-testid="play-weekly-report"
              disabled={!reportReady}
              title={reportTitle}
              onClick={() => onOpenReport(round.id)}
            >
              {reportReady ? (
                <>
                  <span>看本周周报</span>
                  {reportInProgress && <span className={styles.inProgressTag}>进行中</span>}
                  <span aria-hidden="true">▶</span>
                </>
              ) : (
                '封账后出周报'
              )}
            </button>
            <button
              type="button"
              className={`${styles.btn} ${styles.footerBtn} ${styles.yearbookBtn}`}
              data-testid="play-yearbook"
              onClick={onOpenYearbook}
            >
              翻同桌年鉴 ▶
            </button>
          </div>
          <p className={styles.footerNote}>
            每周日 18:00 自动清零；这一周的预言、贴纸、契约、菜单和饭票都会收进周报与年鉴。
          </p>
        </div>
      </div>
    </section>
  );
}
