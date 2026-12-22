import { useEffect, useState } from 'react';
import type { LedgerStore } from '../../application/ledgerStore';
import { IconExternal } from '../components/Icons';
import styles from './Sheets.module.css';

interface EvidenceImageProps {
  store: LedgerStore;
  evidenceId: string;
  alt: string;
}

type ImageState =
  | { status: 'loading' }
  | { status: 'ready'; url: string }
  | { status: 'error'; message: string };

/** 每次打开时用当前邀请函换 10 分钟有效的签名地址；不缓存、不持久化临时链接。 */
export function EvidenceImage({ store, evidenceId, alt }: EvidenceImageProps) {
  const [state, setState] = useState<ImageState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    void store.getEvidenceUrl(evidenceId).then((result) => {
      if (cancelled) return;
      if (result.ok) setState({ status: 'ready', url: result.value });
      else setState({ status: 'error', message: result.error.message });
    });
    return () => {
      cancelled = true;
    };
  }, [store, evidenceId, attempt]);

  if (state.status === 'loading') {
    return (
      <div className={styles.detailImageState} role="status">
        <i className={styles.spinnerLight} aria-hidden="true" />
        <span>正在取凭证截图…</span>
      </div>
    );
  }

  if (state.status === 'error') {
    return (
      <div className={styles.detailImageState} role="status">
        <span>{state.message}</span>
        <button type="button" className={styles.retryLink} onClick={() => setAttempt((value) => value + 1)}>
          再取一次
        </button>
      </div>
    );
  }

  return (
    <div className={styles.detailImageWrap}>
      <img
        className={styles.detailImage}
        src={state.url}
        alt={alt}
        loading="lazy"
        onError={() => setState({ status: 'error', message: '截图加载失败，可能是链接过期了。' })}
      />
      <a className={styles.detailImageOpen} href={state.url} target="_blank" rel="noreferrer">
        打开大图
        <IconExternal size={14} />
      </a>
    </div>
  );
}
