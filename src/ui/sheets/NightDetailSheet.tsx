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
  formatSubmittedAt,
  isSubmissionTimely,
  sleepClockParts,
} from '../../domain/night';
import { isLateNight } from '../../domain/rules';
import { selectNightRecords, type ViewModel } from '../../application/selectors';
import type { LedgerStore } from '../../application/ledgerStore';
import { useConfirm } from './ConfirmProvider';
import { EvidenceImage } from './EvidenceImage';
import { Sheet } from './Sheet';
import { IconCamera, IconClose, IconRefresh, IconTrash } from '../components/Icons';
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

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function PlayerEvidence({
  store,
  playerId,
  record,
  nightDate,
  isOwn,
  readOnly,
  onEditOwn,
  onDelete,
  deleting,
}: {
  store: LedgerStore;
  playerId: PlayerId;
  record: SleepRecord | undefined;
  nightDate: string;
  isOwn: boolean;
  readOnly: boolean;
  onEditOwn: () => void;
  onDelete: () => void;
  deleting: boolean;
}) {
  const meta = PLAYER_META[playerId];
  const late = record ? isLateNight(record.sleptAt) : false;
  const clock = record ? sleepClockParts(record.sleptAt) : null;
  const timely = record ? isSubmissionTimely(record.nightDate, record.evidence.submittedAt) : false;

  return (
    <article className={styles.detailCard} data-testid={`detail-card-${playerId}`}>
      <div className={styles.detailCardHead}>
        <div className={styles.detailPerson}>
          <i className={`${styles.seatDot} ${styles[playerId]}`} aria-hidden="true" />
          <span className={styles.detailName}>{meta.name}</span>
          <small>{isOwn ? '你的凭证' : '对方的凭证'}</small>
        </div>
        {record && clock ? (
          <div className={styles.detailBadges}>
            {clock.nextDay && <small>次日</small>}
            <b className={styles.detailTime}>{clock.clock}</b>
            <span className={late ? styles.recordLate : styles.recordCalm}>
              {late ? '过点 +1' : '准点'}
            </span>
            <span className={timely ? styles.timelyBadge : styles.lateBadge}>
              {timely ? '按时交' : '迟交'}
            </span>
          </div>
        ) : (
          <span className={styles.detailMissingTag}>还没交凭证</span>
        )}
      </div>

      {record ? (
        <>
          <EvidenceImage
            store={store}
            evidenceId={record.evidence.id}
            alt={`${meta.name} ${formatMonthDay(nightDate)}的屏幕使用时间凭证截图`}
          />
          <dl className={styles.detailFacts}>
            <div>
              <dt>本人确认入睡</dt>
              <dd>
                {clock?.nextDay ? '次日 ' : '当天 '}
                {clock?.clock} · {late ? '过了 01:00，记 1 次过点' : '未过 01:00，不计过点'}
              </dd>
            </div>
            <div>
              <dt>交凭证时间</dt>
              <dd>
                {formatSubmittedAt(record.evidence.submittedAt)}（北京时间）· {timely ? '按时' : '迟交，次数照算'}
              </dd>
            </div>
            <div>
              <dt>截图信息</dt>
              <dd>
                {record.evidence.width} × {record.evidence.height} · {formatBytes(record.evidence.bytes)} · 已压缩、去元数据
              </dd>
            </div>
          </dl>
          {!readOnly && isOwn && (
            <div className={styles.detailCardActions}>
              <button type="button" className="btn btn--small" disabled={deleting} onClick={onEditOwn}>
                <IconRefresh size={15} />
                重交 / 改时间
              </button>
              <button
                type="button"
                className={`btn btn--small ${styles.withdrawBtn}`}
                disabled={deleting}
                onClick={onDelete}
              >
                <IconTrash size={15} />
                {deleting ? '正在撤回…' : '撤回这张'}
              </button>
            </div>
          )}
        </>
      ) : (
        <div className={styles.detailEmpty}>
          <span className={styles.detailEmptyIcon} aria-hidden="true">
            <IconCamera size={23} />
          </span>
          <div>
            <p>
              {isOwn
                ? '这一夜你还没交截图，先交凭证才算入账。'
                : `${meta.name}还没交这一夜的凭证，等本人来交。请让本人自己交这张凭证。`}
            </p>
            {!readOnly && isOwn && (
              <button type="button" className="btn btn--small btn--primary" onClick={onEditOwn}>
                交这一夜的凭证
              </button>
            )}
          </div>
        </div>
      )}
    </article>
  );
}

export function NightDetailSheet({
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
  const titleId = 'night-detail-title';
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const round = getRound(data, roundId) ?? vm.activeRound;
  const readOnly = round.id !== vm.activeRound.id;
  const records = selectNightRecords(data, round.id, nightDate);
  const ownRecord = records[playerId];

  async function handleDelete() {
    if (!ownRecord || deleting) return;
    const approved = await confirm({
      kicker: 'TEAR OFF / 撕掉自己这张',
      title: '撤回这一夜的凭证？',
      description: `${formatMonthDay(nightDate)}这一夜，${PLAYER_META[playerId].name}的截图、入睡时间与已记次数会一起移除。${PLAYER_META[playerId === 'moyu' ? 'owen' : 'moyu'].name}交的那张不受影响，对账单会马上重算。`,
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
    <Sheet onClose={onClose} labelledBy={titleId} size="wide">
      <div className={styles.sheetHeader}>
        <div>
          <p className={`kicker ${styles.kicker}`}>
            NIGHT DETAIL / 第 {formatRoundNumber(round.number)} 局
          </p>
          <h2 id={titleId} className={styles.sheetTitle}>
            {formatDateWithWeekday(nightDate)}这一夜
          </h2>
          <p className={styles.sheetSub}>
            {readOnly
              ? '这一局已经封账，凭证只读留档。'
              : '两人各交各的截图、各自签时间。页面上只能操作自己座位的凭证；同桌的人，请别替对方代交或代改。'}
          </p>
        </div>
        <button type="button" className="iconBtn" aria-label="关闭这一夜详情" onClick={onClose}>
          <IconClose size={20} />
        </button>
      </div>

      {readOnly && (
        <p className={styles.readOnlyNote}>
          历史局只读。想补凭证或改时间，请关掉这里，切回当前局再点对应的小票。
        </p>
      )}

      <div className={styles.detailCards}>
        {PLAYERS.map((id) => (
          <PlayerEvidence
            key={id}
            store={store}
            playerId={id}
            record={records[id]}
            nightDate={nightDate}
            isOwn={id === playerId}
            readOnly={readOnly}
            onEditOwn={() => onEditOwn(nightDate)}
            onDelete={() => void handleDelete()}
            deleting={deleting}
          />
        ))}
      </div>

      {error && (
        <div className={`${styles.formError} ${styles.detailError}`} role="alert">
          {error}
        </div>
      )}

      <p className={styles.detailFootNote}>
        截图地址约 10 分钟后失效；关掉重开这张小票即可再看。凭证只用于 2 号桌内部核对，请勿外传。
      </p>
    </Sheet>
  );
}
