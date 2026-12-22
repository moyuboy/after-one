import { createContext, useContext } from 'react';
import type { ConfirmOptions } from './ConfirmProvider';

export type InlineConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

/**
 * 抽屉内内联确认：当处于 <Sheet> 内部时，ConfirmProvider 不叠第二层 <dialog>，
 * 而是把确认卡片交给当前抽屉内联渲染（iOS 15 的 <dialog> 焦点圈与 fixed 锁滚更稳）。
 */
export const SheetInlineConfirmContext = createContext<InlineConfirmFn | null>(null);

export function useSheetInlineConfirm(): InlineConfirmFn | null {
  return useContext(SheetInlineConfirmContext);
}
