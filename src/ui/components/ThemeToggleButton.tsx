import { useTheme } from '../hooks/useTheme';
import { IconMoon, IconSun } from './Icons';

export interface ThemeToggleButtonProps {
  className?: string;
  title?: string;
  shortTitle?: boolean;
  dataTestId?: string;
  size?: number;
}

/** 开关灯按钮（与 useTheme 共享状态），供门页与主界面顶栏复用。 */
export function ThemeToggleButton({ className, title, shortTitle = false, dataTestId, size = 22 }: ThemeToggleButtonProps) {
  const { theme, toggleTheme } = useTheme();
  return (
    <button
      type="button"
      className={className}
      onClick={toggleTheme}
      aria-label={theme === 'dark' ? '切换到开灯模式（浅色）' : '切换到关灯模式（深色）'}
      title={title ?? (theme === 'dark' ? (shortTitle ? '开灯' : '开灯（浅色）') : (shortTitle ? '关灯' : '关灯（夜间深色）'))}
      {...(dataTestId ? { 'data-testid': dataTestId } : {})}
    >
      {theme === 'dark' ? <IconSun size={size} /> : <IconMoon size={size} />}
    </button>
  );
}
