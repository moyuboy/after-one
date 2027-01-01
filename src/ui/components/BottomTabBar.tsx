import { useRef, type KeyboardEvent } from 'react';
import styles from './BottomTabBar.module.css';

/**
 * 手机端（≤900px）的唯一底栏：用五个互斥分类代替平铺长页。
 * 同一个 tab 也承担 hash 深链映射（#bill / #play / #ledger / #rules / #top）。
 */
export type TabId = 'receipt' | 'bill' | 'play' | 'ledger' | 'rules';

export interface TabItem {
  id: TabId;
  label: string;
  icon: string;
  /** 读屏补充说明，避免同音/简称歧义（如“夜账”与“对账”）。 */
  hint: string;
  /** 该分类负责的页面锚点；供 App 的 Toast/CTA 与 URL hash 反查。 */
  sections: readonly string[];
}

export const TAB_ITEMS: readonly TabItem[] = [
  { id: 'receipt', label: '小票', icon: '▤', hint: '小票首屏', sections: ['receipt', 'top', 'main-content'] },
  { id: 'bill', label: '对账', icon: '¥', hint: '这顿归谁请', sections: ['bill'] },
  { id: 'play', label: '活动', icon: '★', hint: '支线玩法', sections: ['play'] },
  { id: 'ledger', label: '夜账', icon: '▦', hint: '每一夜存档', sections: ['ledger'] },
  { id: 'rules', label: '规矩', icon: '※', hint: '桌上的规矩', sections: ['rules'] },
];

/** 把 hash / 元素 id 映射到所属分类；未知锚点返回 null（不抢原生锚点行为）。 */
export function tabForSection(section: string): TabId | null {
  const normalized = section.replace(/^#/, '');
  const found = TAB_ITEMS.find((item) => item.sections.includes(normalized));
  return found ? found.id : null;
}

interface BottomTabBarProps {
  active: TabId;
  onChange: (tab: TabId) => void;
}

export function BottomTabBar({ active, onChange }: BottomTabBarProps) {
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = TAB_ITEMS.length - 1;
    let nextIndex: number | null = null;
    switch (event.key) {
      case 'ArrowRight':
        nextIndex = index === last ? 0 : index + 1;
        break;
      case 'ArrowLeft':
        nextIndex = index === 0 ? last : index - 1;
        break;
      case 'Home':
        nextIndex = 0;
        break;
      case 'End':
        nextIndex = last;
        break;
      default:
        break;
    }
    if (nextIndex === null) return;
    // 手动激活（automatic activation）：左右移动即切换面板，并把焦点和选中态一起带过去。
    event.preventDefault();
    const next = TAB_ITEMS[nextIndex];
    onChange(next.id);
    tabRefs.current[next.id]?.focus();
  };

  return (
    <div
      className={styles.tabBar}
      role="tablist"
      aria-label="账本分类"
      aria-orientation="horizontal"
      data-testid="bottom-tabbar"
    >
      {TAB_ITEMS.map((tab, index) => {
        const selected = active === tab.id;
        return (
          <button
            key={tab.id}
            ref={(node) => {
              tabRefs.current[tab.id] = node;
            }}
            type="button"
            role="tab"
            id={`tab-${tab.id}`}
            className={styles.tab}
            aria-selected={selected}
            aria-controls={`panel-${tab.id}`}
            aria-label={`${tab.label}：${tab.hint}`}
            tabIndex={selected ? 0 : -1}
            data-testid={`tab-${tab.id}`}
            data-tab={tab.id}
            onClick={() => onChange(tab.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            <span className={styles.tabIcon} aria-hidden="true">
              {tab.icon}
            </span>
            <span className={styles.tabLabel} aria-hidden="true">
              {tab.label}
            </span>
            <span className={styles.tabMark} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
