import { useEffect, useRef, useState } from 'react';
import {
  PLAYER_META,
  PLAYERS,
  formatRoundNumber,
  type PlayerId,
} from '../../domain/model';
import { formatMonthDay, formatNumericDate } from '../../domain/night';
import type { ViewModel } from '../../application/selectors';
import type { LedgerStore, LedgerStoreState } from '../../application/ledgerStore';
import { buildInviteUrl } from '../../application/invite';
import { copyText } from '../../lib/clipboard';
import { useConfirm } from './ConfirmProvider';
import { Sheet, useSheetClose } from './Sheet';
import { IconCheck, IconClose, IconCopy, IconRefresh, IconSettings, IconTrash } from '../components/Icons';
import styles from './Sheets.module.css';

interface SettingsSheetProps {
  store: LedgerStore;
  vm: ViewModel;
  state: LedgerStoreState;
  onClose: () => void;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
}

type BusyAction = 'rotate' | 'signOut' | null;
type CopyStatus = 'idle' | 'copied' | 'failed';

const SETTINGS_TITLE_ID = 'settings-sheet-title';

export function SettingsSheet(props: SettingsSheetProps) {
  return (
    <Sheet onClose={props.onClose} labelledBy={SETTINGS_TITLE_ID} size="wide">
      <SettingsContent {...props} />
    </Sheet>
  );
}

function SettingsContent({ store, vm, state, onClose }: SettingsSheetProps) {
  const confirm = useConfirm();
  const closeSheet = useSheetClose(onClose);
  const titleId = SETTINGS_TITLE_ID;
  const inputRef = useRef<HTMLInputElement>(null);
  const resetTimer = useRef<number | null>(null);
  const selectTimer = useRef<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<BusyAction>(null);
  const [newInviteUrl, setNewInviteUrl] = useState<string | null>(null);
  const [fallbackInviteUrl, setFallbackInviteUrl] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<CopyStatus>('idle');
  const { tally, activeRound, week } = vm;
  const currentRoundLabel = formatRoundNumber(activeRound.number);
  const weekOpenStatusLabel =
    week.status === 'open'
      ? '本周交凭证开放中'
      : week.status === 'weekend_closed'
        ? '周末封账休息中'
        : '尚未开账';

  useEffect(() => {
    return () => {
      if (resetTimer.current !== null) window.clearTimeout(resetTimer.current);
      if (selectTimer.current !== null) window.clearTimeout(selectTimer.current);
    };
  }, []);

  function markCopied() {
    setCopyStatus('copied');
    if (resetTimer.current !== null) window.clearTimeout(resetTimer.current);
    resetTimer.current = window.setTimeout(() => setCopyStatus('idle'), 2400);
  }

  async function handleCopyInvite() {
    if (!state.token) return;
    const link = newInviteUrl ?? buildInviteUrl(window.location.href, state.token);
    setError(null);
    setNotice(null);
    const copied = await copyText(link);
    if (copied) {
      markCopied();
      if (!newInviteUrl) setFallbackInviteUrl(null);
      setNotice(
        newInviteUrl
          ? '新邀请函已复制。只私聊发给对方，让他用新链接重新入座。'
          : '当前邀请函已复制。只私聊发给 2 号桌的对方，别发到群里。',
      );
      return;
    }
    setCopyStatus('failed');
    if (newInviteUrl) {
      // 只有轮换成功后的链接才是“新邀请函”，旧链接确实已经失效。
      setNotice('浏览器不让自动复制，请手动选中上面的新链接复制。');
    } else {
      setFallbackInviteUrl(link);
      setNotice('浏览器不让自动复制，请手动选中下面的当前邀请函链接复制；旧链接仍然有效。');
    }
    if (selectTimer.current !== null) window.clearTimeout(selectTimer.current);
    selectTimer.current = window.setTimeout(() => {
      selectTimer.current = null;
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 30);
  }

  async function handleRotate() {
    if (busy) return;
    const approved = await confirm({
      kicker: 'NEW INVITATION / 换一张邀请函',
      title: '让旧邀请链接立即失效？',
      description:
        '账本和已上传的截图不会丢。换新后，旧链接马上进不来；另一台设备要重新打开你发的新链接才能继续看账本、交凭证。',
      confirmLabel: '换新并让旧链接失效',
      cancelLabel: '先不换',
    });
    if (!approved) return;
    setBusy('rotate');
    setError(null);
    setNotice(null);
    const result = await store.rotateInvite();
    setBusy(null);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    const link = buildInviteUrl(window.location.href, result.value);
    setFallbackInviteUrl(null);
    setNewInviteUrl(link);
    setCopyStatus('idle');
    setNotice('邀请函已换新，旧链接立刻失效。把下面的新链接私聊发给对方重新入座。');
  }

  async function handleSignOut() {
    if (busy) return;
    const approved = await confirm({
      kicker: 'LEAVE THIS DEVICE / 退出本机',
      title: '让这台设备离席？',
      description:
        '只会清掉这台设备记住的邀请函、身份和本地缓存；云端的账本、截图与当前周完全不动。下次入座需要重新粘贴邀请链接。',
      confirmLabel: '退出这台设备',
      cancelLabel: '继续坐着',
      tone: 'danger',
    });
    if (!approved) return;
    setBusy('signOut');
    store.signOutLocal();
  }

  function changeSeat(nextPlayer: PlayerId) {
    if (nextPlayer === state.playerId) return;
    store.setPlayerId(nextPlayer);
    setNotice(`已换到${PLAYER_META[nextPlayer].name}的座位。之后交的凭证会记在这位名下，之前交过的不会改。`);
  }

  const shownInviteUrl = newInviteUrl ?? fallbackInviteUrl;
  const showingNewInvite = newInviteUrl !== null;
  const inviteBoxTitle = copyStatus === 'failed'
    ? showingNewInvite
      ? '复制没成功，请手动复制'
      : '当前邀请函（未更换）· 复制没成功'
    : showingNewInvite
      ? '新的邀请函'
      : '当前邀请函（未更换）';
  const inviteBoxTag = showingNewInvite
    ? '只发给对方 · 旧链接已失效'
    : copyStatus === 'failed'
      ? '仍然有效 · 请手动复制'
      : '仍然有效 · 只私聊发给对方';

  return (
    <>
      <div className={styles.sheetHeader}>
        <div>
          <p className={`kicker ${styles.kicker}`}>LEDGER DESK / 账本管理</p>
          <div className={styles.titleRow}>
            <span className={styles.titleAvatar} aria-hidden="true">
              <IconSettings size={20} />
            </span>
            <h2 id={titleId} className={styles.sheetTitle}>2 号桌的抽屉</h2>
          </div>
          <p className={styles.sheetSub}>账本和截图都在云端，只给摸鱼和 Owen 的邀请函看。</p>
        </div>
        <button type="button" className="iconBtn" aria-label="关闭账本管理" onClick={closeSheet}>
          <IconClose size={20} />
        </button>
      </div>

      <div className={styles.settingsIntro}>
        <span className={styles.introMark} aria-hidden="true">＊</span>
        <p>
          这台设备只记住邀请函、你的座位和一份账本缓存；交凭证需要联网。上传的截图存在受保护的云存储里，不公开展示，也不会进入浏览器缓存。
        </p>
      </div>

      <div className={styles.settingsStats} aria-label="当前账本概况">
        <div className={styles.statBox}>
          <span>当前周次</span>
          <strong>第 {currentRoundLabel} 周</strong>
        </div>
        <div className={styles.statBox}>
          <span>已入账夜</span>
          <strong>{tally.recordedNights} 夜</strong>
        </div>
        <div className={styles.statBox}>
          <span>过点总次数</span>
          <strong>{tally.totalLate} 次</strong>
        </div>
      </div>

      {notice && (
        <div className={styles.settingsNotice} role="status">
          {notice}
        </div>
      )}

      {error && (
        <div className={`${styles.formError} ${styles.settingsError}`} role="alert">
          {error}
        </div>
      )}

      <div className={styles.settingsList}>
        <section className={styles.settingRow}>
          <div className={styles.settingText}>
            <h3>这台设备是谁在拿</h3>
            <p>只影响新交的凭证记在谁名下。不是登录，也不是锁死身份；换座之后，上一张凭证仍属于原来那位。</p>
          </div>
          <div className={styles.identityChoices} role="group" aria-label="切换这台设备的座位">
            {PLAYERS.map((id) => (
              <button
                key={id}
                type="button"
                className={`${styles.seatChoice}${state.playerId === id ? ` ${styles.seatChoiceActive}` : ''}`}
                aria-pressed={state.playerId === id}
                disabled={busy !== null}
                onClick={() => changeSeat(id)}
              >
                <i className={`${styles.seatDot} ${styles[id]}`} aria-hidden="true" />
                {PLAYER_META[id].name}
              </button>
            ))}
          </div>
        </section>

        <section className={styles.settingRow}>
          <div className={styles.settingText}>
            <h3>邀请函</h3>
            <p>同一张邀请函才能进同一张桌子。只私聊发给对方，不要发到群里或公开。换新后旧链接立刻失效，账本与截图不动。</p>
          </div>
          <div className={styles.settingActions}>
            <button
              type="button"
              className={`btn btn--small ${styles.outlineDanger}`}
              disabled={busy !== null || !state.token}
              onClick={() => void handleCopyInvite()}
            >
              {copyStatus === 'copied' ? <IconCheck size={15} /> : <IconCopy size={15} />}
              {copyStatus === 'copied' ? '已复制' : '复制当前邀请函'}
              {copyStatus !== 'copied' && <span className={styles.btnGlyph} aria-hidden="true">▶</span>}
            </button>
            <button
              type="button"
              className={`btn btn--small ${styles.outlineDanger}`}
              disabled={busy !== null}
              onClick={() => void handleRotate()}
            >
              <IconRefresh size={15} />
              {busy === 'rotate' ? '正在换新…' : '换新邀请函'}
              {busy !== 'rotate' && <span className={styles.btnGlyph} aria-hidden="true">▶</span>}
            </button>
          </div>
        </section>

        {shownInviteUrl && (
          <div
            className={styles.newLinkBox}
            data-testid={showingNewInvite ? 'rotated-invite-box' : 'current-invite-fallback'}
          >
            <div className={styles.newLinkHead}>
              <strong>{inviteBoxTitle}</strong>
              <span>{inviteBoxTag}</span>
            </div>
            <div className={styles.copyRow}>
              <input
                ref={inputRef}
                type="text"
                className={styles.copyInput}
                value={shownInviteUrl}
                readOnly
                aria-label={showingNewInvite ? '新的邀请函链接' : '当前邀请函链接'}
                onFocus={(event) => event.currentTarget.select()}
              />
              <button
                type="button"
                className={`btn btn--small ${styles.outlineDanger}`}
                onClick={() => void handleCopyInvite()}
              >
                {copyStatus === 'copied' ? <IconCheck size={15} /> : <IconCopy size={15} />}
                {copyStatus === 'copied' ? '已复制' : showingNewInvite ? '复制新链接' : '复制当前链接'}
                {copyStatus !== 'copied' && <span className={styles.btnGlyph} aria-hidden="true">▶</span>}
              </button>
            </div>
            <p>
              {showingNewInvite
                ? '另一台设备要用这条新链接重新入座；入座后记得也告诉对方，别继续点旧链接。'
                : '当前邀请函没有更换，旧链接仍然有效。手动复制后私聊发给对方即可，不需要重新入座。'}
            </p>
          </div>
        )}

        <section className={`${styles.settingRow} ${styles.weekRhythmRow}`} aria-label="本周节奏说明">
          <div className={styles.settingText}>
            <div className={styles.weekRhythmHead}>
              <h3>本周节奏说明</h3>
              <span className={styles.weekRhythmBadge}>第 {currentRoundLabel} 周</span>
            </div>
            <p className={styles.weekRhythmRange}>
              本周比拼：周日 ~ 周四（共 5 夜）
            </p>
            <p className={styles.weekRhythmDates}>
              {formatMonthDay(week.startNight)}（{formatNumericDate(week.startNight)}）~ {formatMonthDay(week.endNight)}（{formatNumericDate(week.endNight)}）
            </p>
            <p className={styles.weekRhythmStatusLine}>
              当前状态：
              <span className={`${styles.weekRhythmStatus} ${week.status === 'open' ? styles.weekRhythmStatusOpen : ''}`}>
                {weekOpenStatusLabel}
              </span>
            </p>
            <ul className={styles.weekRhythmRules}>
              <li>① 周一到周五要上班，所以周日、周一、周二、周三、周四晚上熬夜算过点</li>
              <li>② 周五晚、周六晚不纳入比拼；周五 18:00 封账后已有记录只读，本人还没入账的比拼夜可在周日 18:00 前补交</li>
              <li>③ 每周日 18:00 自动开启新一周，旧周记录自动留档只读；补交只新增缺失的比拼夜，不改已有记录</li>
            </ul>
          </div>
        </section>

        <section className={`${styles.settingRow} ${styles.settingRowLast}`}>
          <div className={styles.settingText}>
            <h3>离开这张桌子</h3>
            <p>只是让这台设备退出登录态：清掉本机的邀请函、身份与缓存。云端账本、截图与当前周完全不动，下次拿邀请函重新入座。</p>
          </div>
          <div className={styles.settingActions}>
            <button
              type="button"
              className={`btn btn--small ${styles.outlineDanger}`}
              disabled={busy !== null}
              onClick={() => void handleSignOut()}
            >
              <IconTrash size={15} />
              退出本机
              <span className={styles.btnGlyph} aria-hidden="true">▶</span>
            </button>
          </div>
        </section>
      </div>

      <p className={styles.settingsFoot}>
        当前是 {PLAYER_META[state.playerId ?? 'moyu'].name} 的座位 · 所有时间按北京时间（UTC+8）记 · 规则版本 v1
      </p>
    </>
  );
}
