import { resolveConfirmView, type ConfirmOptions } from './confirmModel';
import styles from './Sheets.module.css';

/**
 * 共用确认卡片正文（标题、描述、取消/确认按钮）。
 * 独立成模块供 ConfirmProvider（全局确认弹层）与 Sheet（抽屉内联确认）共同引用，
 * 避免 ConfirmProvider ↔ Sheet 之间形成 ESM 循环依赖。
 */
export function ConfirmDialogBody({
  options,
  onCancel,
  onConfirm,
  titleId,
  descId,
  titleAs = 'h2',
  autoFocusCancel = false,
}: {
  options: ConfirmOptions;
  onCancel: () => void;
  onConfirm: () => void;
  titleId: string;
  descId: string;
  titleAs?: 'h2' | 'h3';
  autoFocusCancel?: boolean;
}) {
  const view = resolveConfirmView(options);
  const HeadingTag = titleAs;
  return (
    <>
      <p className={`kicker ${styles.kicker}`}>{view.kicker}</p>
      <HeadingTag id={titleId} className={titleAs === 'h2' ? styles.sheetTitle : styles.confirmTitle}>{view.title}</HeadingTag>
      <p id={descId} className={styles.confirmDesc}>{view.description}</p>
      <div className={styles.confirmActions}>
        <button
          type="button"
          className={`btn ${titleAs === 'h2' ? styles.confirmCancel : ''}`.trim()}
          onClick={onCancel}
          {...(autoFocusCancel ? { autoFocus: true } : {})}
        >
          {view.cancelLabel}
        </button>
        <button
          type="button"
          className={`btn ${view.tone === 'danger' ? `${styles.btnDanger} ${styles.confirmDanger}` : 'btn--primary'}`}
          onClick={onConfirm}
        >
          {view.confirmLabel}
          <span className={styles.btnGlyph} aria-hidden="true">▶</span>
        </button>
      </div>
    </>
  );
}
