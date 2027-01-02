import { createContext, useContext } from 'react';
import type { ConfirmOptions } from './confirmModel';

export type InlineConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

/**
 * 抽屉内确认函数：当处于 <Sheet> 内部时，ConfirmProvider 不叠第二层 <dialog>，
 * 而是把确认卡片交给当前抽屉内联渲染（iOS 15 的 <dialog> 焦点圈与 fixed 锁滚更稳）。
 */
export const SheetInlineConfirmContext = createContext<InlineConfirmFn | null>(null);

export function useSheetInlineConfirm(): InlineConfirmFn | null {
  return useContext(SheetInlineConfirmContext);
}

export type CloseSheetFn = () => void;

/** 抽屉内部关闭按钮（X / 取消）通过此 context 走草稿确认与统一的关闭流程。 */
export const SheetCloseContext = createContext<CloseSheetFn | null>(null);

export function useSheetClose(fallback: CloseSheetFn): CloseSheetFn {
  const ctx = useContext(SheetCloseContext);
  return ctx ?? fallback;
}
