<script setup lang="ts">
defineOptions({ name: 'WbKbd' });

interface Props {
  /** 组合键的各段，如 ['⌘', 'K'] */
  keys?: string[];
}

withDefaults(defineProps<Props>(), {
  keys: () => [],
});
</script>

<template>
  <kbd class="wb-kbd">
    <template v-if="keys.length">
      <span v-for="(key, index) in keys" :key="index" class="wb-kbd__key">{{ key }}</span>
    </template>
    <slot v-else />
  </kbd>
</template>

<style scoped lang="less">
/* 快捷键提示：轻玻璃 + 等宽字体，视觉重量必须低于正文，不能抢注意力 */
.wb-kbd {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: none;

  padding: 2px 7px;
  border-radius: 7px;

  font-family: 'SF Mono', Menlo, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 600;
  color: var(--wb-color-text-3);

  background: linear-gradient(135deg, var(--wb-glass-hi-light), var(--wb-glass-lo-light));
  border: 1px solid var(--wb-glass-border-soft);
}

.wb-kbd__key + .wb-kbd__key::before {
  content: '';
  margin-right: 1px;
}
</style>
