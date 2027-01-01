import { useEffect, useState, type FormEvent } from 'react';
import { PLAYER_META, PLAYERS, type PlayerId } from '../../domain/model';
import type { Result } from '../../application/ports';
import { Brand } from '../components/Brand';
import { IconArrowRight, IconMoon, IconRefresh, IconSeat, IconStar, IconSun } from '../components/Icons';
import { PixelDuoScene, PixelFullBody, PixelMoyu } from '../components/PixelAvatars';
import { useTheme } from '../hooks/useTheme';
import styles from './Gates.module.css';

function GateThemeButton() {
  const { theme, toggleTheme } = useTheme();
  return (
    <button
      type="button"
      className={styles.gateThemeBtn}
      onClick={toggleTheme}
      aria-label={theme === 'dark' ? '切换到开灯模式（浅色）' : '切换到关灯模式（深色）'}
      title={theme === 'dark' ? '开灯' : '关灯'}
    >
      {theme === 'dark' ? <IconSun size={22} /> : <IconMoon size={22} />}
    </button>
  );
}

interface InviteGateProps {
  message: string | null;
  onSubmit: (input: string) => Promise<Result<void>>;
}

export function InviteGate({ message, onSubmit }: InviteGateProps) {
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(message);

  useEffect(() => {
    if (message) setError(message);
  }, [message]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    const result = await onSubmit(input);
    setBusy(false);
    if (!result.ok) setError(result.error.message);
  }

  return (
    <div className={styles.page} id="top">
      <header className={styles.top}>
        <Brand />
        <div className={styles.topActions}>
          <span className={styles.topTag}>仅限两位</span>
          <GateThemeButton />
        </div>
      </header>

      <main className={`container ${styles.inviteGrid}`}>
        <div className={styles.inviteCopy}>
          <p className={`kicker ${styles.inviteKicker}`}>插入卡带 · 开启双人夜账</p>
          <h1 className={styles.giantTitle}>
            两位常客，<br className={styles.titleBreak} />
            <span className={styles.marked}>一张夜账。</span>
          </h1>
          <p className={styles.lead}>
            摸鱼和 Owen 的 2 号桌：每周日~周四比拼早睡，周五晚周六晚熬夜不计。凌晨 01:01 起算过点，次数多的人请吃饭，平局摸鱼请；每周日 18:00 自动开新一周，第二天白天记下入睡时间，截图选填、忘了也能入账。
          </p>
          <p className={styles.mobileRuleLine}>周日至周四 5 夜比拼 · 01:01 起算过点 · 平局摸鱼请 · 周末可补交遗漏</p>
          <ul className={styles.facts} aria-label="2号桌的三条规矩">
            <li><b>01</b><span>周日至周四 5 夜比拼早睡；周五 18:00 封账后已有记录只读，本人遗漏的比拼夜仍可在周日 18:00 前补交。</span></li>
            <li><b>02</b><span>01:00 整不算、01:01 起算过点；次日 18:00 前记下入睡时间算按时。截图选填，忘了也能只记时间。</span></li>
            <li><b>03</b><span>次数多的人请客，平局（含 0:0）摸鱼请；周五晚、周六晚熬夜不计数。</span></li>
          </ul>
          <div className={styles.sceneDesktop} aria-hidden="true">
            <PixelDuoScene />
          </div>
        </div>

        <div className={styles.inviteCardFrame}>
          <div className={styles.sceneMobile} aria-hidden="true">
            <div className={styles.sceneMobileCanvas}>
              <PixelDuoScene compact />
            </div>
          </div>

          <div className={styles.cartridge}>
            <div className={styles.cartTop} aria-hidden="true">
              <span className={styles.cartLabel}>CARTRIDGE · 2P</span>
              <span className={styles.cartLed} />
            </div>
            <div className={styles.cartRidges} aria-hidden="true">
              <i /><i /><i /><i /><i /><i />
            </div>
            <form className={styles.inviteCard} onSubmit={(event) => void handleSubmit(event)} noValidate>
              <div className={styles.cardHead}>
                <span>入 席 登 记</span>
                <span className={styles.cardHeadCode}>NO.02</span>
              </div>
              <h2 className={styles.cardTitle}>把邀请函放这儿。</h2>
              <p className={styles.cardDesc}>粘贴对方发来的整条邀请链接，或只贴后面的邀请码。</p>

              <div className={styles.field}>
                <label htmlFor="invite-input" className={styles.inputLabel}>邀请链接 / 邀请码</label>
                <input
                  id="invite-input"
                  type="text"
                  className={styles.inviteInput}
                  value={input}
                  onChange={(event) => {
                    setInput(event.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="粘贴邀请链接（带 #k=…）"
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? 'invite-error' : undefined}
                />
              </div>

              {error && (
                <p id="invite-error" className={styles.gateError} role="alert">
                  {error}
                </p>
              )}

              <button type="submit" className={`btn btn--primary btn--block ${styles.inviteBtn}`} disabled={busy}>
                <IconSeat size={19} />
                {busy ? '正在对暗号…' : '凭邀请函入座'}
              </button>

              <p className={styles.cardFoot}>
                手里没有链接？找摸鱼或 Owen 再发一次。
              </p>
            </form>
          </div>
        </div>
      </main>

      <footer className={styles.foot}>
        <span>一点以后 · AFTER ONE</span>
        <span>2 号桌只留两个位子。</span>
      </footer>
    </div>
  );
}

export function IdentityGate({ onPick }: { onPick: (playerId: PlayerId) => void }) {
  return (
    <div className={styles.page} id="top">
      <header className={styles.top}>
        <Brand />
        <div className={styles.topActions}>
          <span className={styles.topTag}>留了位子</span>
          <GateThemeButton />
        </div>
      </header>

      <main className={`container ${styles.identityWrap}`}>
        <div className={styles.identityHead}>
          <p className="kicker">选择你的角色 · SELECT PLAYER</p>
          <h1 className={styles.identityTitle}>先认领<span className={styles.marked}>你的座位。</span></h1>
          <p className={styles.lead}>
            这台设备是谁在用？只决定新交的凭证记在谁名下；之后随时能在右上角「账本」里换座。
          </p>
        </div>

        <div className={styles.seatGrid}>
          {PLAYERS.map((id, index) => (
            <button
              key={id}
              type="button"
              className={`${styles.seatCard} ${index === 0 ? styles.seatCardMoyu : styles.seatCardOwen}`}
              onClick={() => onPick(id)}
              data-testid={`seat-${id}`}
            >
              <span className={styles.seatTop}>
                <span className={styles.seatNo}>{index === 0 ? '1P' : '2P'}</span>
                <span className={styles.seatLatin}>
                  <span className={styles.seatCursor} aria-hidden="true">▶</span>
                  {PLAYER_META[id].latin}
                </span>
              </span>
              <span className={styles.avatarFrame}>
                {id === 'moyu' ? <PixelFullBody player="moyu" size={148} /> : <PixelFullBody player="owen" size={156} />}
              </span>
              <span className={styles.seatNameRow}>
                <span className={styles.seatName}>{index === 0 ? '1P · 摸鱼' : '2P · Owen'}</span>
                <span className={`${styles.seatBadge} ${index === 0 ? styles.seatBadgeMoyu : styles.seatBadgeOwen}`}>
                  {index === 0 ? '白毛' : '鹿角'}
                </span>
              </span>
              <span className={styles.seatHint} aria-hidden="true">点我选择</span>
              <span className={styles.seatAction}>
                <span>我是{PLAYER_META[id].name}</span>
                <IconArrowRight size={16} />
              </span>
            </button>
          ))}
        </div>
        <p className={styles.identityNote}>换座只改这台手机，不会改对方已经交过的凭证。</p>
      </main>
    </div>
  );
}

export function LoadingScreen() {
  return (
    <div className={styles.centerPage} role="status" aria-live="polite">
      <div className={styles.loadingWrap}>
        <div className={styles.loadingCard}>
          <div className={styles.loadingHead}>
            <Brand />
            <span className={styles.pixelTag}>LOADING</span>
          </div>
          <div className={styles.loadingRule} aria-hidden="true" />
          <div className={styles.loadingRow}>
            <i className={styles.bigSpinner} aria-hidden="true" />
            <div>
              <strong>正在翻账本…</strong>
              <span>把 2 号桌的小票找出来</span>
            </div>
          </div>
          <div className={styles.pixelBar} aria-hidden="true">
            <i /><i /><i /><i /><i /><i /><i /><i />
          </div>
        </div>
      </div>
    </div>
  );
}

interface ErrorScreenProps {
  message: string | null;
  busy: boolean;
  onRetry: () => void;
  onReenter: () => void;
}

export function ErrorScreen({ message, busy, onRetry, onReenter }: ErrorScreenProps) {
  return (
    <div className={styles.centerPage}>
      <div className={styles.errorCard} role="alert">
        <div className={styles.errorTop}>
          <Brand />
          <div className={styles.errorSprite} aria-hidden="true">
            <PixelMoyu size={84} mood="tired" />
          </div>
        </div>
        <p className={`kicker ${styles.errorKicker}`}>LEDGER UNAVAILABLE / 暂时断线</p>
        <h1 className={styles.errorTitle}>账本暂时没翻开。</h1>
        <p className={styles.errorText}>
          {message || '现在连不上账本。请检查网络后再试一次；已经入座的账本不会因为这次失败而丢失。'}
        </p>
        <div className={styles.errorActions}>
          <button type="button" className="btn btn--primary" disabled={busy} onClick={onRetry}>
            {busy ? <i className={styles.smallSpinner} aria-hidden="true" /> : <IconRefresh size={18} />}
            {busy ? '正在重连…' : '再试一次'}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={onReenter}>
            换一张邀请函
          </button>
        </div>
        <p className={styles.errorFoot}>
          <IconStar size={14} aria-hidden="true" />
          没有缓存可以看的时候，2 号桌不会假装账本是空的。
        </p>
      </div>
    </div>
  );
}
