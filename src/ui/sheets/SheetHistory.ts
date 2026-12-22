/**
 * 抽屉 History 占位管理（单占位复用模型）：
 * - 任意时刻 history 栈顶最多只有一个属于本应用的占位（activePlaceholderId）。
 * - 抽屉同帧切换（详情 -> 重交/改时间）时，新抽屉直接复用栈顶已有占位，不再 push、也不 back。
 * - 只有最后一个抽屉卸载后延迟 30ms 确认无新抽屉存活，才执行一次 history.back() 弹掉该占位；
 *   因为此时所有抽屉的 popstate 监听都已卸载，这个回退绝不会误关任何抽屉。
 * - 用户按系统返回触发 popstate：先把 activePlaceholderId 标记为已被弹掉（消费），再交给抽屉判断关或留；
 *   若用户选择“继续填写”，调用 rearm() 重新推入一个占位保持后退行为一致。
 */

let activePlaceholderId: string | null = null;
let liveCount = 0;
let cleanupTimer: ReturnType<typeof setTimeout> | null = null;

export interface SheetHistoryHandle {
  readonly id: string;
  markConsumed: () => void;
  rearm: () => void;
}

function newId(): string {
  return `ao_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function acquireSheetHistory(): SheetHistoryHandle {
  liveCount += 1;
  if (cleanupTimer !== null) {
    clearTimeout(cleanupTimer);
    cleanupTimer = null;
  }

  const topId = window.history.state?.afterOneSheet;
  let myId: string;
  if (activePlaceholderId && topId === activePlaceholderId) {
    myId = activePlaceholderId;
  } else {
    myId = newId();
    activePlaceholderId = myId;
    window.history.pushState({ afterOneSheet: myId }, '');
  }

  let currentId = myId;
  const handle: SheetHistoryHandle = {
    get id() {
      return currentId;
    },
    markConsumed() {
      if (activePlaceholderId === currentId) activePlaceholderId = null;
    },
    rearm() {
      currentId = newId();
      activePlaceholderId = currentId;
      window.history.pushState({ afterOneSheet: currentId }, '');
    },
  };

  return handle;
}

export function releaseSheetHistory(): void {
  liveCount = Math.max(0, liveCount - 1);
  // 注意：若占位还没被 popstate 弹掉，它仍然留在 history 栈顶，activePlaceholderId 保留给下一个抽屉或延迟清理使用。
  if (liveCount === 0) {
    if (cleanupTimer !== null) clearTimeout(cleanupTimer);
    cleanupTimer = setTimeout(() => {
      cleanupTimer = null;
      if (liveCount > 0) return; // 已被新打开的抽屉接管，保留占位
      const idToPop = activePlaceholderId;
      if (idToPop && window.history.state?.afterOneSheet === idToPop) {
        activePlaceholderId = null;
        try { window.history.back(); } catch { /* ignore */ }
      } else {
        activePlaceholderId = null;
      }
    }, 30);
  }
}
