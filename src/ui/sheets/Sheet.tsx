import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import type { ConfirmOptions } from './ConfirmProvider';
import { SheetInlineConfirmContext } from './SheetContext';
import { SheetCloseContext } from './SheetCloseContext';
import { acquireSheetHistory, releaseSheetHistory } from './SheetHistory';
import styles from './Sheets.module.css';

export { useSheetClose } from './SheetCloseContext';

type SheetSize = 'default' | 'wide' | 'compact';

interface SheetProps {
  children: ReactNode;
  onClose: () => void;
  labelledBy: string;
  size?: SheetSize;
  className?: string;
  /** 有未保存草稿时返回 true：点关闭/把手下拉/按返回时先确认，不直接丢草稿。 */
  hasUnsavedChanges?: () => boolean;
}

function isInsideRect(element: HTMLElement | null, x: number, y: number): boolean {
  if (!element) return false;
  const rect = element.getBoundingClientRect();
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

/**
 * 原生 <dialog> 移动抽屉（iOS 15+ 兼容加固）：
 * - visualViewport 同步 --vvh / --vvt：软键盘或原生时间滚轮弹出时抽屉贴合可视区域，不悬空；
 * - body 临时 position:fixed 锁背景橡皮筋滚动，卸载时精确恢复原样式与 scrollY，并恢复触发按钮焦点；
 * - 浏览器后退优先关闭当前抽屉而不是离开网站：history 占位只在本组件卸载清理里消费一次，绝不连退两格；
 * - 点遮罩要求 pointerdown 与 click 两次都在面板矩形外才触发，防止拖拽滑出误关；
 * - 把手支持下拉 >88px 关闭、点按收起键盘；
 * - 抽屉内确认用内联前景层（不叠第二层 <dialog>），在 iOS 15 上焦点圈更可靠。
 */
export function Sheet({
  children,
  onClose,
  labelledBy,
  size = 'default',
  className = '',
  hasUnsavedChanges,
}: SheetProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const confirmBoxRef = useRef<HTMLDivElement>(null);
  const confirmReturnFocusRef = useRef<HTMLElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [pendingConfirm, setPendingConfirm] = useState<ConfirmOptions | null>(null);
  const confirmResolveRef = useRef<((value: boolean) => void) | null>(null);
  const historyHandleRef = useRef<ReturnType<typeof acquireSheetHistory> | null>(null);

  const inlineConfirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      if (confirmResolveRef.current) {
        // 已有确认层时先取消旧请求，但沿用最初触发控件的焦点归还目标。
        confirmResolveRef.current(false);
        confirmResolveRef.current = null;
      } else {
        confirmReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }
      confirmResolveRef.current = resolve;
      setPendingConfirm(options);
    });
  }, []);

  const resolveConfirm = useCallback((value: boolean) => {
    const resolve = confirmResolveRef.current;
    confirmResolveRef.current = null;
    setPendingConfirm(null);
    resolve?.(value);
  }, []);

  const trapConfirmTab = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const card = confirmBoxRef.current;
    if (!card) return;
    const buttons = Array.from(card.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
    if (buttons.length === 0) {
      event.preventDefault();
      return;
    }
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    const active = document.activeElement;
    if (!card.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }, []);

  const requestClose = useCallback(async (
    source: 'button' | 'backdrop' | 'escape' | 'popstate' | 'handle' = 'button',
  ) => {
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      active.closest('input, select, textarea') &&
      (source === 'backdrop' || source === 'handle')
    ) {
      active.blur();
      if (source === 'handle') return;
    }

    if (hasUnsavedChanges?.()) {
      const approved = await inlineConfirm({
        kicker: 'CLOSE SLIP / 先想清楚',
        title: '这次填写还没交，要合上吗？',
        description: '已经选的截图和填好的入睡时间还没有存进账本。合上就会丢掉这张草稿。',
        confirmLabel: '丢掉草稿并合上',
        cancelLabel: '继续填写',
        tone: 'danger',
      });
      if (!approved) {
        if (source === 'popstate') {
          // 用户按了系统返回但选择继续填写：重新推入占位，保持后退逻辑一致。
          historyHandleRef.current?.rearm();
        }
        return;
      }
    }

    if (source === 'popstate') {
      historyHandleRef.current?.markConsumed();
    }
    try {
      if (dialogRef.current?.open) dialogRef.current.close();
    } catch {
      // 忽略重复 close。
    }
    onCloseRef.current();
  }, [hasUnsavedChanges, inlineConfirm]);

  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;
  const closeFromChild = useCallback(() => {
    void requestCloseRef.current('button');
  }, []);

  const dragState = useRef({ y: 0, active: false, moved: false, pulled: 0 });
  const [dragOffset, setDragOffset] = useState(0);
  const hadPendingConfirmRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const savedScrollY = window.scrollY;
    const body = document.body;
    const previousInline = {
      position: body.style.position,
      top: body.style.top,
      left: body.style.left,
      right: body.style.right,
      width: body.style.width,
      overflow: body.style.overflow,
    };
    body.style.position = 'fixed';
    body.style.top = `-${savedScrollY}px`;
    body.style.left = '0';
    body.style.right = '0';
    body.style.width = '100%';
    body.style.overflow = 'hidden';

    if (!dialog.open) {
      try { dialog.showModal(); } catch { /* 已 open */ }
    }

    const historyHandle = acquireSheetHistory();
    historyHandleRef.current = historyHandle;
    const onPopState = () => {
      // 无论占位是否被系统弹掉，都通知 handle（若栈顶已经不是我们的占位即视为已消费）。
      if (window.history.state?.afterOneSheet !== historyHandle.id) {
        historyHandle.markConsumed();
      }
      void requestCloseRef.current('popstate');
    };
    window.addEventListener('popstate', onPopState);

    const vv = window.visualViewport;
    const syncViewport = () => {
      const target = dialogRef.current;
      if (!target) return;
      const height = vv ? vv.height : window.innerHeight;
      const offsetTop = vv ? vv.offsetTop : 0;
      target.style.setProperty('--vvh', `${Math.round(height)}px`);
      target.style.setProperty('--vvt', `${Math.round(offsetTop)}px`);
    };
    syncViewport();
    vv?.addEventListener('resize', syncViewport);
    vv?.addEventListener('scroll', syncViewport);
    window.addEventListener('resize', syncViewport);

    return () => {
      window.removeEventListener('popstate', onPopState);
      vv?.removeEventListener('resize', syncViewport);
      vv?.removeEventListener('scroll', syncViewport);
      window.removeEventListener('resize', syncViewport);

      releaseSheetHistory();
      if (historyHandleRef.current === historyHandle) historyHandleRef.current = null;

      try { if (dialog.open) dialog.close(); } catch { /* ignore */ }
      body.style.position = previousInline.position;
      body.style.top = previousInline.top;
      body.style.left = previousInline.left;
      body.style.right = previousInline.right;
      body.style.width = previousInline.width;
      body.style.overflow = previousInline.overflow;
      window.scrollTo(0, savedScrollY);
      restoreFocusRef.current?.focus({ preventScroll: true });
      confirmResolveRef.current?.(false);
      confirmResolveRef.current = null;
      confirmReturnFocusRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (pendingConfirm) {
      hadPendingConfirmRef.current = true;
      const firstButton = confirmBoxRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');
      firstButton?.focus();
      return;
    }
    if (!hadPendingConfirmRef.current) return;
    hadPendingConfirmRef.current = false;
    // 等 React 提交「移除 inert」之后再归还焦点，否则 focus() 会被 inert 静默吞掉。
    const returnTarget = confirmReturnFocusRef.current;
    confirmReturnFocusRef.current = null;
    if (returnTarget?.isConnected) returnTarget.focus({ preventScroll: true });
  }, [pendingConfirm]);

  const pointerDownPos = useRef<{ x: number; y: number } | null>(null);

  return (
    <dialog
      ref={dialogRef}
      className={`${styles.dialog} ${styles[size] ?? ''} ${className}`}
      aria-labelledby={labelledBy}
      aria-modal="true"
      onCancel={(event) => {
        // 只认对话框自身发出的 cancel（Esc / 系统返回）。<input type="file"> 的 cancel 事件
        // （用户在原生日历/文件选择器里点取消、或选择器被系统收起）同样会冒泡，若不拦住，
        // React 会把抽屉也当成「按了 Esc」：有草稿就弹“丢掉草稿”，没草稿直接关掉整张表单。
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (pendingConfirm) {
          resolveConfirm(false);
        } else {
          void requestClose('escape');
        }
      }}
      onPointerDown={(event) => {
        pointerDownPos.current = { x: event.clientX, y: event.clientY };
      }}
      onClick={(event) => {
        const down = pointerDownPos.current;
        pointerDownPos.current = null;
        const downInside = down ? isInsideRect(panelRef.current, down.x, down.y) : false;
        const upInside = isInsideRect(panelRef.current, event.clientX, event.clientY);
        if (!downInside && !upInside) {
          event.preventDefault();
          if (!pendingConfirm) void requestClose('backdrop');
        }
      }}
    >
      <div
        ref={panelRef}
        className={styles.panel}
        inert={pendingConfirm ? true : undefined}
        aria-hidden={pendingConfirm ? true : undefined}
        style={dragOffset > 0 ? { transform: `translateY(${dragOffset}px)`, transition: 'none' } : undefined}
        onClick={(event) => event.stopPropagation()}
      >
        <div
          className={styles.handleZone}
          aria-hidden="true"
          onClick={() => {
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          }}
          onPointerDown={(event) => {
            dragState.current = { y: event.clientY, active: true, moved: false, pulled: 0 };
            try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
          }}
          onPointerMove={(event) => {
            if (!dragState.current.active) return;
            const delta = event.clientY - dragState.current.y;
            if (Math.abs(delta) > 4) dragState.current.moved = true;
            const positive = Math.max(0, delta);
            dragState.current.pulled = positive;
            if (dragState.current.moved) setDragOffset(Math.min(180, positive));
          }}
          onPointerUp={() => {
            const { moved, pulled } = dragState.current;
            dragState.current.active = false;
            dragState.current.moved = false;
            dragState.current.pulled = 0;
            setDragOffset(0);
            if (moved && pulled > 88) void requestClose('handle');
          }}
          onPointerCancel={() => {
            dragState.current.active = false;
            dragState.current.moved = false;
            setDragOffset(0);
          }}
        >
          <div className={styles.handle} aria-hidden="true" />
        </div>

        <SheetInlineConfirmContext.Provider value={inlineConfirm}>
          <SheetCloseContext.Provider value={closeFromChild}>
            {children}
          </SheetCloseContext.Provider>
        </SheetInlineConfirmContext.Provider>
      </div>

      {pendingConfirm && (
        <div className={styles.confirmOverlay}>
          <div
            ref={confirmBoxRef}
            className={styles.confirmCard}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="sheet-inline-confirm-title"
            aria-describedby="sheet-inline-confirm-desc"
            onKeyDown={trapConfirmTab}
          >
              <p className={`kicker ${styles.kicker}`}>{pendingConfirm.kicker || 'CONFIRM'}</p>
              <h3 id="sheet-inline-confirm-title" className={styles.confirmTitle}>{pendingConfirm.title}</h3>
              <p id="sheet-inline-confirm-desc" className={styles.confirmDesc}>{pendingConfirm.description}</p>
              <div className={styles.confirmActions}>
                <button type="button" className="btn" onClick={() => resolveConfirm(false)}>
                  {pendingConfirm.cancelLabel || '取消'}
                </button>
                <button
                  type="button"
                  className={`btn ${pendingConfirm.tone === 'danger' ? 'btn--primary' : ''}`}
                  onClick={() => resolveConfirm(true)}
                >
                  {pendingConfirm.confirmLabel}
                </button>
              </div>
          </div>
        </div>
      )}
    </dialog>
  );
}
