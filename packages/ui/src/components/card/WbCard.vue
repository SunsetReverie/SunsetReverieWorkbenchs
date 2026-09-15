<script setup lang="ts">
import type { MaterialLevel } from '@workbench/shared';

defineOptions({ name: 'WbCard' });

interface Props {
  /**
   * 材质档位。
   * 注意：这是「元素自身语义」，**不可由用户切换**；
   * 用户能切换的全局浓度（data-glass）只缩放每档的基础模糊半径。
   * 见 docs/设计系统与组件库.md §2.4。
   */
  material?: MaterialLevel;
  /** 是否可悬停抬起（列表卡片用） */
  hoverable?: boolean;
  /** 去掉内边距（用于自定义内容，如表格、编辑器） */
  flush?: boolean;
  /** 语义标签，默认 div；作为可点区域时可传 'a' 或 'button' */
  as?: 'div' | 'section' | 'article' | 'a' | 'button';
}

const props = withDefaults(defineProps<Props>(), {
  material: 'standard',
  hoverable: false,
  flush: false,
  as: 'div',
});
</script>

<template>
  <!--
    必须同时带 wb-glass 类：data-glass="off" 的全局纯色降级依赖它。
    忘记加类不会报错，只会在「关闭玻璃」时露馅 —— 这类问题只能靠约定与检查单拦住。
  -->
  <component
    :is="props.as"
    class="wb-card wb-glass"
    :class="[`wb-card--${material}`, { 'wb-card--hoverable': hoverable, 'wb-card--flush': flush }]"
  >
    <header v-if="$slots.header" class="wb-card__header">
      <slot name="header" />
    </header>

    <div class="wb-card__body">
      <slot />
    </div>

    <footer v-if="$slots.footer" class="wb-card__footer">
      <slot name="footer" />
    </footer>
  </component>
</template>

<style scoped lang="less">
.wb-card {
  /* 卡片用「标准」材质：渐变背景而非纯色 ——
     纯色会丢掉设计稿「左上受光」的立体感，玻璃看起来像磨砂塑料板 */
  .glass(standard);

  color: var(--wb-color-text-1);

  &:not(.wb-card--flush) {
    .card-padding();
  }

  transition:
    transform @dur-base @ease-out,
    box-shadow @dur-base @ease-out;
}

.wb-card--strong {
  .glass(strong);
}

.wb-card--light {
  .glass(light);
}

/* 只有标准档才需要圆角覆盖（strong/light 的 mixin 已各自设过） */
.wb-card--strong,
.wb-card--light {
  border-radius: var(--wb-radius-lg);
}

.wb-card--hoverable:hover {
  transform: translateY(-2px);
  box-shadow:
    var(--wb-shadow-panel),
    0 6px 20px var(--wb-glow-soft);
}

.wb-card__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-3;
  margin-bottom: @space-3;
}

.wb-card__footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: @space-2;
  margin-top: @space-3;
}
</style>
