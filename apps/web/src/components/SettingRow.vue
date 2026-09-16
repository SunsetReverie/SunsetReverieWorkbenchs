<script setup lang="ts">
/**
 * 设置项行（标签 + 说明 + 右侧控件）。
 *
 * 抽成组件不是为了复用样式那么简单 —— 设置页有二十来行，
 * 逐行手写「标签 / 说明 / 控件」三段结构时，最容易出的问题是
 * **说明漏写**：那一行就变成了「专业名词 + 一个开关」，
 * 用户只能靠猜。把结构固定下来，说明就成了一个显式参数而不是可选项。
 */
defineProps<{
  /** 设置项名称 */
  label: string;
  /** 说明：讲清「改了会怎样」，而不是复述标签 */
  desc?: string;
  /** 是否纵向排列（控件较宽时用，如路径展示、按钮组） */
  stacked?: boolean;
}>();
</script>

<template>
  <div class="set-row" :class="{ 'is-stacked': stacked }">
    <div class="set-text">
      <div class="set-label">{{ label }}</div>
      <div v-if="desc" class="set-desc">{{ desc }}</div>
    </div>

    <div class="set-control">
      <slot />
    </div>
  </div>
</template>

<style scoped lang="less">
.set-row {
  display: flex;
  align-items: center;
  gap: @space-4;

  padding: 13px 0;

  & + & {
    border-top: 1px solid var(--wb-glass-border-soft);
  }
}

.set-row.is-stacked {
  flex-direction: column;
  align-items: stretch;
  gap: @space-2;
}

.set-text {
  flex: 1;
  min-width: 0;
}

.set-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--wb-color-text-1);
}

.set-desc {
  margin-top: 3px;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--wb-color-text-3);
}

.set-control {
  flex: none;

  /* 下沉样式：槽位里的原生控件保持全站一致的外观，
     不必在每个用到的地方重复写一遍 */
  :deep(select),
  :deep(input[type='text']),
  :deep(input[type='number']),
  :deep(input[type='password']) {
    height: 34px;
    padding: 0 11px;
    border-radius: @radius-md;

    font-family: var(--wb-font-family);
    font-size: 12.5px;
    color: var(--wb-color-text-1);

    background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
    border: 1px solid var(--wb-glass-border-soft);

    .focus-ring();
  }

  :deep(select) {
    min-width: 130px;
    cursor: pointer;
  }
}

.is-stacked .set-control {
  width: 100%;

  :deep(select),
  :deep(input) {
    width: 100%;
  }
}

/* 窄屏：控件换行到下一行，否则说明文字会被挤成一列单字 */
.only-bp(xs, {
  .set-row {
    flex-direction: column;
    align-items: stretch;
    gap: @space-2;
  }
});
</style>
