import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconClose } from './Icons';
import styles from '../../App.module.css';

export interface ToastState {
  id: number;
  message: string;
  tone: 'success' | 'error';
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

interface ToastProps {
  toast: ToastState;
  onDismiss: (id: number) => void;
}

/**
 * 原生模态 <dialog> 通过 showModal() 进入浏览器 top-layer，dialog 之外的 DOM 会全部变为 inert，
 * 普通 z-index 的 Toast 挂在 dialog 外时会被遮罩压住（例如年鉴内饭票盖戳失败用户看不到错误）。
 * 这里把 Toast portal 到当前最上层的 modal dialog 内部；没有打开的 modal 时挂到 document.body。
 */
export interface DialogLike {
  open: boolean;
  matches?: (selector: string) => boolean;
}

export function pickTopModalDialog(dialogs: readonly DialogLike[]): DialogLike | null {
  for (let i = dialogs.length - 1; i >= 0; i -= 1) {
    const d = dialogs[i];
    if (!d.open) continue;
    if (!d.matches || d.matches(':modal')) return d;
  }
  // 兼容不支持 ':modal' 的浏览器（或 mock 未区分时）：返回最后一个 open 的 dialog。
  for (let i = dialogs.length - 1; i >= 0; i -= 1) {
    if (dialogs[i].open) return dialogs[i];
  }
  return null;
}

export function resolveToastHost(doc: Document): HTMLElement | null {
  try {
    const list: DialogLike[] = Array.from(doc.querySelectorAll<HTMLDialogElement>('dialog[open]'));
    const modal = pickTopModalDialog(list);
    if (modal) return modal as unknown as HTMLElement;
  } catch {
    // 忽略选择器兼容问题，退回 body。
  }
  return doc.body;
}


export function Toast({ toast, onDismiss }: ToastProps) {
  // 固定创建一次的 portal 容器：React 始终渲染进同一个容器，宿主切换只用原生 appendChild 移动容器，
  // 不会因为 createPortal 的 container 引用变化而卸载重建 Toast 按钮（导致点击中的节点被 detach / 动画重播）。
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [inDialog, setInDialog] = useState(false);
  if (containerRef.current === null && typeof document !== 'undefined') {
    containerRef.current = document.createElement('div');
    containerRef.current.setAttribute('data-toast-portal', 'true');
  }

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const updateHost = () => {
      const target = resolveToastHost(document) ?? document.body;
      if (container.parentNode !== target) target.appendChild(container);
      const inDialog = target.tagName === 'DIALOG';
      setInDialog(inDialog);
      Object.assign(container.style, inDialog ? {
        position: 'fixed',
        top: 'calc(var(--vvt, 0px) + 2px)',
        bottom: 'auto',
        left: '0',
        right: '0',
        zIndex: '2147483647',
        pointerEvents: 'auto',
      } : {
        position: '',
        top: '',
        bottom: '',
        left: '',
        right: '',
        zIndex: '',
        pointerEvents: '',
      });
    };
    updateHost();
    // dialog 的 open 属性变化（打开/关闭抽屉）时更新 Toast 宿主。
    const observer = new MutationObserver(updateHost);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    document.addEventListener('close', updateHost, true);
    document.addEventListener('toggle', updateHost, true);
    return () => {
      observer.disconnect();
      document.removeEventListener('close', updateHost, true);
      document.removeEventListener('toggle', updateHost, true);
      if (container.parentNode) container.parentNode.removeChild(container);
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(toast.id), toast.durationMs ?? 7600);
    return () => window.clearTimeout(timer);
  }, [toast.id, toast.durationMs, onDismiss]);

  const node = (
    <div
      className={`${styles.toast} ${toast.tone === 'error' ? styles.toastError : ''}`}
      role={toast.tone === 'error' ? 'alert' : 'status'}
      aria-live={toast.tone === 'error' ? 'assertive' : 'polite'}
      data-testid="toast"
      data-in-dialog={inDialog ? 'true' : 'false'}
      style={inDialog ? {
        position: 'fixed',
        top: 'calc(var(--vvt, 0px) + 2px)',
        bottom: 'auto',
        left: '50%',
        right: 'auto',
        transform: 'translateX(-50%)',
        zIndex: 2147483647,
        maxWidth: 'min(480px, calc(100vw - 24px))',
        padding: '3px 6px 3px 10px',
        fontSize: '12px',
        lineHeight: 1.35,
        gap: '6px',
        animation: 'none',
      } : undefined}
    >
      <span className={styles.toastMark} aria-hidden="true" />
      <span className={styles.toastText}>{toast.message}</span>
      {toast.actionLabel && toast.onAction && (
        <button
          type="button"
          className={styles.toastAction}
          onClick={() => {
            toast.onAction?.();
          }}
        >
          {toast.actionLabel}
        </button>
      )}
      <button
        type="button"
        className={styles.toastClose}
        aria-label="关闭提示"
        onClick={() => onDismiss(toast.id)}
      >
        <IconClose size={16} />
      </button>
    </div>
  );

  if (typeof document === 'undefined') return node;
  return createPortal(node, containerRef.current!);
}
