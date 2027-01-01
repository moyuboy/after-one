import { useState } from 'react';
import {
  PLAYER_META,
  PLAYERS,
  formatRoundNumber,
  getRound,
  type LedgerData,
  type PlayerId,
  type SleepRecord,
} from '../../domain/model';
import {
  formatDateWithWeekday,
  formatMonthDay,
  formatNumericDate,
  formatSubmittedAt,
  isSubmissionTimely,
  recordSubmittedAt,
  sleepClockParts,
} from '../../domain/night';
import { isLateNight } from '../../domain/rules';
import { isCompetingWeekday, isNightInCompetingWeek } from '../../domain/week';
import { selectNightRecords, type ViewModel } from '../../application/selectors';
import type { LedgerStore } from '../../application/ledgerStore';
import { useConfirm } from './ConfirmProvider';
import { EvidenceImage } from './EvidenceImage';
import { Sheet, useSheetClose } from './Sheet';
import { IconArrowRight, IconCamera, IconClose, IconTrash } from '../components/Icons';
import { PixelMoyu, PixelOwen } from '../components/PixelAvatars';
import styles from './Sheets.module.css';

interface NightDetailSheetProps {
  store: LedgerStore;
  vm: ViewModel;
  data: LedgerData;
  roundId: string;
  nightDate: string;
  playerId: PlayerId;
  onClose: () => void;
  onEditOwn: (nightDate: string) => void;
  onDeleted: (nightDate: string) => void;
}

export function NightDetailSheet(props: NightDetailSheetProps) {
  return (
    <Sheet onClose={props.onClose} labelledBy="night-detail-title" size="wide">
      <NightDetailContent {...props} />
    </Sheet>
  );
}

function PlayerEvidenceCard({
  store,
  playerId,
  record,
  nightDate,
  isOwn,
}: {
  store: LedgerStore;
  playerId: PlayerId;
  record: SleepRecord | undefined;
  nightDate: string;
  isOwn: boolean;
}) {
  const meta = PLAYER_META[playerId];
  const late = record ? isLateNight(record.sleptAt) : false;
  const clock = record ? sleepClockParts(record.sleptAt) : null;
  const submittedAt = record ? recordSubmittedAt(record) : '';
  const timely = record ? isSubmissionTimely(record.nightDate, submittedAt) : false;

  return (
    <article className={styles.detailCard} data-testid={`detail-card-${playerId}`}>
      <div className={styles.detailCardHead}>
        <div className={styles.detailPerson}>
          <span
            className={`${styles.detailAvatar}${playerId === 'owen' ? ` ${styles.detailAvatarOwen}` : ''}`}
            aria-hidden="true"
          >
            {playerId === 'moyu' ? (
              <PixelMoyu size={26} mood="normal" fitParent />
            ) : (
              <PixelOwen size={26} mood="normal" fitParent />
            )}
          </span>
          <span className={styles.detailName}>{meta.name}</span>
          {isOwn && <small>你</small>}
        </div>
        {record && clock ? (
          <div className={styles.detailBadges}>
            <b className={styles.detailTime}>{clock.nextDay ? '次日 ' : ''}{clock.clock}</b>
            <span className={late ? styles.recordLate : styles.recordCalm}>
              {late ? '过点 +1' : '准点'}
            </span>
          </div>
        ) : (
          <span className={styles.detailMissingTag}>未交</span>
        )}
      </div>

      {record ? (
        <>
          {record.evidence ? (
            <EvidenceImage
              store={store}
              evidenceId={record.evidence.id}
              alt={`${meta.name} ${formatMonthDay(nightDate)}的屏幕使用时间凭证截图`}
            />
          ) : (
            <div className={styles.detailEmptyCompact} data-testid={`detail-no-photo-${playerId}`}>
              <IconCamera size={24} aria-hidden="true" />
              <p>{isOwn ? '你这一夜没留截图。' : `${meta.name}这一夜没留截图。`}</p>
              <small>只记了入睡时间，仍按这份时间入账。</small>
            </div>
          )}
          <p className={styles.detailCompactMeta}>
            <span className={timely ? styles.onTimeMark : styles.lateMark}>{timely ? '按时' : '迟交'}</span>
            {' · '}{formatSubmittedAt(submittedAt)} {record.evidence ? '交' : '记时'}
          </p>
          <p className={styles.detailSrFacts}>
            <span className="visuallyHidden">本人确认入睡：{clock?.nextDay ? '次日 ' : '当天 '}{clock?.clock}，{late ? '过点一次' : '准点'}</span>
          </p>
        </>
      ) : (
        <div className={styles.detailEmptyCompact}>
          <IconCamera size={24} />
          <p>{isOwn ? '你这一夜还没交' : `${meta.name}还没交`}</p>
        </div>
      )}
    </article>
  );
}

function NightDetailContent({
  store,
  vm,
  data,
  roundId,
  nightDate,
  playerId,
  onClose,
  onEditOwn,
  onDeleted,
}: NightDetailSheetProps) {
  const confirm = useConfirm();
  const closeSheet = useSheetClose(onClose);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const round = getRound(data, roundId) ?? vm.activeRound;
  const readOnly = round.id !== vm.activeRound.id;
  const weekClosed = !vm.canSubmit || vm.week.status !== 'open';
  const nightInCompetingWeek =
    isCompetingWeekday(nightDate) && isNightInCompetingWeek(nightDate, vm.week.startNight);
  const records = selectNightRecords(data, round.id, nightDate);
  const ownRecord = records[playerId];
  // 周末只给「这一夜还没有本人记录」的比拼夜开补交入口；已有记录仍不可改、重交或撤回。
  const weekendBackfillAllowed = !readOnly && vm.canBackfill && !ownRecord && nightInCompetingWeek;
  const canEditNight = !readOnly && nightInCompetingWeek && (vm.canSubmit || weekendBackfillAllowed);

  async function handleDelete() {
    if (!canEditNight || !ownRecord || deleting) return;
    const approved = await confirm({
      kicker: 'TEAR OFF / 撤回自己的凭证',
      title: '撤回这一夜的凭证？',
      description: `${formatMonthDay(nightDate)}这一夜，${PLAYER_META[playerId].name}的${ownRecord.evidence ? '截图、' : ''}入睡时间与次数会一起移除。${PLAYER_META[playerId === 'moyu' ? 'owen' : 'moyu'].name}交的那条不受影响。`,
      confirmLabel: '确认撤回',
      cancelLabel: '留着',
      tone: 'danger',
    });
    if (!approved) return;
    setDeleting(true);
    setError(null);
    const result = await store.deleteEvidence(nightDate);
    setDeleting(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    onDeleted(nightDate);
  }

  return (
    <>
      <div className={styles.sheetHeader}>
        <div>
          <p className={`kicker ${styles.kicker}`}>第 {formatRoundNumber(round.number)} 周 · {formatNumericDate(nightDate)}</p>
          <h2 id="night-detail-title" className={styles.sheetTitle}>
            {formatDateWithWeekday(nightDate)}这一夜
          </h2>
          {readOnly && <p className={styles.sheetSub}>这一周已经封账，留档只读</p>}
          {!readOnly && weekClosed && (
            <p className={styles.sheetSub}>
              {weekendBackfillAllowed
                ? '本周已封账 · 这一夜你还没入账，可以补交；已有记录不能改'
                : vm.week.status === 'weekend_closed'
                  ? '本周已封账，留档只读'
                  : '本周尚未开账，暂只读展示'}
            </p>
          )}
        </div>
        <button type="button" className="iconBtn" aria-label="关闭这一夜详情" onClick={closeSheet}>
          <IconClose size={20} />
        </button>
      </div>

      <div className={styles.detailGrid}>
        {PLAYERS.map((id) => (
          <PlayerEvidenceCard
            key={id}
            store={store}
            playerId={id}
            record={records[id]}
            nightDate={nightDate}
            isOwn={id === playerId}
          />
        ))}
      </div>

      {error && (
        <div className={`${styles.formError} ${styles.detailError}`} role="alert">
          {error}
        </div>
      )}

      {canEditNight ? (
        <div className={styles.stickyFooter}>
          <div className={styles.stickyActionRow}>
            <button
              type="button"
              className={`btn btn--primary ${styles.primaryAction}`}
              disabled={deleting}
              onClick={() => onEditOwn(nightDate)}
            >
              {ownRecord ? '重交 / 改时间' : weekendBackfillAllowed ? '补交这一夜' : '交这一夜的凭证'}
              <IconArrowRight size={18} />
            </button>
            {ownRecord && (
              <button
                type="button"
                className={styles.iconDeleteBtn}
                disabled={deleting}
                aria-label="撤回这张"
                title="撤回这张凭证"
                onClick={() => void handleDelete()}
              >
                <IconTrash size={18} />
                <span>撤回</span>
              </button>
            )}
          </div>
          <p className={styles.footerHint}>
              {deleting
                ? '正在撤回…'
                : !ownRecord && weekendBackfillAllowed
                  ? '周末补交只新增这一夜的时间（截图选填），会标「迟交」并计入本周比分。'
                  : '只能改自己座位的时间与截图；有图可点缩略图看原图。'}
          </p>
        </div>
      ) : (
        <p className={styles.detailFootNote}>
          {readOnly
            ? '往期封账周仅留档；有截图可点缩略图查看原图，临时地址约 10 分钟失效，重开即可刷新。'
            : weekClosed
              ? !nightInCompetingWeek
                ? '周五晚、周六晚不纳入比拼，只读留档；每周日 18:00 自动开启新一周。'
                : vm.canBackfill
                  ? '本周已封账，这一夜已有你的记录，不能改、重交或撤回；点缩略图可查看原图。'
                  : '本周已封账，只展示结果；每周日 18:00 自动开启新一周。'
              : '这一夜不在本周比拼夜（周日到周四）内，只读留档；点缩略图可查看原图。'}
        </p>
      )}
    </>
  );
}
