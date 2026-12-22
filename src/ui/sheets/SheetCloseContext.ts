import { createContext, useContext } from 'react';

export type CloseSheetFn = () => void;

export const SheetCloseContext = createContext<CloseSheetFn | null>(null);

/** 抽屉内部关闭按钮（X / 取消）通过此 hook 走草稿确认与统一的关闭流程。 */
export function useSheetClose(fallback: CloseSheetFn): CloseSheetFn {
  const ctx = useContext(SheetCloseContext);
  return ctx ?? fallback;
}
