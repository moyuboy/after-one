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
import { ConfirmDialogBody } from './ConfirmDialogBody';
import type { ConfirmOptions } from './confirmModel';
import styles from './Sheets.module.css';

export type { ConfirmOptions };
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
            <ConfirmDialogBody
              options={pending}
              onCancel={() => settle(false)}
              onConfirm={() => settle(true)}
              titleId={titleId}
              descId={`${titleId}-desc`}
              autoFocusCancel
            />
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
