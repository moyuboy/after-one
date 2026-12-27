import { useCallback, useEffect, useRef, useState } from 'react';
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
  const [lightboxHost, setLightboxHost] = useState<HTMLDialogElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const lightboxRef = useRef<HTMLDialogElement>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement>(null);
  const lightboxOpen = zoomed && state.status === 'ready' && lightboxHost !== null;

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

  const closeLightbox = useCallback(() => {
    const dialog = lightboxRef.current;
    if (dialog?.open) {
      try { dialog.close(); } catch { /* ignore */ }
    }
    setZoomed(false);
  }, []);

  /**
   * 大图不能 portal 到 body：外层抽屉是 showModal() 的原生 <dialog>，body 下的节点会被
   * top-layer / inert 挡在下面。这里挂进最近的 <dialog> 子树，并用嵌套 showModal() 成为
   * 最顶层模态：背景自动 inert，X / 遮罩 / Esc 都只关灯箱，Tab 在关闭键上循环。
   */
  useEffect(() => {
    if (!lightboxOpen) return;
    const dialog = lightboxRef.current;
    if (!dialog) return;
    if (!dialog.open) {
      try { dialog.showModal(); } catch { dialog.setAttribute('open', ''); }
    }
    lightboxCloseRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // 捕获阶段拦下 Esc：阻止外层抽屉的 cancel 与其它监听，只关大图。
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      closeLightbox();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (dialog.open) {
        try { dialog.close(); } catch { /* ignore */ }
      }
      const trigger = triggerRef.current;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [lightboxOpen, closeLightbox]);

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
        ref={triggerRef}
        type="button"
        className={styles.detailImageWrap}
        onClick={() => {
          const host = triggerRef.current?.closest('dialog');
          if (!host) return;
          setLightboxHost(host);
          setZoomed(true);
        }}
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

      {lightboxOpen &&
        lightboxHost &&
        createPortal(
          <dialog
            ref={lightboxRef}
            className={styles.lightbox}
            data-testid="evidence-lightbox"
            role="dialog"
            aria-modal="true"
            aria-label={`大图预览：${alt}`}
            onCancel={(event) => {
              event.preventDefault();
              closeLightbox();
            }}
            onClick={(event) => {
              if (event.target === event.currentTarget) closeLightbox();
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Tab') return;
              event.preventDefault();
              lightboxCloseRef.current?.focus();
            }}
          >
            <button
              ref={lightboxCloseRef}
              type="button"
              className={styles.lightboxClose}
              aria-label="关闭大图预览"
              onClick={closeLightbox}
            >
              <IconClose size={24} />
            </button>
            <img src={state.url} alt={alt} className={styles.lightboxImage} />
          </dialog>,
          lightboxHost,
        )}
    </>
  );
}
