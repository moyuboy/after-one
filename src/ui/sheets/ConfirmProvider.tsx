import {
  createContext,
  useCallback,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Sheet } from './Sheet';
import { useSheetInlineConfirm } from './SheetContext';
import styles from './Sheets.module.css';

export interface ConfirmOptions {
  kicker?: string;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
}

export type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

interface PendingConfirm extends ConfirmOptions {
  resolve: (value: boolean) => void;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  const pendingRef = useRef<PendingConfirm | null>(null);
  const titleId = useId();

  const settle = useCallback((value: boolean) => {
    const current = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    current?.resolve(value);
  }, []);

  const confirm = useCallback<ConfirmFn>((options) => {
    return new Promise<boolean>((resolve) => {
      pendingRef.current?.resolve(false);
      const next = { ...options, resolve };
      pendingRef.current = next;
      setPending(next);
    });
  }, []);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {pending && (
        <Sheet onClose={() => settle(false)} labelledBy={titleId} size="compact">
          <div className={styles.confirmBody}>
            <p className={`kicker ${styles.kicker}`}>{pending.kicker || 'CONFIRM / 想清楚再盖章'}</p>
            <h2 id={titleId} className={styles.sheetTitle}>{pending.title}</h2>
            <p className={styles.confirmDesc}>{pending.description}</p>
            <div className={styles.confirmActions}>
              <button
                type="button"
                className={`btn ${styles.confirmCancel}`}
                autoFocus
                onClick={() => settle(false)}
              >
                {pending.cancelLabel || '再想想'}
              </button>
              <button
                type="button"
                className={`btn ${pending.tone === 'danger' ? `${styles.btnDanger} ${styles.confirmDanger}` : 'btn--primary'}`}
                onClick={() => settle(true)}
              >
                {pending.confirmLabel}
                <span className={styles.btnGlyph} aria-hidden="true">▶</span>
              </button>
            </div>
          </div>
        </Sheet>
      )}
    </ConfirmContext.Provider>
  );
}

/**
 * 若当前组件本身渲染在 <Sheet> 的 React 子树内（即正文子组件在 <Sheet>...</Sheet> 内），
 * 优先使用 Sheet 提供的内联确认层，不再叠第二个 <dialog>；否则使用全局确认 Sheet。
 */
export function useConfirm(): ConfirmFn {
  const inline = useSheetInlineConfirm();
  const globalConfirm = useContext(ConfirmContext);
  return useMemo(() => {
    if (inline) return inline;
    return globalConfirm ?? (() => Promise.resolve(false));
  }, [inline, globalConfirm]);
}
