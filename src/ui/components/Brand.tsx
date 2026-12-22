import styles from './Brand.module.css';

interface BrandProps {
  light?: boolean;
  compact?: boolean;
  asLink?: boolean;
}

export function Brand({ light = false, compact = false, asLink = true }: BrandProps) {
  const content = (
    <>
      <span className={styles.seal} aria-hidden="true">壹</span>
      <span className={styles.word}>
        <span className={styles.name}>一点以后</span>
        {!compact && <span className={styles.sub}>AFTER ONE · 2号桌夜账</span>}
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
