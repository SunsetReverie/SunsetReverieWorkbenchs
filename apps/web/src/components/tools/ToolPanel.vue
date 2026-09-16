<script setup lang="ts">
import { WbIcon, type IconName } from '@workbench/ui';

/**
 * 工具面板的共用外壳。
 *
 * 八个工具的**表单各不相同**，但「标题 + 说明 + 右上角操作 + 内容区」
 * 这一层完全一致。抽出来的价值不只是省几行：面板之间的标题字号、
 * 内边距、操作按钮位置若各写一套，并排看起来就会歪。
 */
defineProps<{
  title: string;
  desc: string;
  icon: IconName;
}>();
</script>

<template>
  <section class="tool-panel wb-glass">
    <header class="tool-panel__head">
      <div class="tool-panel__title">
        <WbIcon :name="icon" :size="17" />
        <div>
          <h2>{{ title }}</h2>
          <p>{{ desc }}</p>
        </div>
      </div>

      <div class="tool-panel__actions">
        <slot name="actions" />
      </div>
    </header>

    <div class="tool-panel__body">
      <slot />
    </div>
  </section>
</template>

<style scoped lang="less">
.tool-panel {
  padding: @space-4;
  border-radius: @radius-lg;
}

.tool-panel__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: @space-3;

  padding-bottom: @space-3;
  border-bottom: 1px solid var(--wb-glass-border-soft);
}

.tool-panel__title {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  min-width: 0;

  h2 {
    font-size: 14px;
    font-weight: 600;
    color: var(--wb-color-text-1);
  }

  p {
    margin-top: 2px;
    font-size: 11.5px;
    color: var(--wb-color-text-3);
  }
}

.tool-panel__actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: @space-2;
}

.tool-panel__body {
  padding-top: @space-3;
}
</style>
