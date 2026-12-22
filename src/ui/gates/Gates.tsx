import { useEffect, useState, type FormEvent } from 'react';
import { PLAYER_META, PLAYERS, type PlayerId } from '../../domain/model';
import type { Result } from '../../application/ports';
import { Brand } from '../components/Brand';
import { IconArrowRight, IconRefresh, IconSeat } from '../components/Icons';
import styles from './Gates.module.css';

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
        <span className={styles.topTag}>PRIVATE TABLE · 仅限两位</span>
      </header>

      <main className={`container ${styles.inviteGrid}`}>
        <div className={styles.inviteCopy}>
          <p className="kicker">INVITATION ONLY / 凭函入座</p>
          <h1 className={styles.giantTitle}>
            两位常客，
            <br />
            <span className={styles.marked}>一张夜账。</span>
          </h1>
          <p className={styles.lead}>
            这里是摸鱼和 Owen 的 2 号桌。第二天白天，各自交一张 iPhone「屏幕使用时间」截图，再确认前一晚几点睡；谁在凌晨 01:00 后入睡的次数更多，谁请对方吃饭，平局算摸鱼的。
          </p>

          <ul className={styles.facts} aria-label="2号桌的三条规矩">
            <li>
              <b>01</b>
              <span>有图才算凭证，各自交、各自签时间。</span>
            </li>
            <li>
              <b>02</b>
              <span>01:00 整不算，01:01 起才算过点。</span>
            </li>
            <li>
              <b>03</b>
              <span>次数多的人请客；平局，算摸鱼的。</span>
            </li>
          </ul>

          <div className={styles.tableMark} aria-hidden="true">
            <span className={styles.tableMarkNo}>02</span>
            <span className={styles.tableMarkText}>二号桌<br />只留两个位子</span>
          </div>
        </div>

        <div className={styles.inviteCardFrame}>
          <form className={styles.inviteCard} onSubmit={(event) => void handleSubmit(event)} noValidate>
            <div className={styles.cardHead}>
              <span>入 席 登 记</span>
              <small>ADMIT TWO · NO WALK-INS</small>
            </div>
            <div className={`ruleDotted ${styles.cardRule}`} />
            <h2 className={styles.cardTitle}>把邀请函放这儿。</h2>
            <p className={styles.cardDesc}>
              复制对方发来的整条链接（带 <code>#k=</code>），或者只贴后面的邀请码。
            </p>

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
                placeholder="https://…/after-one/#k=…"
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
              邀请函只保存在这台设备里，不会公开展示。手里没有邀请函？找摸鱼或 Owen 再发一次。
            </p>
            <span className={styles.admitStamp} aria-hidden="true">对号<br />入座</span>
          </form>
        </div>
      </main>

      <footer className={styles.foot}>
        <span>一点以后 · AFTER ONE</span>
        <span>2 号桌不是公共广场，只留两个位子。</span>
      </footer>
    </div>
  );
}

export function IdentityGate({ onPick }: { onPick: (playerId: PlayerId) => void }) {
  return (
    <div className={styles.page} id="top">
      <header className={styles.top}>
        <Brand />
        <span className={styles.topTag}>TABLE 02 · 留了位子</span>
      </header>

      <main className={`container ${styles.identityWrap}`}>
        <div className={styles.identityHead}>
          <p className="kicker">TAKE YOUR SEAT / 对号入座</p>
          <h1 className={styles.identityTitle}>
            先认领<span className={styles.marked}>你的座位。</span>
          </h1>
          <p className={styles.lead}>
            这台设备现在是谁在拿？只决定新交的凭证记在谁名下，不是账号，也不会锁死。之后可以在「账本」里换座。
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
                <span className={styles.seatNo}>{index === 0 ? 'A' : 'B'}</span>
                <span className={styles.seatLatin}>{PLAYER_META[id].latin} · 常客</span>
              </span>
              <span className={styles.seatName}>{PLAYER_META[id].name}</span>
              <span className={styles.seatNote}>{PLAYER_META[id].tableNote}</span>
              <span className={styles.seatAction}>
                我是{PLAYER_META[id].name}
                <IconArrowRight size={19} />
              </span>
            </button>
          ))}
        </div>
        <p className={styles.identityNote}>
          <span aria-hidden="true">＊</span>
          两盏灯，各交各的凭证。同一台设备只有一个人在用；换座只改本机，不会改对方已经交过的记录。
        </p>
      </main>
    </div>
  );
}

export function LoadingScreen() {
  return (
    <div className={styles.centerPage} role="status" aria-live="polite">
      <div className={styles.loadingCard}>
        <Brand />
        <div className={styles.loadingRule} aria-hidden="true" />
        <div className={styles.loadingRow}>
          <i className={styles.bigSpinner} aria-hidden="true" />
          <div>
            <strong>正在翻账本…</strong>
            <span>把 2 号桌的小票找出来</span>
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
        <Brand />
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
        <p className={styles.errorFoot}>没有缓存可以看的时候，2 号桌不会假装账本是空的。</p>
      </div>
    </div>
  );
}
