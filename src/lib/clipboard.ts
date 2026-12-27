/**
 * 安全上下文优先用 Clipboard API；旧浏览器、非安全上下文或权限被拒时退回隐藏 textarea。
 *
 * 注意：抽屉用原生 showModal() 打开时，<dialog> 之外的 body 子树全部 inert。
 * 若仍把临时 textarea 挂到 body，focus()/select() 会被 inert 吞掉，copy 事件选区为空，
 * execCommand('copy') 却可能返回 true，界面就会误报「已复制」。因此必须挂进当前打开的
 * 最上层 dialog（没有对话框时才用 body），并在结束后把焦点还给原触发控件。
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 继续走回退方案。
  }

  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const openDialogs = Array.from(document.querySelectorAll<HTMLDialogElement>('dialog[open]'));
  const host = openDialogs[openDialogs.length - 1] ?? document.body;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.setAttribute('aria-hidden', 'true');
  textarea.tabIndex = -1;
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  textarea.style.top = '0';
  textarea.style.opacity = '0';
  try {
    host.appendChild(textarea);
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  }
}
