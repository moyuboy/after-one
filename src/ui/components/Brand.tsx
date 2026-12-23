import styles from './Brand.module.css';

interface BrandProps {
  light?: boolean;
  compact?: boolean;
  asLink?: boolean;
}

/* 24×24 像素游戏卡带网格：红色卡身 + 奶油标签 + 像素「01」+ 底部金色触点 */
const CARTRIDGE_RECTS = [
  { x: 4, y: 0, w: 16, fill: '#261c18' },
  { x: 3, y: 1, w: 18, fill: '#261c18' },
  { x: 2, y: 2, w: 2, fill: '#261c18' },
  { x: 4, y: 2, w: 16, fill: '#d9412b' },
  { x: 20, y: 2, w: 2, fill: '#261c18' },
  { x: 2, y: 3, w: 1, fill: '#261c18' },
  { x: 3, y: 3, w: 3, fill: '#ff6b4a' },
  { x: 6, y: 3, w: 1, fill: '#a82618' },
  { x: 7, y: 3, w: 2, fill: '#ff6b4a' },
  { x: 9, y: 3, w: 1, fill: '#a82618' },
  { x: 10, y: 3, w: 2, fill: '#ff6b4a' },
  { x: 12, y: 3, w: 1, fill: '#a82618' },
  { x: 13, y: 3, w: 2, fill: '#ff6b4a' },
  { x: 15, y: 3, w: 1, fill: '#a82618' },
  { x: 16, y: 3, w: 3, fill: '#ff6b4a' },
  { x: 19, y: 3, w: 1, fill: '#a82618' },
  { x: 20, y: 3, w: 2, fill: '#261c18' },
  { x: 2, y: 4, w: 1, fill: '#261c18' },
  { x: 3, y: 4, w: 1, fill: '#ff6b4a' },
  { x: 4, y: 4, w: 2, fill: '#d9412b' },
  { x: 6, y: 4, w: 1, fill: '#a82618' },
  { x: 7, y: 4, w: 2, fill: '#d9412b' },
  { x: 9, y: 4, w: 1, fill: '#a82618' },
  { x: 10, y: 4, w: 2, fill: '#d9412b' },
  { x: 12, y: 4, w: 1, fill: '#a82618' },
  { x: 13, y: 4, w: 2, fill: '#d9412b' },
  { x: 15, y: 4, w: 1, fill: '#a82618' },
  { x: 16, y: 4, w: 2, fill: '#d9412b' },
  { x: 18, y: 4, w: 2, fill: '#a82618' },
  { x: 20, y: 4, w: 2, fill: '#261c18' },
  { x: 2, y: 5, w: 1, fill: '#261c18' },
  { x: 3, y: 5, w: 1, fill: '#ff6b4a' },
  { x: 4, y: 5, w: 2, fill: '#d9412b' },
  { x: 6, y: 5, w: 1, fill: '#a82618' },
  { x: 7, y: 5, w: 2, fill: '#d9412b' },
  { x: 9, y: 5, w: 1, fill: '#a82618' },
  { x: 10, y: 5, w: 2, fill: '#d9412b' },
  { x: 12, y: 5, w: 1, fill: '#a82618' },
  { x: 13, y: 5, w: 2, fill: '#d9412b' },
  { x: 15, y: 5, w: 1, fill: '#a82618' },
  { x: 16, y: 5, w: 2, fill: '#d9412b' },
  { x: 18, y: 5, w: 2, fill: '#a82618' },
  { x: 20, y: 5, w: 2, fill: '#261c18' },
  { x: 2, y: 6, w: 1, fill: '#261c18' },
  { x: 3, y: 6, w: 1, fill: '#ff6b4a' },
  { x: 4, y: 6, w: 14, fill: '#d9412b' },
  { x: 18, y: 6, w: 2, fill: '#a82618' },
  { x: 20, y: 6, w: 2, fill: '#261c18' },
  { x: 2, y: 7, w: 1, fill: '#261c18' },
  { x: 3, y: 7, w: 1, fill: '#ff6b4a' },
  { x: 4, y: 7, w: 18, fill: '#261c18' },
  { x: 2, y: 8, w: 1, fill: '#261c18' },
  { x: 3, y: 8, w: 1, fill: '#ff6b4a' },
  { x: 4, y: 8, w: 1, fill: '#261c18' },
  { x: 5, y: 8, w: 14, fill: '#fff4d4' },
  { x: 19, y: 8, w: 3, fill: '#261c18' },
  { x: 2, y: 9, w: 1, fill: '#261c18' },
  { x: 3, y: 9, w: 1, fill: '#ff6b4a' },
  { x: 4, y: 9, w: 1, fill: '#261c18' },
  { x: 5, y: 9, w: 2, fill: '#fff4d4' },
  { x: 7, y: 9, w: 5, fill: '#261c18' },
  { x: 12, y: 9, w: 2, fill: '#fff4d4' },
  { x: 14, y: 9, w: 2, fill: '#261c18' },
  { x: 16, y: 9, w: 3, fill: '#fff4d4' },
  { x: 19, y: 9, w: 3, fill: '#261c18' },
  { x: 2, y: 10, w: 1, fill: '#261c18' },
  { x: 3, y: 10, w: 1, fill: '#ff6b4a' },
  { x: 4, y: 10, w: 1, fill: '#261c18' },
  { x: 5, y: 10, w: 2, fill: '#fff4d4' },
  { x: 7, y: 10, w: 1, fill: '#261c18' },
  { x: 8, y: 10, w: 3, fill: '#fff4d4' },
  { x: 11, y: 10, w: 1, fill: '#261c18' },
  { x: 12, y: 10, w: 1, fill: '#fff4d4' },
  { x: 13, y: 10, w: 3, fill: '#261c18' },
  { x: 16, y: 10, w: 3, fill: '#fff4d4' },
  { x: 19, y: 10, w: 3, fill: '#261c18' },
  { x: 2, y: 11, w: 1, fill: '#261c18' },
  { x: 3, y: 11, w: 1, fill: '#ff6b4a' },
  { x: 4, y: 11, w: 1, fill: '#261c18' },
  { x: 5, y: 11, w: 2, fill: '#fff4d4' },
  { x: 7, y: 11, w: 1, fill: '#261c18' },
  { x: 8, y: 11, w: 3, fill: '#fff4d4' },
  { x: 11, y: 11, w: 1, fill: '#261c18' },
  { x: 12, y: 11, w: 2, fill: '#fff4d4' },
  { x: 14, y: 11, w: 2, fill: '#261c18' },
  { x: 16, y: 11, w: 3, fill: '#fff4d4' },
  { x: 19, y: 11, w: 3, fill: '#261c18' },
  { x: 2, y: 12, w: 1, fill: '#261c18' },
  { x: 3, y: 12, w: 1, fill: '#ff6b4a' },
  { x: 4, y: 12, w: 1, fill: '#261c18' },
  { x: 5, y: 12, w: 2, fill: '#fff4d4' },
  { x: 7, y: 12, w: 1, fill: '#261c18' },
  { x: 8, y: 12, w: 3, fill: '#fff4d4' },
  { x: 11, y: 12, w: 1, fill: '#261c18' },
  { x: 12, y: 12, w: 2, fill: '#fff4d4' },
  { x: 14, y: 12, w: 2, fill: '#261c18' },
  { x: 16, y: 12, w: 3, fill: '#fff4d4' },
  { x: 19, y: 12, w: 3, fill: '#261c18' },
  { x: 2, y: 13, w: 1, fill: '#261c18' },
  { x: 3, y: 13, w: 1, fill: '#ff6b4a' },
  { x: 4, y: 13, w: 1, fill: '#261c18' },
  { x: 5, y: 13, w: 2, fill: '#fff4d4' },
  { x: 7, y: 13, w: 1, fill: '#261c18' },
  { x: 8, y: 13, w: 3, fill: '#fff4d4' },
  { x: 11, y: 13, w: 1, fill: '#261c18' },
  { x: 12, y: 13, w: 2, fill: '#fff4d4' },
  { x: 14, y: 13, w: 2, fill: '#261c18' },
  { x: 16, y: 13, w: 3, fill: '#fff4d4' },
  { x: 19, y: 13, w: 3, fill: '#261c18' },
  { x: 2, y: 14, w: 1, fill: '#261c18' },
  { x: 3, y: 14, w: 1, fill: '#ff6b4a' },
  { x: 4, y: 14, w: 1, fill: '#261c18' },
  { x: 5, y: 14, w: 2, fill: '#fff4d4' },
  { x: 7, y: 14, w: 1, fill: '#261c18' },
  { x: 8, y: 14, w: 3, fill: '#fff4d4' },
  { x: 11, y: 14, w: 1, fill: '#261c18' },
  { x: 12, y: 14, w: 2, fill: '#fff4d4' },
  { x: 14, y: 14, w: 2, fill: '#261c18' },
  { x: 16, y: 14, w: 3, fill: '#fff4d4' },
  { x: 19, y: 14, w: 3, fill: '#261c18' },
  { x: 2, y: 15, w: 1, fill: '#261c18' },
  { x: 3, y: 15, w: 1, fill: '#ff6b4a' },
  { x: 4, y: 15, w: 1, fill: '#261c18' },
  { x: 5, y: 15, w: 2, fill: '#fff4d4' },
  { x: 7, y: 15, w: 5, fill: '#261c18' },
  { x: 12, y: 15, w: 1, fill: '#fff4d4' },
  { x: 13, y: 15, w: 4, fill: '#261c18' },
  { x: 17, y: 15, w: 2, fill: '#fff4d4' },
  { x: 19, y: 15, w: 3, fill: '#261c18' },
  { x: 2, y: 16, w: 1, fill: '#261c18' },
  { x: 3, y: 16, w: 1, fill: '#ff6b4a' },
  { x: 4, y: 16, w: 1, fill: '#261c18' },
  { x: 5, y: 16, w: 14, fill: '#fff4d4' },
  { x: 19, y: 16, w: 3, fill: '#261c18' },
  { x: 2, y: 17, w: 1, fill: '#261c18' },
  { x: 3, y: 17, w: 1, fill: '#ff6b4a' },
  { x: 4, y: 17, w: 1, fill: '#261c18' },
  { x: 5, y: 17, w: 14, fill: '#e5d3a8' },
  { x: 19, y: 17, w: 3, fill: '#261c18' },
  { x: 2, y: 18, w: 1, fill: '#261c18' },
  { x: 3, y: 18, w: 1, fill: '#ff6b4a' },
  { x: 4, y: 18, w: 18, fill: '#261c18' },
  { x: 2, y: 19, w: 1, fill: '#261c18' },
  { x: 3, y: 19, w: 1, fill: '#ff6b4a' },
  { x: 4, y: 19, w: 14, fill: '#d9412b' },
  { x: 18, y: 19, w: 2, fill: '#a82618' },
  { x: 20, y: 19, w: 2, fill: '#261c18' },
  { x: 2, y: 20, w: 2, fill: '#261c18' },
  { x: 4, y: 20, w: 14, fill: '#d9412b' },
  { x: 18, y: 20, w: 2, fill: '#a82618' },
  { x: 20, y: 20, w: 2, fill: '#261c18' },
  { x: 2, y: 21, w: 3, fill: '#261c18' },
  { x: 5, y: 21, w: 2, fill: '#ffe07a' },
  { x: 7, y: 21, w: 1, fill: '#261c18' },
  { x: 8, y: 21, w: 2, fill: '#ffe07a' },
  { x: 10, y: 21, w: 1, fill: '#261c18' },
  { x: 11, y: 21, w: 2, fill: '#ffe07a' },
  { x: 13, y: 21, w: 1, fill: '#261c18' },
  { x: 14, y: 21, w: 2, fill: '#ffe07a' },
  { x: 16, y: 21, w: 1, fill: '#261c18' },
  { x: 17, y: 21, w: 2, fill: '#ffe07a' },
  { x: 19, y: 21, w: 3, fill: '#261c18' },
  { x: 3, y: 22, w: 2, fill: '#261c18' },
  { x: 5, y: 22, w: 2, fill: '#ffc928' },
  { x: 7, y: 22, w: 1, fill: '#261c18' },
  { x: 8, y: 22, w: 2, fill: '#ffc928' },
  { x: 10, y: 22, w: 1, fill: '#261c18' },
  { x: 11, y: 22, w: 2, fill: '#ffc928' },
  { x: 13, y: 22, w: 1, fill: '#261c18' },
  { x: 14, y: 22, w: 2, fill: '#ffc928' },
  { x: 16, y: 22, w: 1, fill: '#261c18' },
  { x: 17, y: 22, w: 2, fill: '#ffc928' },
  { x: 19, y: 22, w: 2, fill: '#261c18' },
  { x: 4, y: 23, w: 16, fill: '#261c18' },
];

function PixelCartridge({ className }: { className: string }) {
  return (
    <svg
      className={className}
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable={false}
    >
      {CARTRIDGE_RECTS.map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.w} height={1} fill={r.fill} />
      ))}
    </svg>
  );
}

export function Brand({ light = false, compact = false, asLink = true }: BrandProps) {
  const content = (
    <>
      <PixelCartridge className={styles.seal} />
      <span className={styles.word}>
        <span className={styles.name}>一点以后</span>
        {!compact && <span className={styles.sub}>{'AFTER ONE · 2号桌夜账'}</span>}
      </span>
    </>
  );
  const className = `${styles.brand}${light ? ` ${styles.light}` : ''}${compact ? ` ${styles.compact}` : ''}`;
  if (!asLink) return <span className={className}>{content}</span>;
  return (
    <a className={className} href="#top" aria-label="一点以后 · 回到页面顶部">
      {content}
    </a>
  );
}
