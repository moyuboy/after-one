import {
  PLAYER_META,
  PLAYERS,
  formatRoundNumber,
  otherPlayer,
  type LedgerData,
  type PlayerId,
  type SleepRecord,
} from '../../domain/model';
import {
  addDays,
  formatDateWithWeekday,
  formatNumericDate,
  isSubmissionTimely,
  recordSubmittedAt,
  sleepClockParts,
  weekdayLabel,
} from '../../domain/night';
import { isLateNight } from '../../domain/rules';
import { isCompetingWeekday, weekdayOfDate } from '../../domain/week';
import { getBillCopy } from '../../application/billPresentation';
import {
  getAvatarAccessories,
  selectWeeklyAwards,
  type AvatarAccessories,
} from '../../application/funSelectors';
import { selectMissedNights, selectNightRecords, type ViewModel } from '../../application/selectors';
import { stickerChoice, type StickerTone } from '../../domain/play';
import { AvatarAccessory } from '../components/AvatarAccessory';
import { IconArrowDown, IconCamera, IconHeart, IconImage } from '../components/Icons';
import { PixelDuoScene, PixelMoyu, PixelOwen } from '../components/PixelAvatars';
import styles from './HeroSection.module.css';

/** 首屏小票上的贴纸气泡：tone → 本文件内定义的浅底深字配色（深色主题另有覆盖）。 */
const STICKER_TONE_CLASS: Record<StickerTone, string> = {
  green: styles.toneGreen,
  yellow: styles.toneYellow,
  blue: styles.toneBlue,
  pink: styles.tonePink,
  orange: styles.toneOrange,
  purple: styles.tonePurple,
};

interface HeroSectionProps {
  vm: ViewModel;
  data: LedgerData;
  playerId: PlayerId;
  offline: boolean;
  onRecord: () => void;
  onOpenNight: (nightDate: string) => void;
}

function PlayerAvatar({ playerId, size = 32, mood = 'normal' }: { playerId: PlayerId; size?: number; mood?: 'normal' | 'happy' | 'tired' }) {
  return playerId === 'moyu' ? (
    <PixelMoyu size={size} mood={mood} fitParent />
  ) : (
    <PixelOwen size={size} mood={mood} fitParent />
  );
}

function ReceiptRow({
  playerId,
  record,
  isOwn,
  accessories,
  missingLabel = '还没交凭证',
}: {
  playerId: PlayerId;
  record: SleepRecord | undefined;
  isOwn: boolean;
  accessories: AvatarAccessories;
  missingLabel?: string;
}) {
  const meta = PLAYER_META[playerId];

  if (!record) {
    return (
      <div className={styles.row}>
        <span className={styles.rowWho}>
          <span className={styles.avatarBox} aria-hidden="true">
            <PlayerAvatar playerId={playerId} size={32} mood="normal" />
            <AvatarAccessory accessories={accessories} size="sm" />
          </span>
          <span className={styles.nameText}>{meta.name}</span>
          {isOwn && <small className={styles.youTag}>你</small>}
        </span>
        <span className={styles.emptyBadge}>{missingLabel}</span>
      </div>
    );
  }

  const clock = sleepClockParts(record.sleptAt);
  const late = isLateNight(record.sleptAt);
  const timely = isSubmissionTimely(record.nightDate, recordSubmittedAt(record));
  return (
    <div className={styles.row}>
      <span className={styles.rowWho}>
        <span className={styles.avatarBox} aria-hidden="true">
          <PlayerAvatar playerId={playerId} size={32} mood={late ? 'tired' : 'happy'} />
          <AvatarAccessory accessories={accessories} size="sm" />
        </span>
        <span className={styles.nameText}>{meta.name}</span>
        {isOwn && <small className={styles.youTag}>你</small>}
      </span>
      <span className={styles.rowWhen}>
        {clock.nextDay && <span className={styles.nextDayTag}>次日</span>}
        <span className={styles.clockText}>{clock.clock}</span>
        <span className={late ? styles.lateBadge : styles.calmBadge}>
          {late ? '过点 +1' : '准点'}
        </span>
        {!timely && <span className={styles.lateSubmitBadge}>迟交</span>}
        {!record.evidence && <span className={styles.noPhotoBadge}>没留图</span>}
      </span>
    </div>
  );
}

function formatCountdown(now: Date, target: Date): string {
  const totalMinutes = Math.max(1, Math.ceil((target.getTime() - now.getTime()) / 60_000));
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days >= 1) return hours > 0 ? `${days} 天 ${hours} 小时` : `${days} 天`;
  if (hours >= 1) return minutes > 0 ? `${hours} 小时 ${minutes} 分钟` : `${hours} 小时`;
  return `${minutes} 分钟`;
}

export function HeroSection({ vm, data, playerId, offline, onRecord, onOpenNight }: HeroSectionProps) {
  const weekStatus = vm.week.status;
  const isWeekOpen = weekStatus === 'open';
  // 首屏小票展示的「这一夜」随周状态切换：
  // 进行中=当前夜；未开账=开账夜（周日）；周末封账=本周收官夜（周四），不再拿不属于本周的周五/周六硬凑。
  const receiptNight =
    weekStatus === 'not_started' ? vm.week.startNight : weekStatus === 'weekend_closed' ? vm.week.endNight : vm.currentNight;
  const receiptTag = weekStatus === 'not_started' ? '开账夜' : weekStatus === 'weekend_closed' ? '收官夜' : '当前夜';
  const missingLabel = weekStatus === 'not_started' ? '待开账' : weekStatus === 'weekend_closed' ? '这晚没交' : '还没交凭证';
  const records = selectNightRecords(data, vm.activeRound.id, receiptNight);
  const ownRecord = records[playerId];
  const partnerRecord = records[otherPlayer(playerId)];
  const anyRecord = PLAYERS.some((id) => records[id] !== undefined);
  const roundLabel = `第 ${formatRoundNumber(vm.activeRound.number)} 周`;
  const missedNights = vm.canBackfill ? selectMissedNights(data, vm.activeRound, playerId) : [];
  const canBackfillNow = missedNights.length > 0;
  const bill = getBillCopy(vm.settlement, weekStatus);
  const { moyu, owen } = vm.tally.late;
  const payerPayerText = vm.settlement.hasRecords ? `${bill.payerName}请` : bill.payerName;
  // 支线挂件只读派生：本周最早睡 → 王冠、买单人 → 围兜、01:00 守门员 → 小闹钟。
  const awards = selectWeeklyAwards(data, vm.activeRound);
  const payerId = vm.settlement.hasRecords ? vm.settlement.payer : null;
  const stickers = vm.activeRound.play?.stickers;
  const hasStickers = PLAYERS.some((id) => stickerChoice(stickers?.[id]) !== undefined);
  const currentWeekday = weekdayLabel(vm.currentNight);
  const currentNightCompetes = isCompetingWeekday(vm.currentNight);
  const weekDayIndex = weekdayOfDate(vm.currentNight) + 1;

  let currentNightNote: string;
  if (weekStatus === 'weekend_closed') {
    const nextSunday = formatNumericDate(addDays(vm.week.startNight, 7));
    currentNightNote = canBackfillNow
      ? `本周已封账，已有记录不能改；你还有 ${missedNights.length} 个比拼夜没入账，可在 ${nextSunday} 周日 18:00 前补交（按实际时间标「迟交」），之后自动开启下一周。`
      : `本周已封账：周五晚、周六晚不纳入比拼；${nextSunday} 周日 18:00 自动开启下一周。`;
  } else if (weekStatus === 'not_started') {
    currentNightNote = `距开账还有 ${formatCountdown(vm.now, vm.week.startInstant)} · ${formatNumericDate(vm.week.startNight)} 周日 18:00 开账，本周只比拼周日~周四 5 夜。`;
  } else {
    const ownNote = ownRecord
      ? `你已交：${sleepClockParts(ownRecord.sleptAt).clock}，${isLateNight(ownRecord.sleptAt) ? '过点 +1' : '准点'}。`
      : '你还没交凭证，白天补昨夜可从下方夜账进入。';
    const nightNote = currentNightCompetes
      ? `本周比拼第 ${weekDayIndex} 天 / 本周只算周日~周四 5 个夜，今晚${currentWeekday}夜算比拼夜（01:00 整不算，01:01 起算过点）。`
      : `本周只算周日~周四 5 个夜，今晚${currentWeekday}夜是早睡夜，不计入过点。`;
    currentNightNote = `${nightNote}${ownNote}`;
  }

  return (
    <section className={styles.hero} id="top" aria-labelledby="hero-title">
      <div className={`container ${styles.heroGrid}`}>
        <div className={styles.heroCopy}>
          <p className={`kicker ${styles.heroKicker}`}>2号桌 · 两位常客的夜账</p>
          <div className={styles.heroNumberWrap} aria-hidden="true">
            <span className={styles.heroNumber}>01:00</span>
            <span className={styles.heroNumberNote}>
              打烊线
              <small>CUTOFF</small>
            </span>
          </div>
          <h1 id="hero-title" className={styles.heroTitle}>
            <span className={styles.mobileBrandLine}>
              一点以后，<span className={styles.mobileBrandMark}>算加餐。</span>
            </span>
            <span className={styles.desktopBrandLine}>
              一点以后，
              <br />
              <span className={styles.heroHighlight}>算加餐。</span>
            </span>
          </h1>

          <div className={styles.desktopHeroDetails}>
            <p className={styles.heroLead}>
              摸鱼和 Owen 的入睡时间，都存进这张卡带。周日至周四共 5 个夜比拼早睡，周五晚、周六晚熬夜不算；第二天白天记下入睡时间，<span className={styles.nowrap}>「屏幕使用时间」</span>截图选填，忘了也能入账。周日 18:00 自动开新一周。
            </p>

            <div className={styles.heroSteps} aria-label="玩法分三步">
              <span><b>01</b> 周日~周四比拼</span>
              <span><b>02</b> 记下时间，截图选填</span>
              <span><b>03</b> 多熬的人请客</span>
            </div>

            <div className={styles.heroActions}>
              <a href="#bill" className={styles.heroBillLink}>
                <span>先看这顿归谁</span>
                <IconArrowDown size={16} />
              </a>
              <a href="#rules" className={styles.heroRuleLink}>
                <span>先把规矩看清楚</span>
                <span aria-hidden="true">▶</span>
              </a>
            </div>

            <div className={styles.sceneFrame}>
              <span className={styles.sceneBadge}>STAGE 02 · 夜宵桌</span>
              <PixelDuoScene className={styles.duoDesktop} />
            </div>
          </div>
        </div>

        <div className={styles.saveCol}>
          <div className={styles.saveStage}>
            <aside className={styles.saveCard} aria-label={`${roundLabel} · 本周夜账存档面板`}>
              <header className={styles.winBar}>
                <span className={styles.winTitle}>SAVE DATA · {roundLabel}</span>
                <span className={styles.winLights} aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
              </header>

              <div className={styles.saveBody}>
                <div className={styles.metaRow}>
                  <span className={styles.shopLine}>夜宵铺 · 2号桌</span>
                  <span className={styles.dateGroup}>
                    <span className={styles.currentTag}>{receiptTag}</span>
                    <span className={styles.dateText}>{formatDateWithWeekday(receiptNight)}</span>
                  </span>
                </div>

                {/* 本轮买单结论：纯信息展示块（暖黄实色、无黑框无按钮硬阴影） */}
                <div className={styles.verdictBox} data-testid="hero-verdict">
                  <div className={styles.verdictTop}>
                    <span className={styles.verdictLabel}>
                      <i className={styles.verdictMark} aria-hidden="true" />
                      本周买单
                    </span>
                    <span className={styles.verdictScopeTag}>周日~周四 5 夜比分</span>
                    {vm.settlement.tie && <span className={styles.verdictTieTag}>平局 · 老规矩</span>}
                    <span className={styles.verdictIcon} aria-hidden="true">
                      <IconHeart size={16} />
                    </span>
                  </div>
                  <p className={`${styles.verdictPayer} ${bill.payerId === 'moyu' ? styles.verdictMoyu : bill.payerId === 'owen' ? styles.verdictOwen : styles.verdictNone}`}>
                    {payerPayerText}
                  </p>
                  <p className={styles.verdictDetail}>
                    过点：摸鱼 <b>{moyu}</b> 次 · Owen <b>{owen}</b> 次
                    {vm.settlement.hasRecords && !vm.settlement.tie && vm.settlement.gap > 0 && (
                      <span>（差 {vm.settlement.gap} 次）</span>
                    )}
                  </p>
                </div>

                <div className={styles.rows}>
                  {PLAYERS.map((id) => (
                    <ReceiptRow
                      key={id}
                      playerId={id}
                      record={records[id]}
                      isOwn={id === playerId}
                      accessories={getAvatarAccessories(awards, id, payerId)}
                      missingLabel={missingLabel}
                    />
                  ))}
                </div>

                {hasStickers && (
                  <div className={styles.heroStickers} data-testid="hero-stickers" aria-label="本周贴纸">
                    {PLAYERS.map((id) => {
                      const sticker = stickerChoice(stickers?.[id]);
                      if (!sticker) return null;
                      return (
                        <span
                          key={id}
                          className={`${styles.heroStickerBubble} ${STICKER_TONE_CLASS[sticker.tone]}`}
                          data-testid={`hero-sticker-${id}`}
                        >
                          <span className={styles.heroStickerWho}>{PLAYER_META[id].name}：</span>
                          {sticker.text}
                        </span>
                      );
                    })}
                  </div>
                )}

                {/* 桌面主 CTA：手机端 display:none，由底部 dock 与面板内手机按钮承担 */}
                <div className={styles.desktopActions}>
                  <button
                    type="button"
                    className={`btn btn--primary btn--block ${styles.evidenceCta}`}
                    onClick={onRecord}
                    disabled={offline || (!vm.canSubmit && !canBackfillNow)}
                    data-testid="hero-evidence-cta"
                  >
                    {!vm.canSubmit && !vm.canBackfill ? <IconImage size={18} /> : ownRecord ? <IconImage size={18} /> : <IconCamera size={18} />}
                    {!vm.canSubmit && !vm.canBackfill
                      ? vm.weekStatusLabel
                      : vm.canBackfill
                        ? canBackfillNow ? `补交遗漏（${missedNights.length} 夜）` : vm.weekStatusLabel
                        : offline
                        ? '离线中 · 先看账本'
                        : ownRecord
                          ? '改我的凭证'
                          : '交这一夜的凭证'}
                  </button>
                  {anyRecord && (
                    <button type="button" className={styles.peekBtn} onClick={() => onOpenNight(receiptNight)}>
                      <IconImage size={16} aria-hidden="true" />
                      <span>{partnerRecord ? '查看双方记录' : '查看已交记录'} ▶</span>
                    </button>
                  )}
                </div>

                {/* 手机端：实色立体双按键（浅金主键 + 米白次键，不抢底栏大红 CTA） */}
                <div className={styles.mobileActions}>
                  {!offline && (
                    <button
                      type="button"
                      className={styles.mobilePrimaryBtn}
                      onClick={onRecord}
                      data-testid="hero-evidence-mobile"
                    >
                      {!isWeekOpen && !canBackfillNow ? (
                        <IconArrowDown size={16} aria-hidden="true" />
                      ) : (
                        <IconCamera size={16} aria-hidden="true" />
                      )}
                      <span>
                        {!isWeekOpen && !canBackfillNow
                          ? vm.week.status === 'weekend_closed'
                            ? '查看本周结果'
                            : '看开账安排'
                          : canBackfillNow
                            ? `补交遗漏（${missedNights.length} 夜） ▶`
                          : `${ownRecord ? '改我的时间' : '交凭证'} ▶`}
                      </span>
                    </button>
                  )}
                  {anyRecord && (
                    <button
                      type="button"
                      className={styles.mobileGhostBtn}
                      onClick={() => onOpenNight(receiptNight)}
                      data-testid="hero-view-screenshots-mobile"
                    >
                      <IconImage size={16} aria-hidden="true" />
                      <span>{isWeekOpen ? '看记录 ▶' : '看这晚记录 ▶'}</span>
                    </button>
                  )}
                  {offline && (
                    <button
                      type="button"
                      className={styles.mobileOfflineBtn}
                      onClick={() => onOpenNight(vm.currentNight)}
                    >
                      <IconImage size={16} aria-hidden="true" />
                      <span>离线看时间记录 ▶</span>
                    </button>
                  )}
                </div>

                <p className={styles.saveFoot}>截图选填 · 过 01:00 才算加餐</p>
              </div>
            </aside>
          </div>

          {/* 手机端首屏下方：双人合照卡（以露出完整头部为准） */}
          <div className={styles.mobileSceneWrap}>
            <p className={styles.mobileSceneCaption} aria-hidden="true">— 2号桌 · 两位常客 —</p>
            <div className={styles.mobileSceneBanner}>
              <PixelDuoScene compact className={styles.duoCompact} />
            </div>
          </div>

          <p className={styles.currentNightNote}>
            <span aria-hidden="true">▶</span>
            {currentNightNote}
          </p>

          <details className={styles.mobileAbout}>
            <summary>
              <span className={styles.aboutSummaryText}>玩法说明：怎么算过点？</span>
            </summary>
            <div className={styles.mobileAboutBody}>
              <p>
              周日~周四 5 夜比拼，周五晚、周六晚不计入过点；周五 18:00 封账，周日 18:00 自动开新周。第二天白天记下这一夜几点睡，「屏幕使用时间」截图选填；01:00 整不算，01:01 起算过点。
              </p>
              <p>
                过点次数更多的一方请吃饭；平局（含开账后的 0:0）按老规矩算摸鱼请。不晚于次日 18:00 交算按时，晚交能补，记「迟交」。周五 18:00 封账后已有记录不能改，遗漏的比拼夜仍可在周日 18:00 前补交。
              </p>
              <a href="#ledger" className={styles.mobileJumpLink}>
                {weekStatus === 'open' ? '去夜账明细补昨夜 ▶' : weekStatus === 'not_started' ? '看开账安排 ▶' : '翻本周夜账 ▶'}
              </a>
            </div>
          </details>
        </div>
      </div>
    </section>
  );
}
