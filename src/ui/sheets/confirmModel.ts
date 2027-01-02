/**
 * 确认卡片的纯视图模型：全局 ConfirmProvider 与抽屉内联确认共用同一份默认文案和语义，
 * 避免两处分别硬编码导致「取消按钮一处叫取消、一处叫再想想 / danger 样式不一致」。
 */
export interface ConfirmOptions {
  kicker?: string;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
}

export interface ConfirmViewModel {
  kicker: string;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  tone: 'default' | 'danger';
}

export function resolveConfirmView(options: ConfirmOptions): ConfirmViewModel {
  return {
    kicker: options.kicker || 'CONFIRM',
    title: options.title,
    description: options.description,
    confirmLabel: options.confirmLabel,
    cancelLabel: options.cancelLabel || '取消',
    tone: options.tone === 'danger' ? 'danger' : 'default',
  };
}
