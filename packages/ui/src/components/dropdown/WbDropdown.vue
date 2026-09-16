<script setup lang="ts">
import { ref } from 'vue';
import type { MenuItem } from '../../types';
import type { Placement } from '../../composables/useFloatingPosition';
import WbDivider from '../divider/WbDivider.vue';
import WbIcon from '../icon/WbIcon.vue';
import WbIconButton from '../button/WbIconButton.vue';
import WbPopover from '../popover/WbPopover.vue';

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
}

// 属性只透传给 WbPopover 与模板，不需要在 script 里再引用一次
withDefaults(defineProps<Props>(), {
  placement: 'bottom-end',
  defaultIcon: 'more',
  label: '更多操作',
});

const emit = defineEmits<{
  /** 选中某一项（禁用项不会触发） */
  select: [key: string];
}>();

const popoverRef = ref<InstanceType<typeof WbPopover> | null>(null);

/**
 * 选中菜单项。
 *
 * 禁用项直接短路；其余情况先关面板再抛事件 ——
 * 顺序反过来会让「点击后弹确认框」这类流程出现「面板还悬在上面」的视觉残留。
 *
 * @param item 被点击的菜单项
 */
function select(item: MenuItem): void {
  if (item.disabled) return;
  popoverRef.value?.close();
  emit('select', item.key);
}
</script>

<template>
  <WbPopover ref="popoverRef" :placement="placement" trigger="click">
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

    <div class="wb-dropdown__menu" role="menu">
      <template v-for="item in items" :key="item.key">
        <WbDivider v-if="item.dividerBefore" spacing="sm" />
        <button
          class="wb-dropdown__item"
          :class="{ 'is-danger': item.danger }"
          type="button"
          role="menuitem"
          :disabled="item.disabled"
          @click="select(item)"
        >
          <WbIcon v-if="item.icon" :name="item.icon" :size="15" />
          <span class="wb-dropdown__label">{{ item.label }}</span>
        </button>
      </template>
    </div>
  </WbPopover>
</template>

<style scoped lang="less">
.wb-dropdown__menu {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 168px;
}

.wb-dropdown__item {
  display: flex;
  align-items: center;
  gap: @space-2;

  width: 100%;
  height: 34px;
  padding: 0 10px;
  border-radius: @radius-sm;

  font-size: 13px;
  color: var(--wb-color-text-2);
  text-align: left;

  transition:
    background @dur-fast @ease-out,
    color @dur-fast @ease-out;

  .focus-ring();

  &:hover:not(:disabled) {
    color: var(--wb-color-text-1);
    background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}

.wb-dropdown__item.is-danger {
  color: var(--wb-color-danger);

  &:hover:not(:disabled) {
    color: var(--wb-color-danger);
    background: color-mix(in srgb, var(--wb-color-danger) 12%, transparent);
  }
}

.wb-dropdown__label {
  .truncate();
}
</style>
