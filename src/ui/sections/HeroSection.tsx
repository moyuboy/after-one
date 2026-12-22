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
  formatDateWithWeekday,
  formatNumericDate,
  isSubmissionTimely,
  sleepClockParts,
} from '../../domain/night';
import { isLateNight } from '../../domain/rules';
import { selectNightRecords, type ViewModel } from '../../application/selectors';
import { IconArrowDown, IconCamera, IconImage } from '../components/Icons';
import styles from './HeroSection.module.css';

interface HeroSectionProps {
  vm: ViewModel;
  data: LedgerData;
  playerId: PlayerId;
  offline: boolean;
  onRecord: () => void;
  onOpenNight: (nightDate: string) => void;
}

function TableDoodle() {
  return (
    <svg
      className={styles.doodle}
      viewBox="0 0 250 108"
      role="img"
      aria-label="两副碗筷，摆在 2 号桌上"
    >
      <g fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M42 48c-5-7 5-10 0-17M56 44c-5-7 5-10 0-17M150 46c-5-7 5-10 0-17M165 43c-5-7 5-10 0-17" opacity=".55" />
        <path d="M18 55h72c-2 22-16 34-36 34S20 77 18 55Z" fill="var(--paper-3)" />
        <path d="M11 55h86M35 90h38" />
        <path d="M37 65h34" opacity=".45" strokeDasharray="2 6" />
        <path d="M30 62c9 7 18 9 23 9 10 0 18-4 24-9" stroke="var(--red)" />
        <path d="M96 55l30-29M102 60l34-30" stroke="var(--ink)" strokeWidth="2.6" />
        <path d="M134 57h68c-2 21-16 33-34 33-19 0-32-12-34-33Z" fill="var(--paper-3)" />
        <path d="M127 57h82M152 90h34" />
        <path d="M150 66h36" opacity=".45" strokeDasharray="2 6" />
        <path d="M147 64c8 6 16 8 23 8 9 0 17-4 23-8" stroke="var(--brown)" />
        <path d="M222 34l15-1M222 40l15 1" />
      </g>
      <circle cx="62" cy="104" r="2.6" fill="var(--yolk)" />
      <circle cx="188" cy="10" r="2.6" fill="var(--red)" />
    </svg>
  );
}

function ReceiptRow({
  playerId,
  record,
}: {
  playerId: PlayerId;
  record: SleepRecord | undefined;
}) {
  const meta = PLAYER_META[playerId];
  if (!record) {
    return (
      <div className={styles.receiptRow}>
        <span className={styles.receiptWho}>
          <i className={`${styles.personDot} ${styles[playerId]} ${styles.lampOff}`} aria-hidden="true" />
          {meta.name}
        </span>
        <span className={styles.receiptEmpty}>还没交凭证</span>
      </div>
    );
  }

  const clock = sleepClockParts(record.sleptAt);
  const late = isLateNight(record.sleptAt);
  const timely = isSubmissionTimely(record.nightDate, record.evidence.submittedAt);
  return (
    <div className={styles.receiptRow}>
      <span className={styles.receiptWho}>
        <i className={`${styles.personDot} ${styles[playerId]} ${styles.lampOn}`} aria-hidden="true" />
        {meta.name}
      </span>
      <span className={styles.receiptWhen}>
        {clock.nextDay && <span className={styles.receiptNextDay}>次日</span>}
        <span className={styles.receiptTime}>{clock.clock}</span>
        <span className={late ? styles.receiptLate : styles.receiptCalm}>
          {late ? '过点 +1' : '准点'}
        </span>
        {!timely && <span className={styles.receiptLateSubmit}>迟交</span>}
      </span>
    </div>
  );
}

export function HeroSection({ vm, data, playerId, offline, onRecord, onOpenNight }: HeroSectionProps) {
  const records = selectNightRecords(data, vm.activeRound.id, vm.currentNight);
  const ownRecord = records[playerId];
  const partnerId = otherPlayer(playerId);
  const partnerRecord = records[partnerId];
  const anyRecord = PLAYERS.some((id) => records[id] !== undefined);
  const roundLabel = `第 ${formatRoundNumber(vm.activeRound.number)} 局`;

  return (
    <section className={styles.hero} id="top" aria-labelledby="hero-title">
      <div className={`container ${styles.heroGrid}`}>
        <div className={styles.heroCopy}>
          <p className={`kicker ${styles.heroKicker}`}>2号桌 · 两位常客的夜账</p>
          <div className={styles.heroNumberWrap} aria-hidden="true">
            <span className={styles.heroNumber}>01:00</span>
            <span className={styles.heroNumberNote}>
              打烊线
              <small>THE CUTOFF</small>
            </span>
          </div>
          <h1 id="hero-title" className={styles.heroTitle}>
            一点以后，
            <br />
            <span className={styles.heroHighlight}>算加餐。</span>
          </h1>
          <p className={styles.heroLead}>
            摸鱼和 Owen 的入睡时间，都记在这张小票上。第二天白天，各自交一张<span className={styles.nowrap}>「屏幕使用时间」</span>截图，再确认前一晚几点睡。过了 01:00 的夜，过点次数就加 1。
          </p>

          <div className={styles.heroSteps} aria-label="玩法分三步">
            <span><b>01</b> 白天截屏</span>
            <span><b>02</b> 交凭证、签时间</span>
            <span><b>03</b> 多熬的人请客</span>
          </div>

          <div className={styles.heroActions}>
            <a href="#bill" className={styles.heroBillLink}>
              先看这顿归谁
              <IconArrowDown size={17} />
            </a>
            <a href="#rules" className={styles.heroRuleLink}>先把规矩看清楚</a>
          </div>
          <TableDoodle />
        </div>

        <div className={styles.receiptCol}>
          <div className={styles.receiptStage}>
            <aside className={styles.receipt} aria-label={`${roundLabel} · 这一夜的凭证小票`}>
              <span className={styles.receiptStampStatic} aria-hidden="true">老规矩</span>

              <header className={styles.receiptHead}>
                <div>
                  <p className={styles.receiptShop}>夜宵铺 · 2号桌</p>
                  <p className={styles.receiptTable}>TABLE 02 / REGULARS: 摸鱼 &amp; OWEN</p>
                </div>
                <span className={styles.receiptSerial}>NO. {String(vm.activeRound.number).padStart(3, '0')}</span>
              </header>

              <div className={`ruleDotted ${styles.receiptRule}`} />

              <div className={styles.receiptMeta}>
                <span className={styles.receiptDate}>{formatDateWithWeekday(vm.currentNight)}</span>
                <span className={styles.receiptNightTag}>这一夜</span>
              </div>

              <div className={styles.receiptRows}>
                {PLAYERS.map((id) => (
                  <ReceiptRow key={id} playerId={id} record={records[id]} />
                ))}
              </div>

              <div className={`ruleDotted ${styles.receiptRule}`} />

              <div className={styles.receiptTotalRow}>
                <span>本轮过点</span>
                <span className={styles.receiptTotalValue}>
                  摸鱼 <b>{vm.tally.late.moyu}</b> 次 <i>·</i> Owen <b>{vm.tally.late.owen}</b> 次
                </span>
              </div>

              <button
                type="button"
                className={`btn btn--primary btn--block ${styles.receiptBtn}`}
                onClick={onRecord}
                disabled={offline}
                data-testid="hero-evidence-cta"
              >
                {ownRecord ? <IconImage size={19} /> : <IconCamera size={19} />}
                {offline ? '离线中 · 先看账本' : ownRecord ? '改我的凭证' : '交这一夜的凭证'}
              </button>

              {anyRecord && (
                <button type="button" className={styles.receiptPeek} onClick={() => onOpenNight(vm.currentNight)}>
                  {partnerRecord
                    ? `${PLAYER_META[partnerId].name} 已交，看看截图与时间`
                    : '看看这一夜已交的凭证'}
                </button>
              )}

              <p className={styles.receiptFoot}>* 有图才算凭证 · 过 01:00 才算加餐</p>
            </aside>
          </div>
          <p className={styles.currentNightNote}>
            <span aria-hidden="true">↳</span>
            现在记的是 {formatNumericDate(vm.currentNight)} 这一夜
            {ownRecord
              ? `。你已交：${sleepClockParts(ownRecord.sleptAt).clock}，${isLateNight(ownRecord.sleptAt) ? '过点 +1' : '准点'}。`
              : '，交完凭证才算入账。'}
          </p>
        </div>
      </div>

      <div className={styles.heroMargin} aria-hidden="true">
        <span>2号桌 · 深夜营业</span>
        <span>AFTER ONE · NIGHT LEDGER</span>
      </div>
    </section>
  );
}
