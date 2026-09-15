<script setup lang="ts">
defineOptions({ name: 'WbDivider' });

interface Props {
  /** 竖向分隔线（用于顶栏、工具条） */
  vertical?: boolean;
  /** 与相邻内容的外边距；传 `none` 时由父级控制 */
  spacing?: 'none' | 'sm' | 'md';
}

withDefaults(defineProps<Props>(), {
  vertical: false,
  spacing: 'md',
});
</script>

<template>
  <div
    class="wb-divider"
    :class="[
      vertical ? 'wb-divider--vertical' : 'wb-divider--horizontal',
      `wb-divider--spacing-${spacing}`,
    ]"
    role="separator"
    :aria-orientation="vertical ? 'vertical' : 'horizontal'"
  />
</template>

<style scoped lang="less">
/* 设计稿 .divider：两端透明、中间实色的渐变线，比纯色分割线更柔和 */
.wb-divider--horizontal {
  height: 1px;
  border: 0;
  background: linear-gradient(90deg, transparent, var(--wb-glass-border), transparent);
}

.wb-divider--vertical {
  width: 1px;
  align-self: stretch;
  background: linear-gradient(180deg, transparent, var(--wb-glass-border), transparent);
}

.wb-divider--spacing-none {
  margin: 0;
}

.wb-divider--spacing-sm.wb-divider--horizontal {
  margin: @space-2 0;
}
.wb-divider--spacing-sm.wb-divider--vertical {
  margin: 0 @space-2;
}

.wb-divider--spacing-md.wb-divider--horizontal {
  margin: 14px 0;
}
.wb-divider--spacing-md.wb-divider--vertical {
  margin: 0 14px;
}
</style>
