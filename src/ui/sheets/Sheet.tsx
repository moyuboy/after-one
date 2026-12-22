import { useEffect, useRef, type ReactNode } from 'react';
import styles from './Sheets.module.css';

type SheetSize = 'default' | 'wide' | 'compact';

interface SheetProps {
  children: ReactNode;
  onClose: () => void;
  labelledBy: string;
  size?: SheetSize;
  className?: string;
}

/**
 * 原生 <dialog>：自带焦点圈定、Esc 关闭、top-layer 与模态语义。
 * 桌面居中弹出；窄屏自动变成底部抽屉（见 Sheets.module.css）。
 */
export function Sheet({ children, onClose, labelledBy, size = 'default', className = '' }: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={`${styles.dialog} ${styles[size] ?? ''} ${className}`}
      aria-labelledby={labelledBy}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
    >
      <div className={styles.panel}>
        <div className={styles.handle} aria-hidden="true" />
        {children}
      </div>
    </dialog>
  );
}
