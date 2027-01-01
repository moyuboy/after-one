import { useEffect, useState } from 'react';
import {
  PLAYER_META,
  PLAYERS,
  formatRoundNumber,
  type LedgerData,
  type PlayerId,
  type SleepRecord,
} from '../../domain/model';
import {
  addDays,
  formatDateWithWeekday,
  formatNumericDate,
  formatSubmittedAt,
  isSubmissionTimely,
  recordSubmittedAt,
  sleepClockParts,
  weekdayLabel,
} from '../../domain/night';
import { isLateNight } from '../../domain/rules';
import { tallyRound, type NightTally } from '../../domain/tally';
import { isCompetingWeekday, isNightInCompetingWeek } from '../../domain/week';
import { selectMissedNights, type RecentNight, type ViewModel } from '../../application/selectors';
import { IconCamera } from '../components/Icons';
import { PixelMoyu, PixelOwen } from '../components/PixelAvatars';
import styles from './LedgerSection.module.css';

interface LedgerSectionProps {
  vm: ViewModel;
  data: LedgerData;
  playerId?: PlayerId;
  onRecord: () => void;
  onOpenNight: (roundId: string, nightDate: string) => void;
  onOpenReport?: (roundId: string) => void;
  onOpenYearbook?: () => void;
}

type LedgerView = 'recent' | 'all';

function MiniAvatar({ playerId }: { playerId: PlayerId }) {
  return (
    <span className={styles.miniAvatar} aria-hidden="true">
      {playerId === 'moyu' ? <PixelMoyu size={32} fitParent /> : <PixelOwen size={32} fitParent />}
    </span>
  );
}

function recordAria(record: SleepRecord | undefined, canSubmit: boolean): string {
  if (!record) return canSubmit ? '还没交凭证' : '未交凭证';
  const clock = sleepClockParts(record.sleptAt);
  return `${clock.nextDay ? '次日 ' : ''}${clock.clock}，${isLateNight(record.sleptAt) ? '过点一次' : '准点'}${record.evidence ? '' : '，未留截图'}`;
}

function Ticket({
  night,
  canSubmit,
  canBackfill,
  playerId,
  onOpen,
}: {
  night: RecentNight;
  canSubmit: boolean;
  canBackfill: boolean;
  playerId?: PlayerId;
  onOpen: () => void;
}) {
  const label = `${formatDateWithWeekday(night.nightDate)}这一夜：${PLAYERS.map(
    (id) => `${PLAYER_META[id].name} ${recordAria(night.records[id], canSubmit)}`,
  ).join('；')}。点击查看`;
  const inCompetition = isCompetingWeekday(night.nightDate);
  const ownMissing = canBackfill && playerId !== undefined && night.records[playerId] === undefined && inCompetition;
  const actionLabel = ownMissing
    ? night.recordedCount === 0
      ? '去补交'
      : '查看 / 补交'
    : !canSubmit
      ? '查看这一夜'
      : night.recordedCount === 0
        ? '去补凭证'
        : night.complete
          ? '查看 / 修改'
          : '查看 / 补交';

  return (
    <li className={styles.ticketItem}>
      <button
        type="button"
        className={`${styles.ticket}${night.isCurrent ? ` ${styles.ticketCurrent}` : ''}${night.recordedCount === 0 ? ` ${styles.ticketQuiet}` : ''}`}
        onClick={onOpen}
        aria-label={label}
        data-testid={`night-ticket-${night.nightDate}`}
      >
        <span className={styles.ticketMain}>
          <span className={styles.ticketTop}>
            <span className={styles.ticketDate}>{formatNumericDate(night.nightDate)}</span>
            <span className={styles.ticketWeekday}>{weekdayLabel(night.nightDate)}</span>
          </span>
          <span className={styles.flagRow}>
            <span className={inCompetition ? styles.competeFlag : styles.restFlag}>
              {inCompetition ? '比拼夜' : '早睡夜'}
            </span>
            {night.isCurrent && <span className={styles.currentFlag}>当前夜</span>}
          </span>

          {PLAYERS.map((id) => {
            const record = night.records[id];
            if (!record) {
              return (
                <span key={id} className={styles.ticketRow}>
                  <span className={styles.ticketWho}>
                    <MiniAvatar playerId={id} />
                    {PLAYER_META[id].name}
                  </span>
                  <span className={styles.ticketMissing}>
                    {canBackfill && id === playerId && inCompetition ? '待补交' : canSubmit ? '待交' : '未交'}
                  </span>
                </span>
              );
            }
            const clock = sleepClockParts(record.sleptAt);
            const late = isLateNight(record.sleptAt);
            const timely = isSubmissionTimely(record.nightDate, recordSubmittedAt(record));
            return (
              <span key={id} className={styles.ticketRow}>
                <span className={styles.ticketWho}>
                  <MiniAvatar playerId={id} />
                  {PLAYER_META[id].name}
                </span>
                <span className={styles.ticketWhen}>
                  {clock.nextDay && <small>次日</small>}
                  <b>{clock.clock}</b>
                  <em className={late ? styles.miniLate : styles.miniCalm}>{late ? '+1' : '准点'}</em>
                  {!timely && <i className={styles.miniLateFlag}>迟</i>}
                  {!record.evidence && <span className={styles.ticketMissing}>没留图</span>}
                </span>
              </span>
            );
          })}

          <span className={styles.ticketStatus}>
            <span className={night.recordedCount === 0 ? styles.ticketStatusEmpty : styles.ticketStatusText}>
              {night.complete
                ? '凭证齐了'
                : ownMissing
                  ? night.recordedCount === 0
                    ? '这晚你还没入账，可补交'
                    : '你还没交，可补交'
                  : night.recordedCount === 0
                    ? canSubmit
                      ? '空着，点此补交'
                      : '这晚空着'
                    : '还差一位'}
            </span>
          </span>
        </span>

        {/* 贯穿整卡宽度的底部操作条：一眼看出这张卡能按 */}
        <span className={styles.ticketBottom}>
          <span className={styles.ticketActionText}>{actionLabel}</span>
          <span className={styles.ticketArrow} aria-hidden="true">▶</span>
        </span>
      </button>
    </li>
  );
}

function RecordNight({
  night,
  editable,
  onOpen,
}: {
  night: NightTally;
  editable: boolean;
  onOpen: () => void;
}) {
  const pendingNames = night.pendingPlayers.map((id) => PLAYER_META[id].name).join('、');
  return (
    <li className={styles.recordRow}>
      <div className={styles.recordDate}>
        <strong>{formatNumericDate(night.nightDate)}</strong>
        <span>{weekdayLabel(night.nightDate)}</span>
      </div>

      <div className={styles.recordPlayers}>
        {PLAYERS.map((id) => {
          const record = night.records[id];
          return (
            <div key={id} className={styles.recordPlayer}>
              <span className={styles.recordWho}>
                <MiniAvatar playerId={id} />
                {PLAYER_META[id].name}
              </span>
              {record ? (
                <span className={styles.recordWhen}>
                  <span className={styles.recordTimeWrap}>
                    {sleepClockParts(record.sleptAt).nextDay && <small>次日</small>}
                    <b>{sleepClockParts(record.sleptAt).clock}</b>
                  </span>
                  <em className={isLateNight(record.sleptAt) ? styles.recordLate : styles.recordCalm}>
                    {isLateNight(record.sleptAt) ? '过点 +1' : '准点'}
                  </em>
                  <span className={styles.recordSubmit}>
                    {formatSubmittedAt(recordSubmittedAt(record))} {record.evidence ? '交' : '记时'}
                    <i className={isSubmissionTimely(night.nightDate, recordSubmittedAt(record)) ? styles.onTimeMark : styles.lateMark}>
                      {isSubmissionTimely(night.nightDate, recordSubmittedAt(record)) ? '按时' : '迟交'}
                    </i>
                  </span>
                </span>
              ) : (
                <span className={styles.recordMissing}>这一夜还没交凭证</span>
              )}
            </div>
          );
        })}
      </div>

      <div className={styles.recordActions}>
        <span className={night.complete ? styles.recordStatusDone : styles.recordStatusPending}>
          {night.complete ? '两位都交了' : editable ? `还差 ${pendingNames}` : `${pendingNames}未交`}
        </span>
        <button type="button" className={`btn btn--small ${styles.recordOpenBtn}`} onClick={onOpen}>
          {editable ? '看 / 改凭证' : '看凭证'}
        </button>
      </div>
    </li>
  );
}

export function LedgerSection({ vm, data, playerId, onRecord, onOpenNight, onOpenReport, onOpenYearbook }: LedgerSectionProps) {
  const [view, setView] = useState<LedgerView>('recent');
  const [selectedRoundId, setSelectedRoundId] = useState(vm.activeRound.id);

  useEffect(() => {
    setSelectedRoundId(vm.activeRound.id);
  }, [vm.activeRound.id]);

  const selectedRound = data.rounds.find((round) => round.id === selectedRoundId) ?? vm.activeRound;
  const selectedIsActive = selectedRound.id === vm.activeRound.id;
  const selectedEditable = selectedIsActive && vm.canSubmit;
  const selectedTally = selectedIsActive
    ? vm.tally
    : tallyRound(
        selectedRound.startNight === null
          ? data
          : {
              ...data,
              records: data.records.filter(
                (record) =>
                  record.roundId !== selectedRound.id ||
                  (isCompetingWeekday(record.nightDate) &&
                    isNightInCompetingWeek(record.nightDate, selectedRound.startNight!)),
              ),
            },
        selectedRound.id,
      );
  const activeTally = vm.tally;
  const hasNoActiveRecords = !activeTally.hasRecords;
  const weekStatus = vm.week.status;
  const isNotStarted = weekStatus === 'not_started';
  const isWeekendClosed = weekStatus === 'weekend_closed';
  const nextSunday = formatNumericDate(addDays(vm.week.startNight, 7));
  const nextWeekNumber = formatRoundNumber(vm.activeRound.number + 1);
  const missedNights = vm.canBackfill && playerId ? selectMissedNights(data, vm.activeRound, playerId) : [];
  const canBackfillNow = missedNights.length > 0;
  const selectedCanReport = !selectedIsActive || vm.week.status === 'weekend_closed' || selectedTally.hasRecords;

  return (
    <section className={styles.ledger} id="ledger" aria-labelledby="ledger-title">
      <div className="container">
        <header className={styles.head}>
          <div className={styles.headCopy}>
            <p className="kicker">MEMORY CARD · 存档槽 / 夜账明细</p>
            <h2 id="ledger-title" className={`sectionTitle ${styles.title}`}>每一夜，都留着存档。</h2>
            <p className="sectionLead">
              {isNotStarted
              ? '本周只算周日~周四 5 个比拼夜，周五晚、周六晚不纳入过点。开账后记下入睡时间就存进这里，截图选填：不晚于次日 18:00（含整点）交算按时，晚交能补，标个「迟交」。'
                : isWeekendClosed
                  ? canBackfillNow
                    ? `本周已封账：已有记录只读；你还有 ${missedNights.length} 个比拼夜没入账，可在 ${nextSunday} 周日 18:00 前点开补交。补交按实际时间标「迟交」并计入本周比分；周五晚、周六晚不纳入过点。`
                    : '本周已封账：点开存档卡可回看记录与已留截图；周五晚、周六晚不纳入过点。下周日 18:00 自动开启新一周。'
                  : '本周只算周日~周四 5 个比拼夜，周五晚、周六晚不纳入过点。点开存档卡可看记录、补截图或记时间：不晚于次日 18:00（含整点）交算按时，晚交能补，标个「迟交」。'}
            </p>
          </div>

          <div className={styles.controls}>
            <div className={styles.tabs} role="group" aria-label="夜账视图">
              <button
                type="button"
                className={styles.tab}
                aria-pressed={view === 'recent'}
                onClick={() => setView('recent')}
              >
                本周 5 夜
              </button>
              <button
                type="button"
                className={styles.tab}
                aria-pressed={view === 'all'}
                onClick={() => setView('all')}
              >
                全部记录
              </button>
            </div>
            {vm.canSubmit ? (
              <button
                type="button"
                className={`btn btn--small btn--primary ${styles.ledgerCta}`}
                onClick={onRecord}
                data-testid="ledger-evidence-cta"
              >
                <IconCamera size={16} />
                交凭证
              </button>
            ) : (
              <>
                <span className={styles.ledgerClosedTag} data-testid="ledger-week-tag">
                  {isNotStarted ? `${formatNumericDate(vm.week.startNight)} 开账` : '本周已封账'}
                </span>
                {canBackfillNow && (
                  <button
                    type="button"
                    className={`btn btn--small btn--primary ${styles.ledgerCta}`}
                    onClick={onRecord}
                    data-testid="ledger-backfill-cta"
                  >
                    <IconCamera size={16} />
                    补交遗漏（{missedNights.length} 夜）
                  </button>
                )}
              </>
            )}
          </div>
        </header>

        {view === 'recent' ? (
          <div className={styles.recentPanel}>
            {hasNoActiveRecords && (
              isNotStarted ? (
                <div className={styles.emptyNote} data-testid="ledger-week-preview">
                  <span className={styles.emptyMark} aria-hidden="true">待</span>
                  <p>
                    <b>
                      第 {formatRoundNumber(vm.activeRound.number)} 周 · {formatNumericDate(vm.week.startNight)} 周日 18:00 开账
                    </b>
                    本周只比拼周日~周四这 5 夜，周五晚、周六晚不纳入。开账后第二天白天，就能来交第一张「屏幕使用时间」凭证。
                  </p>
                  <ul className={styles.openingSchedule} aria-label="本周比拼夜预告">
                    {vm.weekNights.map((day) => (
                      <li key={day}>
                        <span>{weekdayLabel(day)}</span>
                        <b>{formatNumericDate(day)}</b>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className={styles.emptyNote}>
                  <span className={styles.emptyMark} aria-hidden="true">空</span>
                  <p>
                    {isWeekendClosed ? (
                      <>
                        <b>第 {formatRoundNumber(vm.activeRound.number)} 周已封账 · 这一周没人交凭证</b>
                        已有记录不能改；你还没入账的比拼夜可在 {nextSunday} 周日 18:00 前补交，按实际提交时间标「迟交」并计入本周比分。之后自动开启第 {nextWeekNumber} 周。
                      </>
                    ) : (
                      <>
                        <b>本周还没开单。</b>
                        点本周任意一个比拼夜（周日~周四），把第一张「屏幕使用时间」凭证交上；两张存档都写好，这夜才算记齐。周五晚、周六晚不收凭证。
                      </>
                    )}
                  </p>
                  {vm.canSubmit && (
                    <button type="button" className={`btn btn--small ${styles.emptyCta}`} onClick={onRecord}>
                      去交第一张 ▶
                    </button>
                  )}
                  {!vm.canSubmit && canBackfillNow && (
                    <button type="button" className={`btn btn--small ${styles.emptyCta}`} onClick={onRecord}>
                      补交遗漏（{missedNights.length} 夜） ▶
                    </button>
                  )}
                </div>
              )
            )}
            <ul className={styles.ticketGrid} aria-label="近七夜小票">
              {vm.recentNights.map((night) => (
                <Ticket
                  key={night.nightDate}
                  night={night}
                  canSubmit={vm.canSubmit}
                  canBackfill={vm.canBackfill}
                  playerId={playerId}
                  onOpen={() => onOpenNight(vm.activeRound.id, night.nightDate)}
                />
              ))}
            </ul>
            <p className={styles.gridFoot}>
              第 {formatRoundNumber(vm.activeRound.number)} 周 · 本周已入账 {activeTally.recordedNights} / 5 夜 · 过点共 {activeTally.totalLate} 次（只计周日~周四）
            </p>
          </div>
        ) : (
          <div className={styles.allPanel}>
            <div className={styles.allToolbar}>
              <label className={styles.roundSelectWrap}>
                <span>查看哪一周</span>
                <select
                  className={styles.roundSelect}
                  value={selectedRound.id}
                  onChange={(event) => setSelectedRoundId(event.target.value)}
                  aria-label="选择周次"
                >
                  {vm.roundOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      第 {formatRoundNumber(option.number)} 周{option.active ? ' · 当前' : ' · 已封账'}（{option.nightCount} 夜）
                    </option>
                  ))}
                </select>
              </label>
              <p className={styles.allMeta}>
                第 {formatRoundNumber(selectedRound.number)} 周 · 过点 {selectedTally.late.moyu} : {selectedTally.late.owen}
                {!selectedIsActive && <span className={styles.archivedTag}>封账留档 · 只读</span>}
              </p>
            </div>

            {(onOpenReport || onOpenYearbook) && (
              <div className={styles.roundTools}>
                {onOpenReport && (
                  <button
                    type="button"
                    className={styles.roundToolBtn}
                    onClick={() => onOpenReport(selectedRound.id)}
                    disabled={!selectedCanReport}
                    data-testid="ledger-report-cta"
                  >
                    {selectedCanReport
                      ? `看第 ${formatRoundNumber(selectedRound.number)} 周周报 ▶`
                      : '封账后出周报'}
                  </button>
                )}
                {onOpenYearbook && (
                  <button
                    type="button"
                    className={styles.roundToolBtn}
                    onClick={onOpenYearbook}
                    data-testid="ledger-yearbook-cta"
                  >
                    翻同桌年鉴 ▶
                  </button>
                )}
              </div>
            )}

            {!selectedIsActive && (
              <p className={styles.archivedNote}>
                这一周已经封账，记录与截图只读；想交本周凭证请切回当前周（每周日 18:00 自动开启新一周，无需手动开新周）。
              </p>
            )}

            {selectedTally.nights.length === 0 ? (
              <div className={styles.emptyList}>
                <p>{selectedIsActive ? '这一周还没有入账的比拼夜。' : '这一周没有入账记录。'}</p>
                {selectedIsActive && (vm.canSubmit || canBackfillNow) && (
                  <button type="button" className={`btn btn--small ${styles.emptyCta}`} onClick={onRecord}>
                    {vm.canSubmit ? '去交第一张凭证 ▶' : `补交遗漏（${missedNights.length} 夜） ▶`}
                  </button>
                )}
              </div>
            ) : (
              <ul className={styles.recordList} aria-label="全部夜账记录">
                {selectedTally.nights.map((night) => (
                  <RecordNight
                    key={night.nightDate}
                    night={night}
                    editable={selectedEditable}
                    onOpen={() => onOpenNight(selectedRound.id, night.nightDate)}
                  />
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
