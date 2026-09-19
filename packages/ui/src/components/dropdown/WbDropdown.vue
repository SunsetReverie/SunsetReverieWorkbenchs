<script setup lang="ts">
import { ref } from 'vue';
import type { MenuItem } from '../../types';
import type { Placement } from '../../composables/useFloatingPosition';
import WbIconButton from '../button/WbIconButton.vue';
import WbPopover from '../popover/WbPopover.vue';
import WbMenuList from '../menu/WbMenuList.vue';

defineOptions({ name: 'WbDropdown' });

interface Props {
  /** 菜单项 */
  items: readonly MenuItem[];
  /** 浮层位置 */
  placement?: Placement;
  /** 未提供 trigger 插槽时使用的默认按钮图标 */
  defaultIcon?: 'more' | 'chevron-down';
  /** 未提供 trigger 插槽时使用的按钮无障碍标签 */
  label?: string;
  /** 触发方式：hover 适合头像这类「移入即预览」的入口 */
  trigger?: 'click' | 'hover';
}

// 属性只透传给 WbPopover 与模板，不需要在 script 里再引用一次
withDefaults(defineProps<Props>(), {
  placement: 'bottom-end',
  defaultIcon: 'more',
  label: '更多操作',
  trigger: 'click',
});

const emit = defineEmits<{
  /** 选中某一项（禁用项不会触发） */
  select: [key: string];
}>();

const popoverRef = ref<InstanceType<typeof WbPopover> | null>(null);

/**
 * 选中菜单项。
 *
 * 禁用项已在 WbMenuList 里短路；这里先关面板再抛事件 ——
 * 顺序反过来会让「点击后弹确认框」这类流程出现「面板还悬在上面」的视觉残留。
 *
 * @param item 被点击的菜单项
 */
function select(item: MenuItem): void {
  popoverRef.value?.close();
  emit('select', item.key);
}
</script>

<template>
  <WbPopover ref="popoverRef" :placement="placement" :trigger="trigger">
    <template #trigger="{ active }">
      <slot name="trigger" :active="active">
        <!--
          ⚠️ 这里**不能**再写 `@click="toggle"`。
          
          `WbPopover` 的触发包裹层已经绑了 `@click`（`onTriggerClick`），
          按钮上的点击会冒泡过去 —— 再绑一次就是**切换两次**，
          净效果为零，菜单永远打不开。
          
          这个 bug 存在了很久且很难被发现：DevUiView 的示例与待办的行操作菜单
          全都用默认触发按钮，也就是**全都点不开**。只有「直接用鼠标点外层
          div」才能打开 —— 而那正是用户点不到的地方。
          见 WbDropdown.test.ts 里的回归用例。
        -->
        <WbIconButton :icon="defaultIcon" :label="label" :active="active" />
      </slot>
    </template>

    <!-- 条目渲染在 WbMenuList（与 WbContextMenu 共用同一份） -->
    <WbMenuList :items="items" @select="select" />
  </WbPopover>
</template>
