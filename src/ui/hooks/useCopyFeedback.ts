import { useCallback, useEffect, useRef, useState } from 'react';

/** 「已复制」短反馈状态：成功置 true，resetMs 后自动复位；重复触发清旧 timer；卸载时清理。 */
export function useCopyFeedback(resetMs = 2400): { copied: boolean; markCopied: () => void; resetCopied: () => void } {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const markCopied = useCallback(() => {
    clearTimer();
    setCopied(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setCopied(false);
    }, resetMs);
  }, [clearTimer, resetMs]);

  const resetCopied = useCallback(() => {
    clearTimer();
    setCopied(false);
  }, [clearTimer]);

  return { copied, markCopied, resetCopied };
}
