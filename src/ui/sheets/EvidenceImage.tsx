import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { LedgerStore } from '../../application/ledgerStore';
import { IconClose } from '../components/Icons';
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

/**
 * 用当前邀请函换短时签名地址；不缓存临时链接。
 * 点击缩略图在页内打开全屏大图（不新开标签页，避免 iOS 丢失上下文）。
 */
export function EvidenceImage({ store, evidenceId, alt }: EvidenceImageProps) {
  const [state, setState] = useState<ImageState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [zoomed, setZoomed] = useState(false);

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

  useEffect(() => {
    if (!zoomed) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // preventDefault 阻止原生 <dialog> 的默认 Esc 关闭；stopImmediatePropagation 防其它监听。
        event.preventDefault();
        event.stopPropagation();
        if (typeof (event as Event & { stopImmediatePropagation?: () => void }).stopImmediatePropagation === 'function') {
          event.stopImmediatePropagation();
        }
        setZoomed(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [zoomed]);

  if (state.status === 'loading') {
    return (
      <div className={styles.detailImageState} role="status">
        <i className={styles.spinnerLight} aria-hidden="true" />
        <span>取截图…</span>
      </div>
    );
  }

  if (state.status === 'error') {
    return (
      <div className={styles.detailImageState} role="status">
        <span>{state.message}</span>
        <button type="button" className={styles.retryLink} onClick={() => setAttempt((value) => value + 1)}>
          再取一次
          <span aria-hidden="true">▶</span>
        </button>
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        className={styles.detailImageWrap}
        onClick={() => setZoomed(true)}
        aria-label={`放大查看截图：${alt}`}
      >
        <img
          className={styles.detailImage}
          src={state.url}
          alt={alt}
          loading="lazy"
          onError={() => setState({ status: 'error', message: '截图加载失败，可能是链接过期了。' })}
        />
        <span className={styles.detailImageOpen}>点图放大 ▶</span>
      </button>

      {zoomed &&
        createPortal(
          <div
            className={styles.lightbox}
            role="dialog"
            aria-modal="true"
            aria-label={`大图预览：${alt}`}
            onClick={() => setZoomed(false)}
          >
            <button
              type="button"
              className={styles.lightboxClose}
              aria-label="关闭大图预览"
              onClick={() => setZoomed(false)}
            >
              <IconClose size={24} />
            </button>
            <img src={state.url} alt={alt} className={styles.lightboxImage} onClick={(e) => e.stopPropagation()} />
          </div>,
          document.body,
        )}
    </>
  );
}
