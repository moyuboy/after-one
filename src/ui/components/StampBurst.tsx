import { useEffect } from 'react';
import styles from '../../App.module.css';

export interface StampState {
  id: number;
  text: string;
  sub?: string;
}

interface StampBurstProps {
  stamp: StampState | null;
  onDone: (id: number) => void;
}

/** 保存凭证后的一次性盖章反馈；装饰性，不进入可访问性树，也不阻止点击。 */
export function StampBurst({ stamp, onDone }: StampBurstProps) {
  useEffect(() => {
    if (!stamp) return;
    const timer = window.setTimeout(() => onDone(stamp.id), 1250);
    return () => window.clearTimeout(timer);
  }, [stamp, onDone]);

  if (!stamp) return null;
  return (
    <div className={styles.stampBurst} aria-hidden="true" key={stamp.id} data-testid="stamp-burst">
      <div className={styles.stampBurstInner}>
        <span className={styles.stampBurstText}>{stamp.text}</span>
        {stamp.sub && <span className={styles.stampBurstSub}>{stamp.sub}</span>}
      </div>
    </div>
  );
}
