import {
  useCallback,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  PLAYER_META,
  formatRoundNumber,
  type LedgerData,
  type PlayerId,
} from '../../domain/model';
import {
  addDays,
  clockOf,
  formatDateWithWeekday,
  formatLocalDateTime,
  formatMonthDay,
  formatNumericDate,
  isFutureSleep,
  isSubmissionTimely,
  isValidClockString,
  recordSubmittedAt,
  resolveSleptAt,
  sleepClockParts,
} from '../../domain/night';
import { isCompetingWeekday, isNightInCompetingWeek, weekdayOfDate } from '../../domain/week';
import { isLateNight } from '../../domain/rules';
import { selectNightRecords, type ViewModel } from '../../application/selectors';
import type { LedgerStore } from '../../application/ledgerStore';
import { prepareEvidenceImage, type PreparedEvidenceImage } from '../../lib/image';
import { useNow } from '../hooks/useNow';
import { useConfirm } from './ConfirmProvider';
import { Sheet, useSheetClose } from './Sheet';
import { IconArrowRight, IconCamera, IconClose, IconImage, IconTrash } from '../components/Icons';
import { PixelMoyu, PixelOwen } from '../components/PixelAvatars';
import styles from './Sheets.module.css';

export { MIN_BACKFILL_NIGHT } from '../../application/defaultNight';

export interface SavedEvidenceInfo {
  nightDate: string;
  playerId: PlayerId;
  clock: string;
  late: boolean;
  timely: boolean;
  updated: boolean;
  bothDone: boolean;
  /** true 表示这次只改了时间、保留了原截图（如有）与原提交时间。 */
  timeOnly?: boolean;
}

interface EvidenceSheetProps {
  store: LedgerStore;
  vm: ViewModel;
  data: LedgerData;
  playerId: PlayerId;
  initialNight: string;
  lockNight: boolean;
  /** 服务端减本机的时钟校准值；表单内所有「现在」都必须使用校准后的北京时间。 */
  serverOffsetMs: number;
  onClose: () => void;
  onSaved: (info: SavedEvidenceInfo) => void;
  onDeleted: (nightDate: string) => void;
}

interface DraftHandle {
  hasDraft: () => boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const QUICK_CLOCKS = ['23:30', '00:00', '00:30', '01:00', '01:30', '02:30'] as const;
const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

export function EvidenceSheet(props: EvidenceSheetProps) {
  const draftRef = useRef<DraftHandle | null>(null);
  const hasUnsavedChanges = useCallback(() => draftRef.current?.hasDraft() ?? false, []);

  return (
    <Sheet onClose={props.onClose} labelledBy="evidence-sheet-title" size="default" hasUnsavedChanges={hasUnsavedChanges}>
      <EvidenceSheetForm {...props} draftRef={draftRef} />
    </Sheet>
  );
}

function EvidenceSheetForm({
  store,
  vm,
  data,
  playerId,
  initialNight,
  lockNight,
  serverOffsetMs,
  onClose,
  onSaved,
  onDeleted,
  draftRef,
}: EvidenceSheetProps & { draftRef: React.MutableRefObject<DraftHandle | null> }) {
  const confirm = useConfirm();
  const closeSheet = useSheetClose(onClose);
  const now = useNow(15_000, serverOffsetMs);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const timeWrapRef = useRef<HTMLDivElement>(null);
  const uploadWrapRef = useRef<HTMLDivElement>(null);

  const round = vm.activeRound;
  const minNight = vm.submitMinNight;
  const maxNight = vm.submitMaxNight;
  // 用北京时间计算「用此刻」；只在深夜时段给按钮，杜绝白天补昨夜填出 10:00 入睡。
  const beijingNow = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const clockNow = `${String(beijingNow.getUTCHours()).padStart(2, '0')}:${String(beijingNow.getUTCMinutes()).padStart(2, '0')}`;
  const nowHour = beijingNow.getUTCHours();
  const todayCalendarDate = formatLocalDateTime(now).slice(0, 10);

  const initialRecords = selectNightRecords(data, round.id, initialNight);
  const initialOwn = initialRecords[playerId];
  const initialClock = initialOwn ? clockOf(initialOwn.sleptAt) : '';

  const [nightDate, setNightDate] = useState(initialNight);
  const [clock, setClock] = useState(initialClock);
  const [baselineClock, setBaselineClock] = useState(initialClock);
  const [image, setImage] = useState<PreparedEvidenceImage | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [errorTarget, setErrorTarget] = useState<'time' | 'image' | 'date' | null>(null);

  const records = selectNightRecords(data, round.id, nightDate);
  const existing = records[playerId];
  const otherRecord = records[playerId === 'moyu' ? 'owen' : 'moyu'];
  const meta = PLAYER_META[playerId];
  const isCurrentNight = nightDate === vm.currentNight;
  // 「昨夜 / 今夜」按北京时间日历日理解：周五下午可选昨夜（周四）、今夜（周五晚）尚未到且不计比拼则不显示。
  const prevNight = addDays(todayCalendarDate, -1);
  const prevInRange =
    prevNight >= minNight &&
    prevNight <= maxNight &&
    isNightInCompetingWeek(prevNight, vm.week.startNight);
  const tonightInRange =
    todayCalendarDate >= minNight &&
    todayCalendarDate <= maxNight &&
    isNightInCompetingWeek(todayCalendarDate, vm.week.startNight);
  const availableWeekNights = vm.weekNights.filter(
    (day) =>
      day >= minNight &&
      day <= maxNight &&
      isCompetingWeekday(day) &&
      isNightInCompetingWeek(day, vm.week.startNight),
  );
  // 周末封账后只允许给尚未入账的比拼夜新增补交；已有记录依旧只读，不能改、重交或撤回。
  const backfillMode = !vm.canSubmit && vm.canBackfill;
  const backfillAllowed = backfillMode && !existing;
  const formAvailable = vm.canSubmit || backfillAllowed;
  const nightLocked = !formAvailable || submitting || processing;
  // 无论 lockNight 与否都校验该夜属于本周比拼夜且在开放区间内，非开放窗口只读（周末遗漏夜除外）。
  const canEditNight =
    formAvailable &&
    isCompetingWeekday(nightDate) &&
    isNightInCompetingWeek(nightDate, vm.week.startNight) &&
    nightDate >= minNight &&
    nightDate <= maxNight;

  const normalizedClock = isValidClockString(clock) ? clock : null;
  const previewSleptAt = normalizedClock ? resolveSleptAt(nightDate, normalizedClock) : null;
  const previewFuture = previewSleptAt ? isFutureSleep(previewSleptAt, now) : false;
  const previewLate = previewSleptAt ? isLateNight(previewSleptAt) : null;
  const previewParts = previewSleptAt ? sleepClockParts(previewSleptAt) : null;

  // 有草稿的判定：选了新截图，或时间被改过且与基线不同（新记录只看是否填了有效时间）
  // 非开放窗口只读展示，强制不算草稿，避免合上抽屉时误弹「草稿未保存」。
  const isDirty = canEditNight && (image !== null || normalizedClock !== (baselineClock || null));
  draftRef.current = { hasDraft: () => isDirty };

  const timeChangedOnly = Boolean(existing && !image);
  const timeUnchanged = normalizedClock === baselineClock;

  async function changeNight(nextNight: string) {
    if (!canEditNight || submitting || processing) return;
    if (nextNight === nightDate || lockNight) return;
    if (
      !nextNight ||
      nextNight < minNight ||
      nextNight > maxNight ||
      !isCompetingWeekday(nextNight) ||
      !isNightInCompetingWeek(nextNight, vm.week.startNight)
    ) {
      setFormError('这一夜不在本周可记的范围内，换一个日期吧。');
      setErrorTarget('date');
      return;
    }
    if (backfillMode) {
      const nextExisting = selectNightRecords(store.getState().snapshot?.data ?? data, round.id, nextNight)[playerId];
      if (nextExisting) {
        setFormError('这一夜已有记录，周末不能修改；只能补交还没入账的比拼夜。');
        setErrorTarget('date');
        return;
      }
    }
    if (isDirty) {
      const approved = await confirm({
        title: '换到另一夜？',
        description: '还没提交的时间修改或新选的截图会留在这一夜之前的状态，换过去要重新填。',
        confirmLabel: '换一晚',
        cancelLabel: '留在这晚',
      });
      if (!approved) return;
    }
    const nextExisting = selectNightRecords(store.getState().snapshot?.data ?? data, round.id, nextNight)[playerId];
    const nextClock = nextExisting ? clockOf(nextExisting.sleptAt) : '';
    setNightDate(nextNight);
    setClock(nextClock);
    setBaselineClock(nextClock);
    setImage(null);
    setImageError(null);
    setFormError(null);
    setErrorTarget(null);
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    if (!canEditNight) return;
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setImageError(null);
    setFormError(null);
    setErrorTarget(null);
    setProcessing(true);
    try {
      const prepared = await prepareEvidenceImage(file);
      setImage(prepared);
    } catch (error) {
      setImage(null);
      setImageError(error instanceof Error ? error.message : '这张截图处理失败，请换一张再试。');
      setErrorTarget('image');
    } finally {
      setProcessing(false);
    }
  }

  function showError(message: string, target: 'time' | 'image' | 'date') {
    setFormError(message);
    setErrorTarget(target);
    const node = target === 'time' ? timeWrapRef.current : target === 'image' ? uploadWrapRef.current : null;
    // 只滚动不 .focus()，避免 iOS 弹出键盘把错误提示挡住。
    window.setTimeout(() => node?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 20);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!formAvailable || !canEditNight) return;
    if (submitting || processing) return;
    setFormError(null);
    setErrorTarget(null);

    if (
      nightDate < minNight ||
      nightDate > maxNight ||
      !isCompetingWeekday(nightDate) ||
      !isNightInCompetingWeek(nightDate, vm.week.startNight)
    ) {
      showError('这一夜不在本周比拼范围内（只收周日到周四），换一夜再交。', 'date');
      return;
    }
    if (!normalizedClock) {
      showError('先填一个入睡时间。可以点下面的快捷时间，或手动选到分钟。', 'time');
      return;
    }
    const sleptAt = resolveSleptAt(nightDate, normalizedClock);
    if (isFutureSleep(sleptAt, now)) {
      showError(`这个时间还没到（现在是北京时间 ${clockNow}），不能提前签字。`, 'time');
      return;
    }
    if (nightDate > vm.currentNight) {
      showError('这一夜还没到，不能提前开单。', 'date');
      return;
    }

    setSubmitting(true);
    const hadExisting = existing !== undefined;
    const bothDone = otherRecord !== undefined;

    // 分支 A：只改时间，保留原截图（如有）与原记录时间（不会把按时交变成迟交）
    if (existing && !image) {
      if (timeUnchanged) {
        setSubmitting(false);
        closeSheet();
        return;
      }
      const result = await store.updateEvidenceTime(nightDate, normalizedClock);
      if (!result.ok) {
        setSubmitting(false);
        setFormError(
          result.error.code === 'NETWORK'
            ? '没改上：现在连不上账本。已填的时间还在，联网后再保存一次。'
            : result.error.message,
        );
        return;
      }
      const latest = store.getState().snapshot?.data;
      const saved = latest ? selectNightRecords(latest, round.id, nightDate)[playerId] : undefined;
      const timely = saved ? isSubmissionTimely(nightDate, recordSubmittedAt(saved)) : true;
      setSubmitting(false);
      onSaved({
        nightDate,
        playerId,
        clock: normalizedClock,
        late: isLateNight(sleptAt),
        timely,
        updated: true,
        bothDone,
        timeOnly: true,
      });
      return;
    }

    // 分支 B：首次记时间、更换截图、或给无图记录补图。截图可选，没图就只写时间。
    const result = await store.submitEvidence(
      round.id,
      nightDate,
      normalizedClock,
      image ? { bytes: image.bytes, width: image.width, height: image.height } : undefined,
    );

    if (!result.ok) {
      setSubmitting(false);
      setFormError(
        result.error.code === 'NETWORK'
          ? `没交上：现在连不上账本。${image ? '图片和时间都还在' : '时间还在'}，联网后再点一次。`
          : result.error.message,
      );
      return;
    }

    const latest = store.getState().snapshot?.data;
    const saved = latest ? selectNightRecords(latest, round.id, nightDate)[playerId] : undefined;
    const timely = saved ? isSubmissionTimely(nightDate, recordSubmittedAt(saved)) : true;
    setSubmitting(false);
    onSaved({
      nightDate,
      playerId,
      clock: normalizedClock,
      late: isLateNight(sleptAt),
      timely,
      updated: hadExisting,
      bothDone,
      timeOnly: false,
    });
  }

  async function handleDelete() {
    if (!canEditNight || submitting || processing || !existing) return;
    const approved = await confirm({
      kicker: 'TEAR OFF / 撤回记录',
      title: existing.evidence ? '撤回这张凭证？' : '撤回这条时间记录？',
      description: `${formatMonthDay(nightDate)}这一夜，${meta.name}的${existing.evidence ? '截图、' : ''}入睡时间与次数会一起移除；对方交的那条不受影响。`,
      confirmLabel: '确认撤回',
      cancelLabel: '留着',
      tone: 'danger',
    });
    if (!approved) return;
    setSubmitting(true);
    setFormError(null);
    const result = await store.deleteEvidence(nightDate);
    setSubmitting(false);
    if (!result.ok) {
      setFormError(result.error.message);
      return;
    }
    onDeleted(nightDate);
  }

  const dateLabel = formatDateWithWeekday(nightDate);
  const submitLabel = !canEditNight
    ? !vm.canSubmit
      ? vm.week.status === 'weekend_closed'
        ? '周末已封账 · 只看结果'
        : '尚未开账 · 周日 18:00 开'
      : '非比拼夜 · 只看结果'
      : submitting
      ? timeChangedOnly ? '正在保存时间…' : backfillAllowed ? '正在补交…' : '正在交凭证…'
      : processing
        ? '正在处理截图…'
        : timeChangedOnly
          ? '保存新时间'
          : existing
            ? existing.evidence
              ? '换图重交这张凭证'
              : '补上截图并保存'
            : backfillAllowed
              ? '补交这一夜'
              : '交凭证，记下这一夜';

  return (
    <>
      <div className={styles.sheetHeader}>
        <div>
          <h2 id="evidence-sheet-title" className={styles.sheetTitle}>
            {backfillAllowed
              ? '补交遗漏'
              : !vm.canSubmit
              ? vm.week.status === 'weekend_closed'
                ? '本周已封账'
                : '新一周还没开账'
              : lockNight
                ? '重交这张小票'
                : '交凭证'}
          </h2>
          <p className={styles.sheetSub} data-testid="evidence-night-summary">
            <b>{dateLabel}</b> · {meta.name} ·{' '}
            {canEditNight
              ? existing
                ? '已入账，可只改时间'
                : backfillAllowed
                  ? '周末补交 · 尚未入账 · 截图选填'
                  : '填好时间就能入账 · 截图选填'
              : !vm.canSubmit
                ? vm.week.status === 'weekend_closed'
                  ? '只读查看 · 封账期不改凭证'
                  : '尚未开账 · 只读预览'
                : '只读查看 · 非比拼夜不计过点'}
          </p>
        </div>
        <button type="button" className="iconBtn" aria-label="关闭交凭证弹层" onClick={closeSheet}>
          <IconClose size={20} />
        </button>
      </div>

      {!formAvailable && (
        <section
          className={`${styles.weekNoticeCard} ${
            vm.week.status === 'weekend_closed' ? styles.weekNoticeCardClosed : styles.weekNoticeCardPending
          }`}
          role="status"
          data-testid="evidence-week-notice"
        >
          {vm.week.status === 'weekend_closed' ? (
            <>
              <p className={styles.weekNoticeTitle}>本周已封账 · 周末休息</p>
              <p className={styles.weekNoticeText}>
                周末封账休息中：本周比拼结果已定格。周五晚和周六晚不纳入比拼，安心睡懒觉；下周日 18:00 自动开启新一周。
              </p>
            </>
          ) : (
            <>
              <p className={styles.weekNoticeTitle}>新一周还没开账</p>
              <p className={styles.weekNoticeText}>
                第 {formatRoundNumber(round.number)} 周尚未开账：周日晚 18:00 正式开账，周日夜过后白天就能交第一张凭证啦。
              </p>
              <p className={styles.weekNoticeMeta}>
                开账时间：{formatMonthDay(vm.week.startNight)}（{formatNumericDate(vm.week.startNight)} 周日）18:00
              </p>
              <ul className={styles.noticeSchedule} aria-label="开账后比拼夜">
                {vm.weekNights.map((day) => (
                  <li key={day}>
                    <span>{WEEKDAY_NAMES[weekdayOfDate(day)]}</span>
                    <b>{formatNumericDate(day)}</b>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {backfillAllowed && (
        <section
          className={`${styles.weekNoticeCard} ${styles.weekNoticeCardClosed}`}
          role="status"
          data-testid="evidence-backfill-notice"
        >
          <p className={styles.weekNoticeTitle}>周末可补交遗漏 · 已有记录不能改</p>
          <p className={styles.weekNoticeText}>
            这一夜你还没有入账，可以在本周日 18:00 前补记时间（截图选填）。补交只新增这一条，不会改动已交记录；会按实际时间标为「迟交」，照常计入本周比分与全勤。
          </p>
          <p className={styles.weekNoticeMeta}>已有记录的夜晚仍只读；周五、周六不纳入比拼，也不能补交往日归档周。</p>
        </section>
      )}

      {!formAvailable ? (
        <div className={styles.closedWeekFoot}>
          <p>
            {vm.week.status === 'weekend_closed'
              ? '本周凭证已经定格，不能再交、改或撤回；夜账里仍可回看每一夜的记录与已留截图。'
              : '开账前没有可填的内容，也还不讨债。到点后再来交第一张凭证，先睡个好觉。'}
          </p>
          <button type="button" className="btn btn--primary" onClick={closeSheet}>
            {vm.week.status === 'weekend_closed' ? '回去看本周结果' : '知道了，等周日开账'}
          </button>
        </div>
      ) : (
      <>
      <form className={styles.form} id="evidence-form" onSubmit={handleSubmit} noValidate>
        <fieldset className={styles.formFields} disabled={!formAvailable} aria-disabled={!formAvailable}>
        <section className={styles.dateBlock} aria-label="选择夜晚">
          <div className={styles.blockHead}>
            <label className={styles.fieldLabel} htmlFor="evidence-night">哪一夜的小票</label>
            <span className={styles.blockHint}>{lockNight ? '这一夜已锁定' : '点白色日期框可换日子 ▾'}</span>
          </div>
          <div className={styles.dateControls}>
            <input
              id="evidence-night"
              type="date"
              className={`${styles.dateInput}${errorTarget === 'date' ? ` ${styles.invalidInput}` : ''}`}
              value={nightDate}
              min={minNight}
              max={maxNight}
              disabled={lockNight || nightLocked}
              onChange={(event) => void changeNight(event.target.value)}
            />
            {!lockNight && (
              <>
                {(prevInRange || tonightInRange) && (
                  <div className={styles.quickDates} role="group" aria-label="快速选择夜晚">
                    {prevInRange && (
                      <button
                        type="button"
                        className={styles.quickBtn}
                        disabled={nightLocked}
                        aria-pressed={nightDate === prevNight}
                        onClick={() => void changeNight(prevNight)}
                      >
                        昨夜 {formatNumericDate(prevNight)}
                      </button>
                    )}
                    {tonightInRange && (
                      <button
                        type="button"
                        className={styles.quickBtn}
                        disabled={nightLocked}
                        aria-pressed={nightDate === todayCalendarDate}
                        onClick={() => void changeNight(todayCalendarDate)}
                      >
                        今夜 {formatNumericDate(todayCalendarDate)}
                      </button>
                    )}
                  </div>
                )}
                {availableWeekNights.length > 0 && (
                  <div className={styles.weekNightStrip} role="group" aria-label="本周比拼夜快捷选择">
                    {availableWeekNights.map((day) => (
                      <button
                        key={day}
                        type="button"
                        className={styles.weekNightChip}
                        aria-pressed={nightDate === day}
                        disabled={!formAvailable || day > maxNight || day < minNight || submitting || processing}
                        onClick={() => void changeNight(day)}
                      >
                        {WEEKDAY_NAMES[weekdayOfDate(day)]} {formatNumericDate(day)}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
          <p className={styles.nightInlineNote}>
            {!canEditNight
              ? vm.canSubmit
                ? '这一夜不在本周比拼夜（周日到周四）范围内，只读展示。'
                : vm.canBackfill
                  ? '周末补交只开放给尚未入账的比拼夜；这一夜已有记录，只读查看。'
                  : '交凭证窗口当前关闭，这里只读展示当晚内容。'
              : backfillAllowed
                ? '补交这一夜 · 仅新增尚未入账的记录，不改已有记录'
              : lockNight
                ? '改这一夜；要换夜可合上后点其他夜的小票。'
                : isCurrentNight
                  ? `当前夜（${formatNumericDate(vm.currentNight)} 18:00 至次日 17:59）`
                  : '补这一夜 · 次日凌晨入睡仍归这一夜'}
          </p>
        </section>

        <section className={styles.timeBlock} ref={timeWrapRef}>
          <div className={styles.blockHead}>
            <span className={styles.fieldLabel}>
              <span className={styles.labelAvatar} aria-hidden="true">
                {playerId === 'moyu' ? <PixelMoyu size={26} mood="normal" fitParent /> : <PixelOwen size={26} mood="normal" fitParent />}
              </span>
              几点睡的
            </span>
            {normalizedClock === null ? (
              <span className={styles.previewNone}>点一下选时间</span>
            ) : previewFuture ? (
              <span className={styles.previewFuture}>还没到 {clock}</span>
            ) : previewLate ? (
              <span className={styles.previewLate}>过点 +1</span>
            ) : (
              <span className={styles.previewCalm}>准点 · 不计过点</span>
            )}
          </div>

          <div className={`${styles.sleeperCard}${previewFuture || errorTarget === 'time' ? ` ${styles.sleeperCardFuture}` : ''}`}>
            <div className={styles.timeControlRow}>
              <label className={styles.timeInputWrap}>
                <span className="visuallyHidden">{meta.name}的入睡时间</span>
                <input
                  type="time"
                  className={styles.timeInput}
                  data-testid={`time-input-${playerId}`}
                  value={clock}
                  step={60}
                  disabled={!formAvailable || submitting}
                  onChange={(event) => {
                    setClock(event.target.value);
                    if (formError) setFormError(null);
                    setErrorTarget(null);
                  }}
                />
                <span className={styles.timeInputHint} aria-hidden="true">点选 ▾</span>
              </label>

              <div className={styles.timeQuickChips} role="group" aria-label="常用入睡时间">
                {/* 只有真正在深夜入睡时段（00:00–06:00）且记的是当前夜，才给“用此刻” */}
                {nowHour >= 0 && nowHour < 6 && isCurrentNight && (
                  <button
                    type="button"
                    className={`${styles.clockChip} ${clock === clockNow ? styles.clockChipActive : ''}`}
                    disabled={!formAvailable || submitting}
                    onClick={() => {
                      setClock(clockNow);
                      setFormError(null);
                    }}
                  >
                    此刻 {clockNow}
                  </button>
                )}
                {QUICK_CLOCKS.map((value) => {
                  // 如果「此刻」按钮已经显示且正好等于此刻，不重复把下面同值按钮也标黑。
                  const duplicateOfNow = nowHour >= 0 && nowHour < 6 && isCurrentNight && value === clockNow && clock === value;
                  const active = clock === value && !duplicateOfNow;
                  return (
                  <button
                    key={value}
                    type="button"
                    className={`${styles.clockChip}${active ? ` ${styles.clockChipActive}` : ''}`}
                    disabled={!formAvailable || submitting}
                    onClick={() => {
                      setClock(value);
                      setFormError(null);
                    }}
                  >
                    {value}
                  </button>
                  );
                })}
              </div>
            </div>

            {previewSleptAt && previewParts && !previewFuture && (
              <p className={styles.timePreview}>
                {previewParts.nextDay ? `次日 ${previewParts.clock}` : `当天 ${previewParts.clock}`}
                {timeChangedOnly ? ` · 只改时间，${existing?.evidence ? '保留原图和原提交时间' : '保留原记录时间'}` : ''}
              </p>
            )}
          </div>
        </section>

        <section className={styles.uploadBlock} ref={uploadWrapRef}>
          <div className={styles.blockHead}>
            <span className={styles.fieldLabel}>
              {image ? '新截图已选' : existing?.evidence ? '原截图已保留' : '屏幕使用时间截图（选填）'}
            </span>
            <span className={styles.blockHint}>
              {image
                ? existing?.evidence ? '保存后将替换原截图' : '随本次记录一起保存'
                : existing?.evidence ? '改时间不重算提交时间' : existing ? '可不传图，直接保存时间' : '忘了截图也能记时间'}
            </span>
          </div>

          <input
            ref={fileInputRef}
            id="evidence-file"
            type="file"
            accept="image/*"
            className={styles.hiddenFile}
            disabled={!formAvailable || submitting}
            onChange={(event) => void handleFile(event)}
            tabIndex={-1}
            aria-hidden="true"
          />

          {image ? (
            <div className={styles.fileChosen}>
              <div className={styles.filePreview}>
                <img src={image.dataUrl} alt={`${meta.name}选中的屏幕使用时间截图预览`} />
              </div>
              <div className={styles.fileInfo}>
                <p className={styles.fileName}>{image.originalName || '屏幕使用时间截图'}</p>
                <p className={styles.fileMeta}>
                  {formatBytes(image.byteLength)} · {existing?.evidence ? '新图将替换旧截图' : existing ? '补上这张截图' : '随本次记录一起保存'}
                </p>
                <div className={styles.fileActions}>
                  <button
                    type="button"
                    className={styles.fileActionBtn}
                    disabled={!formAvailable || processing || submitting}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <IconImage size={15} />
                    换一张
                    <span className={styles.btnGlyph} aria-hidden="true">▶</span>
                  </button>
                  {existing && (
                    <button
                      type="button"
                      className={styles.cancelImageBtn}
                      disabled={!formAvailable || processing || submitting}
                      onClick={() => setImage(null)}
                    >
                      {existing.evidence ? '不用新图，只改时间' : '暂不选图，只记时间'}
                      <span className={styles.btnGlyph} aria-hidden="true">▶</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : existing?.evidence ? (
            <div className={styles.keepImageBar}>
              <span className={styles.keepImageText}>已交截图保留不动；想换截图就点右边。</span>
              <button
                type="button"
                className={`btn btn--small ${styles.keepImageBtn}`}
                disabled={!formAvailable || processing || submitting}
                onClick={() => fileInputRef.current?.click()}
              >
                <IconCamera size={15} />
                换截图
                <span className={styles.btnGlyph} aria-hidden="true">▶</span>
              </button>
            </div>
          ) : existing ? (
            <button
              type="button"
              className={`${styles.uploadBox}${imageError || errorTarget === 'image' ? ` ${styles.uploadBoxError}` : ''}`}
              disabled={!formAvailable || processing || submitting}
              onClick={() => fileInputRef.current?.click()}
            >
              <span className={styles.uploadIcon} aria-hidden="true">
                {processing ? <i className={styles.spinnerDark} /> : <IconCamera size={22} />}
              </span>
              <span className={styles.uploadText}>
                <b>{processing ? '正在压缩截图…' : '补一张截图（选填）'}</b>
                <small>没留图也可以直接保存时间；之后想补再选一张。</small>
              </span>
              <span className={styles.uploadActionTag} aria-hidden="true">
                {processing ? '压缩中…' : '选图 ▶'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              className={`${styles.uploadBox}${imageError || errorTarget === 'image' ? ` ${styles.uploadBoxError}` : ''}`}
              disabled={!formAvailable || processing || submitting}
              onClick={() => fileInputRef.current?.click()}
            >
              <span className={styles.uploadIcon} aria-hidden="true">
                {processing ? <i className={styles.spinnerDark} /> : <IconCamera size={22} />}
              </span>
              <span className={styles.uploadText}>
                <b>{processing ? '正在压缩截图…' : '选一张屏幕使用时间截图（选填）'}</b>
                <small>忘了截图也没关系，直接填时间也能入账。支持 PNG / JPG / HEIC</small>
              </span>
              <span className={styles.uploadActionTag} aria-hidden="true">
                {processing ? '压缩中…' : '点这选图（可选）▶'}
              </span>
            </button>
          )}

          {imageError && (
            <p className={styles.inlineError} role="alert">{imageError}</p>
          )}
          {!image && (
            <p className={styles.privacyNote}>
              {existing ? '＊ 截图选填；有图存在受保护的云存储里，只在 2 号桌内查看。' : '＊ 没截图也能直接入账；有图更清楚，只在 2 号桌内查看，可先裁掉不想让对方看到的通知。'}
            </p>
          )}
        </section>
        </fieldset>
      </form>

      <div className={styles.stickyFooter}>
        {formError && (
          <div className={styles.footerError} role="alert">
            {formError}
          </div>
        )}
        <div className={styles.stickyActionRow}>
          <button
            type="submit"
            form="evidence-form"
            className={`btn btn--primary ${styles.primaryAction}`}
            disabled={!canEditNight || submitting || processing}
            aria-busy={canEditNight && (submitting || processing)}
            data-testid="evidence-submit"
          >
            {canEditNight && (submitting || processing) && <i className={styles.spinner} aria-hidden="true" />}
            {submitLabel}
            {canEditNight && !(submitting || processing) && <IconArrowRight size={18} />}
          </button>
          {existing && (
            <button
              type="button"
              className={styles.iconDeleteBtn}
              disabled={!canEditNight || submitting || processing}
              aria-label={`撤回这张凭证（${meta.name} · ${formatMonthDay(nightDate)}）`}
              title="撤回这张凭证"
              onClick={() => void handleDelete()}
            >
              <IconTrash size={18} />
              <span>撤回</span>
            </button>
          )}
        </div>
      </div>
      </>
      )}
    </>
  );
}
