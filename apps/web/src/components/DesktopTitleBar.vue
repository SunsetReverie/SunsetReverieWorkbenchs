<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { getPlatform, hasDesktopWindowBridge } from '@workbench/platform';
import { WbIcon } from '@workbench/ui';

/**
 * Windows 桌面端自绘标题栏。
 *
 * 主窗口在 Windows 下用 `titleBarStyle: 'hidden'` 隐藏系统标题栏，但保留窗口边框 ——
 * 这样拖边缩放仍然可用。系统自带的三个按钮随之消失，改由这里画：
 * 最小化、最大化 / 还原、关闭。按钮只暴露三个标准动作，不重复托盘行为。
 *
 * 浏览器与 macOS 完全不渲染这一层：前者没有窗口可控制，后者保留交通灯。
 * 判据取 `win32` + 窗口桥接是否可用，避免把 Web 形态误判成桌面端。
 */
const platform = (globalThis as { __WORKBENCH_PLATFORM__?: string }).__WORKBENCH_PLATFORM__;
const visible = platform === 'win32' && hasDesktopWindowBridge();

const windowControls = visible ? getPlatform().window : null;
const maximized = ref(false);
let unsubscribe: (() => void) | null = null;

onMounted(() => {
  if (!windowControls) return;

  void windowControls.isMaximized().then((value) => {
    maximized.value = value;
  });
  unsubscribe = windowControls.onMaximizedChange((value) => {
    maximized.value = value;
  });
});

onBeforeUnmount(() => {
  unsubscribe?.();
  unsubscribe = null;
});

function minimize(): void {
  void windowControls?.minimize();
}

async function toggleMaximize(): Promise<void> {
  if (!windowControls) return;
  maximized.value = await windowControls.toggleMaximize();
}

function close(): void {
  void windowControls?.close();
}
</script>

<template>
  <div v-if="visible" class="win-titlebar" @dblclick="toggleMaximize">
    <div class="win-titlebar__spacer" aria-hidden="true" />

    <div class="win-titlebar__controls" @dblclick.stop>
      <button
        class="win-titlebar__btn"
        type="button"
        aria-label="最小化窗口"
        @click.stop="minimize"
      >
        <WbIcon name="minus" :size="14" />
      </button>

      <button
        class="win-titlebar__btn"
        type="button"
        :aria-label="maximized ? '还原窗口' : '最大化窗口'"
        @click.stop="toggleMaximize"
      >
        <WbIcon :name="maximized ? 'restore' : 'maximize'" :size="14" />
      </button>

      <button
        class="win-titlebar__btn is-close"
        type="button"
        aria-label="关闭窗口"
        @click.stop="close"
      >
        <WbIcon name="close" :size="14" />
      </button>
    </div>
  </div>
</template>

<style scoped lang="less">
/*
 * 高度与 DefaultLayout.vue 的 @win-titlebar-h 保持一致；两处刻意不共享变量，
 * 避免组件样式依赖布局文件的 Less 变量注入顺序。
 */
.win-titlebar {
  position: fixed;
  inset: 0 0 auto 0;
  z-index: @z-tooltip;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: flex-end;

  /*
   * 半透明毛玻璃：既承接入下方极光背景，不会像纯白条那样突兀；
   * 又能把滚动到标题栏下方的内容糊掉，避免按钮区看起来被内容穿透。
   */
  background: color-mix(in srgb, var(--wb-color-surface-solid) 78%, transparent);
  backdrop-filter: blur(18px) saturate(160%);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
  -webkit-app-region: drag;
}

.win-titlebar__spacer {
  flex: 1;
}

.win-titlebar__controls {
  display: flex;
  height: 100%;
  -webkit-app-region: no-drag;
}

.win-titlebar__btn {
  width: 46px;
  height: 100%;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--wb-color-text-2);
  cursor: default;
  -webkit-app-region: no-drag;

  transition:
    background @dur-fast @ease-out,
    color @dur-fast @ease-out;

  &:hover {
    background: color-mix(in srgb, var(--wb-color-text-2) 12%, transparent);
  }

  &:active {
    background: color-mix(in srgb, var(--wb-color-text-2) 18%, transparent);
  }

  &.is-close {
    &:hover {
      color: var(--wb-color-on-primary);
      background: var(--wb-color-danger);
    }

    &:active {
      background: color-mix(in srgb, var(--wb-color-danger) 82%, var(--wb-color-text-1));
    }
  }
}
</style>
