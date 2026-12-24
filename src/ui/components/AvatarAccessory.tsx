import styles from './AvatarAccessory.module.css';

export interface AvatarAccessoryProps {
  accessories: { crown: boolean; bib: boolean; clock: boolean };
  /** 用于挂件大小：Hero 行头像 32px 传 'sm'，Bill 64px 传 'md'。 */
  size?: 'sm' | 'md';
}

/**
 * 头像小挂件（纯装饰，不参与计分与布局）：
 * - 王冠＝本周最早睡的人（早睡王），戴在头像右上；
 * - 围兜＝本周买单人，系在头像右下；
 * - 小闹钟＝刚好 01:00 压线的守门员，挂在头像左下。
 * 容器绝对定位盖在头像框上，pointer-events: none 不挡点击；
 * 挂件只用小块 rect/polygon，不用 48×48 的立绘 viewBox，不触碰头像本体。
 * 父级需 position: relative 且不要 overflow: hidden。
 */
export function AvatarAccessory({ accessories, size = 'sm' }: AvatarAccessoryProps) {
  const { crown, bib, clock } = accessories;
  if (!crown && !bib && !clock) return null;

  return (
    <span className={`${styles.layer} ${size === 'md' ? styles.md : styles.sm}`} aria-hidden="true">
      {crown && (
        <svg
          className={`${styles.item} ${styles.crown}`}
          data-accessory="crown"
          viewBox="0 0 16 11"
          width="16"
          height="11"
          focusable="false"
          shapeRendering="crispEdges"
        >
          <polygon points="0,3 3,3 5,6 8,0 11,6 13,3 16,3 16,11 0,11" fill="#261c18" />
          <polygon points="2,5 4,5 6,8 8,3 10,8 12,5 14,5 14,9 2,9" fill="#ffd964" />
          <rect x="2" y="8" width="12" height="2" fill="#ffc928" />
          <rect x="7" y="6" width="2" height="2" fill="#c9321e" />
        </svg>
      )}
      {bib && (
        <svg
          className={`${styles.item} ${styles.bib}`}
          data-accessory="bib"
          viewBox="0 0 14 12"
          width="14"
          height="12"
          focusable="false"
          shapeRendering="crispEdges"
        >
          <polygon points="1,1 13,1 13,4 8,11 6,11 1,4" fill="#261c18" />
          <polygon points="2,2 12,2 12,4 8,10 6,10 2,4" fill="#d9412b" />
          <rect x="4" y="4" width="6" height="2" fill="#fff2d6" />
          <rect x="6" y="7" width="2" height="2" fill="#ffd964" />
        </svg>
      )}
      {clock && (
        <svg
          className={`${styles.item} ${styles.clock}`}
          data-accessory="clock"
          viewBox="0 0 14 14"
          width="14"
          height="14"
          focusable="false"
          shapeRendering="crispEdges"
        >
          <rect x="0" y="0" width="4" height="3" fill="#261c18" />
          <rect x="10" y="0" width="4" height="3" fill="#261c18" />
          <rect x="1" y="0" width="2" height="2" fill="#ffc928" />
          <rect x="11" y="0" width="2" height="2" fill="#ffc928" />
          <rect x="2" y="2" width="10" height="10" fill="#261c18" />
          <rect x="3" y="3" width="8" height="8" fill="#fff9eb" />
          <rect x="6" y="4" width="2" height="4" fill="#261c18" />
          <rect x="7" y="7" width="3" height="2" fill="#c9321e" />
          <rect x="3" y="12" width="2" height="2" fill="#261c18" />
          <rect x="9" y="12" width="2" height="2" fill="#261c18" />
        </svg>
      )}
    </span>
  );
}
