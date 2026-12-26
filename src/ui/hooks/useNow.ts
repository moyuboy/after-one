import { useEffect, useState } from 'react';

/**
 * 20 秒一跳的“现在”；回前台/获得焦点时立即校准。
 * clockOffsetMs 来自最近一次服务端响应，用来抵消本机时钟偏差；离线时沿用上次校准值。
 */
export function useNow(intervalMs = 20_000, clockOffsetMs = 0): Date {
  const [now, setNow] = useState<Date>(() => new Date(Date.now() + clockOffsetMs));

  useEffect(() => {
    const tick = () => setNow(new Date(Date.now() + clockOffsetMs));
    tick();
    const timer = window.setInterval(tick, intervalMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    window.addEventListener('focus', tick);
    window.addEventListener('online', tick);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', tick);
      window.removeEventListener('online', tick);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [intervalMs, clockOffsetMs]);

  return now;
}
