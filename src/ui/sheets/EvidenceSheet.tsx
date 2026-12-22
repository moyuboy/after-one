import {
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  PLAYER_META,
  type LedgerData,
  type PlayerId,
} from '../../domain/model';
import {
  addDays,
  clockOf,
  formatDateWithWeekday,
  formatLocalDateTime,
  formatMonthDay,
  isFutureSleep,
  isSubmissionTimely,
  isValidClockString,
  resolveSleptAt,
  sleepClockParts,
} from '../../domain/night';
import { isLateNight } from '../../domain/rules';
import { selectNightRecords, type ViewModel } from '../../application/selectors';
import type { LedgerStore } from '../../application/ledgerStore';
import { prepareEvidenceImage, type PreparedEvidenceImage } from '../../lib/image';
import { useNow } from '../hooks/useNow';
import { useConfirm } from './ConfirmProvider';
import { Sheet } from './Sheet';
import { IconCamera, IconClose, IconImage, IconTrash } from '../components/Icons';
import styles from './Sheets.module.css';

export const MIN_BACKFILL_NIGHT = '2025-01-01';

export interface SavedEvidenceInfo {
  nightDate: string;
  playerId: PlayerId;
  clock: string;
  late: boolean;
  timely: boolean;
  updated: boolean;
  bothDone: boolean;
}

interface EvidenceSheetProps {
  store: LedgerStore;
  vm: ViewModel;
  data: LedgerData;
  playerId: PlayerId;
  initialNight: string;
  lockNight: boolean;
  onClose: () => void;
  onSaved: (info: SavedEvidenceInfo) => void;
  onDeleted: (nightDate: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function EvidenceSheet({
  store,
  vm,
  data,
  playerId,
  initialNight,
  lockNight,
  onClose,
  onSaved,
  onDeleted,
}: EvidenceSheetProps) {
  const confirm = useConfirm();
  const now = useNow(15_000);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const timeInputRef = useRef<HTMLInputElement>(null);
  const titleId = 'evidence-sheet-title';

  const round = vm.activeRound;
  const minNight = round.startNight ?? MIN_BACKFILL_NIGHT;
  const maxNight = vm.currentNight;
  const currentWall = formatLocalDateTime(now);
  const nowClock = currentWall.slice(11, 16);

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

  const records = nightDate === initialNight ? initialRecords : selectNightRecords(data, round.id, nightDate);
  const existing = records[playerId];
  const otherId: PlayerId = playerId === 'moyu' ? 'owen' : 'moyu';
  const otherRecord = records[otherId];
  const meta = PLAYER_META[playerId];
  const isCurrentNight = nightDate === vm.currentNight;

  const normalizedClock = isValidClockString(clock) ? clock : null;
  const previewSleptAt = normalizedClock ? resolveSleptAt(nightDate, normalizedClock) : null;
  const previewFuture = previewSleptAt ? isFutureSleep(previewSleptAt, now) : false;
  const previewLate = previewSleptAt ? isLateNight(previewSleptAt) : null;
  const previewParts = previewSleptAt ? sleepClockParts(previewSleptAt) : null;

  async function changeNight(nextNight: string) {
    if (nextNight === nightDate || lockNight) return;
    if (nextNight < minNight || nextNight > maxNight) {
      setFormError('这一夜不在本局可记的范围内，换一个日期吧。');
      return;
    }
    const hasDraft = normalizedClock !== (baselineClock || null) || image !== null;
    if (hasDraft) {
      const approved = await confirm({
        title: '换到另一夜？',
        description: '已经填的时间或选好的截图不会带过去，换了日期就要重新填。',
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
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setImageError(null);
    setFormError(null);
    setProcessing(true);
    try {
      const prepared = await prepareEvidenceImage(file);
      setImage(prepared);
    } catch (error) {
      setImage(null);
      setImageError(error instanceof Error ? error.message : '这张截图处理失败，请换一张再试。');
    } finally {
      setProcessing(false);
    }
  }

  function useNowClock() {
    if (!isCurrentNight) return;
    setClock(nowClock);
    setFormError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || processing) return;
    setFormError(null);

    if (!normalizedClock) {
      setFormError('先填一个入睡时间，再交凭证。时间按分钟记，比如 01:26。');
      timeInputRef.current?.focus();
      return;
    }
    if (!image) {
      setFormError('还差一张「屏幕使用时间」截图。先选一张截图，再交凭证。');
      return;
    }
    const sleptAt = resolveSleptAt(nightDate, normalizedClock);
    if (isFutureSleep(sleptAt, now)) {
      setFormError('这个入睡时间还没到，不能提前替未来的自己签字。请检查时间或等到了再交。');
      timeInputRef.current?.focus();
      return;
    }
    if (nightDate > vm.currentNight) {
      setFormError('这一夜还没到，不能提前开单。');
      return;
    }

    setSubmitting(true);
    const hadExisting = existing !== undefined;
    const bothDone = otherRecord !== undefined;
    const result = await store.submitEvidence(round.id, nightDate, normalizedClock, {
      bytes: image.bytes,
      width: image.width,
      height: image.height,
    });

    if (!result.ok) {
      setSubmitting(false);
      setFormError(
        result.error.code === 'NETWORK'
          ? '没交上：现在连不上账本。图片和填写内容都还在，联网后再点一次。'
          : result.error.message,
      );
      return;
    }

    const latest = store.getState().snapshot?.data;
    const saved = latest ? selectNightRecords(latest, round.id, nightDate)[playerId] : undefined;
    const timely = saved ? isSubmissionTimely(nightDate, saved.evidence.submittedAt) : true;
    setSubmitting(false);
    onSaved({
      nightDate,
      playerId,
      clock: normalizedClock,
      late: isLateNight(sleptAt),
      timely,
      updated: hadExisting,
      bothDone,
    });
  }

  async function handleDelete() {
    if (submitting || processing || !existing) return;
    const approved = await confirm({
      kicker: 'TEAR OFF / 撕掉这一张',
      title: '撤回这张凭证？',
      description: `${formatMonthDay(nightDate)}这一夜，${meta.name}的截图、入睡时间与已记次数会一起移除，对账单马上重算。对方交的那张不会受影响。`,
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
  const submitLabel = submitting
    ? '正在交凭证…'
    : processing
      ? '正在处理截图…'
      : existing
        ? '重新交这张凭证'
        : '交凭证，记下这一夜';

  return (
    <Sheet onClose={onClose} labelledBy={titleId} size="default">
      <div className={styles.sheetHeader}>
        <div>
          <p className={`kicker ${styles.kicker}`}>
            {lockNight ? 'NIGHT SLIP / REISSUE' : 'NIGHT SLIP / UPLOAD'}
          </p>
          <h2 id={titleId} className={styles.sheetTitle}>
            {lockNight ? '重交这张小票' : '交这一夜的凭证'}
          </h2>
          <p className={styles.sheetSub}>
            {meta.name} · {existing ? '已有凭证，重交会替换旧图与旧时间' : '有图、有时间，才算入账'}
          </p>
        </div>
        <button type="button" className="iconBtn" aria-label="关闭交凭证弹层" onClick={onClose}>
          <IconClose size={20} />
        </button>
      </div>

      <form className={styles.form} onSubmit={handleSubmit} noValidate>
        <div className={styles.dateBlock}>
          <div className={styles.dateTop}>
            <label htmlFor="evidence-night" className={styles.fieldLabel}>哪一夜</label>
            <span className={styles.seatChip}>
              <i className={`${styles.seatDot} ${styles[playerId]}`} aria-hidden="true" />
              你的座位：{meta.name}
            </span>
          </div>

          <div className={styles.dateControls}>
            <input
              id="evidence-night"
              type="date"
              className={styles.dateInput}
              value={nightDate}
              min={minNight}
              max={maxNight}
              disabled={lockNight || submitting}
              onChange={(event) => void changeNight(event.target.value)}
            />
            {!lockNight && (
              <div className={styles.quickDates} role="group" aria-label="快速选择夜晚">
                <button
                  type="button"
                  className={styles.quickBtn}
                  aria-pressed={nightDate === vm.currentNight}
                  onClick={() => void changeNight(vm.currentNight)}
                >
                  当前这一夜
                </button>
                <button
                  type="button"
                  className={styles.quickBtn}
                  aria-pressed={nightDate === addDays(vm.currentNight, -1)}
                  disabled={addDays(vm.currentNight, -1) < minNight}
                  onClick={() => void changeNight(addDays(vm.currentNight, -1))}
                >
                  前一晚
                </button>
              </div>
            )}
          </div>
          <p className={styles.fieldHint}>
            {lockNight
              ? `这一张从夜账小票点开，只改 ${formatMonthDay(nightDate)}；要换夜，请合上后点别的小票。`
              : '18:00 开夜，到第二天 17:59 都算这一夜；凌晨的入睡时间会自动归到次日早上，仍记在这一夜。'}
          </p>
          <div className={styles.pickedNightLine} aria-live="polite">
            <span>正在记</span>
            <strong>{dateLabel}</strong>
            <span>这一夜</span>
            {nightDate === vm.currentNight && <em>当前</em>}
          </div>
        </div>

        <div className={styles.timeBlock}>
          <div className={styles.blockHead}>
            <span className={styles.fieldLabel}>昨晚几点睡的</span>
            <span className={styles.blockHint}>按实际放下手机、准备入睡的时间填，按分钟记</span>
          </div>

          <div className={`${styles.sleeperCard}${previewFuture ? ` ${styles.sleeperCardFuture}` : ''}`}>
            <div className={styles.sleeperHead}>
              <span className={styles.sleeperName}>
                <i className={`${styles.seatDot} ${styles[playerId]}`} aria-hidden="true" />
                {meta.name}
              </span>
              {normalizedClock === null ? (
                <span className={styles.previewNone}>还没签时间</span>
              ) : previewFuture ? (
                <span className={styles.previewFuture}>还没到这个点</span>
              ) : previewLate ? (
                <span className={styles.previewLate}>过点 +1</span>
              ) : (
                <span className={styles.previewCalm}>准点，不记过点</span>
              )}
            </div>

            <div className={styles.timeControlRow}>
              <label className={styles.timeInputWrap}>
                <span className="visuallyHidden">{meta.name}的入睡时间</span>
                <input
                  ref={timeInputRef}
                  type="time"
                  className={styles.timeInput}
                  data-testid={`time-input-${playerId}`}
                  value={clock}
                  step={60}
                  disabled={submitting}
                  onChange={(event) => {
                    setClock(event.target.value);
                    setFormError(null);
                  }}
                />
              </label>
              {isCurrentNight && (
                <button
                  type="button"
                  className={`btn btn--small ${styles.nowBtn}`}
                  disabled={submitting}
                  onClick={useNowClock}
                >
                  用此刻 {nowClock}
                </button>
              )}
            </div>

            {previewSleptAt && previewParts && !previewFuture && (
              <p className={styles.timePreview}>
                计入 {previewParts.nextDay ? '次日 ' : '当天 '}
                <b>{previewParts.clock}</b>
                {' · '}
                {previewLate ? '已过早睡线，记 1 次过点' : '仍在线内，不算过点'}
              </p>
            )}
            {previewFuture && (
              <p className={`${styles.timePreview} ${styles.timePreviewError}`}>
                现在是北京时间 {nowClock}，这个时间还没发生，不能提前签字。
              </p>
            )}
          </div>
        </div>

        <div className={styles.uploadBlock}>
          <div className={styles.blockHead}>
            <span className={styles.fieldLabel}>屏幕使用时间截图</span>
            <span className={styles.blockHint}>有图才算凭证 · 第二天 18:00 前交算按时</span>
          </div>

          <input
            ref={fileInputRef}
            id="evidence-file"
            type="file"
            accept="image/*"
            className={styles.hiddenFile}
            onChange={(event) => void handleFile(event)}
            tabIndex={-1}
          />

          {image ? (
            <div className={styles.fileChosen}>
              <div className={styles.filePreview}>
                <img src={image.dataUrl} alt={`${meta.name}选中的屏幕使用时间截图预览`} />
              </div>
              <div className={styles.fileInfo}>
                <p className={styles.fileName}>{image.originalName || '屏幕使用时间截图'}</p>
                <p className={styles.fileMeta}>
                  {image.width} × {image.height} · {formatBytes(image.byteLength)} · 已压缩并去掉图片元数据
                </p>
                <div className={styles.fileActions}>
                  <button
                    type="button"
                    className="btn btn--small"
                    disabled={processing || submitting}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <IconImage size={15} />
                    换一张
                  </button>
                  <span className={styles.readyMark}>截图已就绪</span>
                </div>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className={`${styles.uploadBox}${imageError ? ` ${styles.uploadBoxError}` : ''}`}
              disabled={processing || submitting}
              onClick={() => fileInputRef.current?.click()}
            >
              <span className={styles.uploadIcon} aria-hidden="true">
                {processing ? <i className={styles.spinnerDark} /> : <IconCamera size={24} />}
              </span>
              <span className={styles.uploadText}>
                <b>{processing ? '正在压缩截图…' : '选一张屏幕使用时间截图'}</b>
                <small>iPhone 设置 → 屏幕使用时间；支持 PNG / JPG / WebP / HEIC，单张上限 20MB</small>
              </span>
            </button>
          )}

          {imageError && (
            <p className={styles.inlineError} role="alert">{imageError}</p>
          )}
          <p className={styles.privacyNote}>
            <span aria-hidden="true">＊</span>
            截图仅在 2 号桌内部用作凭证，不会公开展示；上传前请先裁掉或挡住不想让对方看到的通知内容。
          </p>
        </div>

        {formError && (
          <div className={styles.formError} role="alert">
            {formError}
          </div>
        )}

        {existing && (
          <p className={styles.resubmitNote}>
            这张凭证已经入账（{formatMonthDay(nightDate)} · {clockOf(existing.sleptAt)}）。
            {existing.evidence.submittedAt ? ` 上次交于 ${isSubmissionTimely(nightDate, existing.evidence.submittedAt) ? '按时' : '迟交'}。` : ''}
            {' '}重交需要重新选图，旧图和旧记录会被替换。
          </p>
        )}

        <div className={styles.sheetActions}>
          <button type="button" className="btn" disabled={submitting} onClick={onClose}>
            先不合上
          </button>
          <button
            type="submit"
            className={`btn btn--primary ${styles.primaryAction}`}
            disabled={submitting || processing}
            aria-busy={submitting || processing}
            data-testid="evidence-submit"
          >
            {(submitting || processing) && <i className={styles.spinner} aria-hidden="true" />}
            {submitLabel}
          </button>
        </div>

        {existing && (
          <button
            type="button"
            className={styles.dangerLink}
            disabled={submitting || processing}
            onClick={() => void handleDelete()}
          >
            <IconTrash size={15} />
            撤回这张凭证（{meta.name} · {formatMonthDay(nightDate)}）
          </button>
        )}
      </form>
    </Sheet>
  );
}
