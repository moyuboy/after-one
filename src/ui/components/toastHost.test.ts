import { describe, expect, it } from 'vitest';
import { pickTopModalDialog, type DialogLike } from './Toast';

function fakeDialog(open: boolean, isModal: boolean): DialogLike {
  return {
    open,
    matches: (sel: string) => (sel === 'dialog' ? true : sel === ':modal' ? isModal : false),
  };
}

describe('Toast 宿主选择（避免被 modal dialog top-layer 遮住）', () => {
  it('没有打开的 modal 时返回 null（交给 document.body）', () => {
    expect(pickTopModalDialog([])).toBeNull();
    expect(pickTopModalDialog([fakeDialog(false, false)])).toBeNull();
    // 非模态 open dialog 不支持 :modal，会走兜底最后一个 open
    const nonModalOpen = { open: true, matches: () => false };
    expect(pickTopModalDialog([nonModalOpen])).toBe(nonModalOpen);
  });

  it('多个 dialog 打开时返回最上层（最后一个）的 open modal', () => {
    const first = fakeDialog(true, true);
    const top = fakeDialog(true, true);
    expect(pickTopModalDialog([first, fakeDialog(false, true), top])).toBe(top);
  });
});
