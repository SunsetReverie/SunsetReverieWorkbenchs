<script setup lang="ts">
import { computed, toRef } from 'vue';
import { useScrollLock } from '../../composables/useScrollLock';

defineOptions({ name: 'WbLoading' });

interface Props {
  /** 尺寸 */
  size?: 'sm' | 'md' | 'lg';
  /** 加载文案 */
  label?: string;
  /** 全屏遮罩模式（用于路由切换、初始加载） */
  fullscreen?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  size: 'md',
  label: '',
  fullscreen: false,
});

/** 全屏遮罩时锁滚动，避免用户在加载中滚动到一半的页面 */
useScrollLock(toRef(props, 'fullscreen'));

/** 圆环直径 */
const diameter = computed(() => ({ sm: 16, md: 26, lg: 38 })[props.size]);
</script>

<template>
  <div
    class="wb-loading"
    :class="[`wb-loading--${size}`, { 'wb-loading--fullscreen': fullscreen }]"
  >
    <div
      class="wb-loading__box"
      :class="{ 'wb-glass': fullscreen }"
      role="status"
      :aria-label="label || '加载中'"
    >
      <svg class="wb-loading__spinner" :width="diameter" :height="diameter" viewBox="0 0 24 24">
        <circle
          cx="12"
          cy="12"
          r="9"
          fill="none"
          stroke="currentColor"
          stroke-width="2.6"
          opacity="0.22"
        />
        <path
          d="M21 12a9 9 0 0 0-9-9"
          fill="none"
          stroke="currentColor"
          stroke-width="2.6"
          stroke-linecap="round"
        />
      </svg>

      <span v-if="label" class="wb-loading__label">{{ label }}</span>
    </div>
  </div>
</template>

<style scoped lang="less">
.wb-loading {
  display: grid;
  place-items: center;
  color: var(--wb-color-primary);
}

.wb-loading__box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: @space-3;
  padding: @space-3;
  border-radius: var(--wb-radius-lg);
}

.wb-loading__spinner {
  animation: wb-loading-spin 0.8s linear infinite;
}

.wb-loading__label {
  font-size: 13px;
  color: var(--wb-color-text-2);
}

.wb-loading--fullscreen {
  position: fixed;
  inset: 0;
  z-index: @z-lock;
  background: color-mix(in srgb, var(--wb-color-text-1) 24%, transparent);
  backdrop-filter: blur(3px);

  /* 全屏遮罩用「强玻璃」：它盖住所有内容，文字必须清晰 */
  .wb-loading__box {
    .glass(strong);

    padding: @space-6 @space-7;
  }
}

@keyframes wb-loading-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
