import { useEffect } from 'react';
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

export function Toast({ toast, onDismiss }: ToastProps) {
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(toast.id), toast.durationMs ?? 7600);
    return () => window.clearTimeout(timer);
  }, [toast.id, toast.durationMs, onDismiss]);

  return (
    <div
      className={`${styles.toast} ${toast.tone === 'error' ? styles.toastError : ''}`}
      role={toast.tone === 'error' ? 'alert' : 'status'}
      aria-live={toast.tone === 'error' ? 'assertive' : 'polite'}
      data-testid="toast"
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
}
