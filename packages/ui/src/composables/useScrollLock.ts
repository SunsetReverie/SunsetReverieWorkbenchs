import { onScopeDispose, watch, type Ref } from 'vue';

/** 当前锁的引用计数：多个遮罩同时打开时，最后一个关闭才真正解锁 */
let lockCount = 0;
let savedOverflow = '';
let savedPaddingRight = '';

/** 真正加锁：锁 body 滚动，并补偿滚动条宽度避免页面横向跳动 */
function lock(): void {
  if (typeof document === 'undefined') return;
  if (lockCount === 0) {
    const body = document.body;
    savedOverflow = body.style.overflow;
    savedPaddingRight = body.style.paddingRight;

    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      body.style.paddingRight = `${scrollbarWidth}px`;
    }
  }
  lockCount += 1;
}

/** 真正解锁：引用计数归零时恢复原状 */
function unlock(): void {
  if (typeof document === 'undefined') return;
  lockCount = Math.max(0, lockCount - 1);
  if (lockCount === 0) {
    document.body.style.overflow = savedOverflow;
    document.body.style.paddingRight = savedPaddingRight;
  }
}

/**
 * 滚动锁：遮罩（Modal / Drawer）打开时锁住 `body` 滚动。
 *
 * 用引用计数实现，因此多层遮罩叠加时不会出现
 * 「关掉上层遮罩，下层还在但页面已经能滚」的问题。
 *
 * @param active 是否处于激活状态（通常传 `visible` 的 ref）
 *
 * @example
 * const visible = ref(false);
 * useScrollLock(visible);
 */
export function useScrollLock(active: Ref<boolean>): void {
  let locked = false;

  watch(
    active,
    (isActive) => {
      if (isActive && !locked) {
        lock();
        locked = true;
      } else if (!isActive && locked) {
        unlock();
        locked = false;
      }
    },
    { immediate: true },
  );

  // 组件销毁时兜底解锁，避免异常路径下 body 永久卡死
  onScopeDispose(() => {
    if (locked) {
      unlock();
      locked = false;
    }
  });
}

/** 供测试使用：把计数与 body 样式强制复位 */
export function resetScrollLockForTest(): void {
  lockCount = 0;
  if (typeof document !== 'undefined') {
    document.body.style.overflow = '';
    document.body.style.paddingRight = '';
  }
}
