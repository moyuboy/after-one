import type { ReactNode } from 'react';
import styles from '../sheets/Sheets.module.css';
import { IconClose } from './Icons';

export interface SheetHeaderProps {
  titleId: string;
  title: ReactNode;
  onClose: () => void;
  closeLabel: string;
  kicker?: ReactNode;
  sub?: ReactNode;
  /** 需要自定义多个 <p> 结构时直接传完整节点，由组件原样渲染（此时忽略 sub/subTestId）。 */
  subNode?: ReactNode;
  subTestId?: string;
  /** 标题左侧附加图标（如账本管理的标题图标行）。 */
  titlePrefix?: ReactNode;
}

/**
 * 抽屉统一头部：kicker（可选）+ 标题 + 副标题（可选）+ 关闭按钮。
 * 复用 Sheets.module.css 的现有类名；onClose 由调用方传入 useSheetClose(...) 后的函数以保留草稿确认。
 */
export function SheetHeader({
  titleId,
  title,
  onClose,
  closeLabel,
  kicker,
  sub,
  subNode,
  subTestId,
  titlePrefix,
}: SheetHeaderProps) {
  const heading = <h2 id={titleId} className={styles.sheetTitle}>{title}</h2>;
  return (
    <div className={styles.sheetHeader}>
      <div>
        {kicker ? <p className={`kicker ${styles.kicker}`}>{kicker}</p> : null}
        {titlePrefix ? (
          <div className={styles.titleRow}>
            <span className={styles.titleAvatar} aria-hidden="true">{titlePrefix}</span>
            {heading}
          </div>
        ) : heading}
        {subNode ? subNode : sub !== undefined && sub !== null ? (
          <p className={styles.sheetSub} {...(subTestId ? { 'data-testid': subTestId } : {})}>{sub}</p>
        ) : null}
      </div>
      <button type="button" className="iconBtn" aria-label={closeLabel} onClick={onClose}>
        <IconClose size={20} />
      </button>
    </div>
  );
}
