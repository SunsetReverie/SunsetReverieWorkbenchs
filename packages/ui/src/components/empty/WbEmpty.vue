<script setup lang="ts">
import WbIcon from '../icon/WbIcon.vue';
import type { IconName } from '../../icons/icons';

defineOptions({ name: 'WbEmpty' });

interface Props {
  /** 图标名，默认用一个中性的文件夹 */
  icon?: IconName;
  /** 主文案 */
  title?: string;
  /** 补充说明（建议写明「下一步该做什么」） */
  description?: string;
  /** 尺寸 */
  size?: 'sm' | 'md';
}

withDefaults(defineProps<Props>(), {
  icon: 'folder',
  title: '这里还没有内容',
  description: '',
  size: 'md',
});
</script>

<template>
  <div class="wb-empty" :class="`wb-empty--${size}`">
    <div class="wb-empty__icon">
      <WbIcon :name="icon" :size="size === 'sm' ? 20 : 26" />
    </div>

    <p class="wb-empty__title">{{ title }}</p>
    <p v-if="description" class="wb-empty__desc">{{ description }}</p>

    <div v-if="$slots.default" class="wb-empty__action">
      <slot />
    </div>
  </div>
</template>

<style scoped lang="less">
/* 空态是一条**引导路径**，不是装饰。因此必须有：图标（定位）+ 说明（解释局面）
   + 操作（给出下一步）。只写「暂无数据」会让用户卡在原地。 */
.wb-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: @space-2;

  padding: @space-7 @space-4;
  text-align: center;
}

.wb-empty__icon {
  display: grid;
  place-items: center;

  width: 52px;
  height: 52px;
  border-radius: @radius-md;

  color: var(--wb-color-text-3);
  background: color-mix(in srgb, var(--wb-color-text-3) 10%, transparent);
  border: 1px solid var(--wb-glass-border-soft);
}

.wb-empty__title {
  font-size: 14px;
  font-weight: 600;
  color: var(--wb-color-text-2);
}

.wb-empty__desc {
  max-width: 320px;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--wb-color-text-3);
}

.wb-empty__action {
  margin-top: @space-2;
}

.wb-empty--sm {
  gap: 6px;
  padding: @space-5 @space-3;

  .wb-empty__icon {
    width: 40px;
    height: 40px;
    border-radius: @radius-sm;
  }

  .wb-empty__title {
    font-size: 13px;
  }
}
</style>
