<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { containerDeleteText } from '@workbench/core';
import { WbButton, WbIcon, WbIconButton, WbInput, WbModal, confirmDialog } from '@workbench/ui';

/**
 * 容器管理面板（收藏分类 / 文件文件夹）。
 *
 * ## 为什么用一个共用组件
 *
 * 两个模块的**界面形态不同**（分类是横向 chip 行、文件夹是纵向侧栏列表），
 * 但「管理」这件事完全一样：列出容器、看用量、新建、改名、删除。
 * 各写一份的结果会是两处各自演化的删除确认文案 ——
 * 而那句话恰好是**最不该有分歧**的地方（见 `containerDeleteText`）。
 *
 * 触发入口由各视图自己放（分类在工具栏、文件夹在列表头），
 * 这个组件只负责面板内部。
 *
 * ## 为什么用「回调 props」而不是 emit
 *
 * 新建/改名/删除都可能在服务端失败（同名冲突是最常见的），
 * 而 emit 是同步的 —— 组件发出去之后无从知道成没成，
 * 于是只能在**清空输入框**和**保留用户输入**之间二选一猜一个。
 * 接收返回 Promise 的回调，组件就能等结果：成功才清空，失败保留原输入。
 */

defineOptions({ name: 'ContainerManager' });

/** 面板里的一行 */
export interface ContainerItem {
  id: string;
  name: string;
  count: number;
}

const props = defineProps<{
  /** 是否显示（v-model） */
  modelValue: boolean;
  /** 面板标题，如「管理分类」 */
  title: string;
  /** 容器列表 */
  items: ContainerItem[];
  /** 容器本身的名字（「分类」/「文件夹」），用于确认文案 */
  container: string;
  /** 容器内条目的名字（「收藏」/「文件」） */
  noun: string;
  /** 删除后条目的去处（「未分类」/「未归档」） */
  orphanLabel: string;
  /** 新建输入框的占位文案 */
  placeholder?: string;
  /** 新建；失败时抛错，组件会保留输入 */
  onCreate: (name: string) => Promise<void>;
  /** 改名 */
  onRename: (id: string, name: string) => Promise<void>;
  /** 删除 */
  onRemove: (id: string) => Promise<void>;
}>();

const emit = defineEmits<{
  'update:modelValue': [visible: boolean];
}>();

/** 新建输入 */
const draft = ref('');
/** 正在新建 */
const creating = ref(false);
/** 正在改名的容器 id */
const renamingId = ref<string | null>(null);
/** 改名草稿 */
const renameDraft = ref('');
/** 正在提交的容器 id（改名校验/删除期间禁用按钮） */
const busyId = ref<string | null>(null);
/**
 * 面板根节点。
 *
 * 进入改名态时要聚焦那个输入框，但**不能用模板 ref**：
 * 它在 `v-for` 里，Vue 会把同名 ref 收成一个数组，
 * 而数组上没有 `focus()`。所以从根节点按选择器找那一个 ——
 * 同一时刻只有一行处于改名态，选择器不会歧义。
 */
const root = ref<HTMLElement | null>(null);

/** 关闭并复位内部状态 */
function close(): void {
  emit('update:modelValue', false);
  // 残留的改名草稿会在下次打开时显得莫名其妙
  renamingId.value = null;
  renameDraft.value = '';
  draft.value = '';
}

/** 新建 */
async function create(): Promise<void> {
  const name = draft.value.trim();
  if (!name || creating.value) return;

  creating.value = true;
  try {
    await props.onCreate(name);
    // 成功才清空：失败时保留输入，用户改一个字就能重试
    draft.value = '';
  } catch {
    // 错误提示由调用方 toast（它知道是哪个接口）
  } finally {
    creating.value = false;
  }
}

/**
 * 进入改名态。
 *
 * @param item 目标容器
 */
async function startRename(item: ContainerItem): Promise<void> {
  renamingId.value = item.id;
  renameDraft.value = item.name;

  await nextTick();
  root.value?.querySelector<HTMLInputElement>('.container-manager__row input')?.focus();
}

/** 提交改名 */
async function submitRename(): Promise<void> {
  const id = renamingId.value;
  if (!id) return;

  const name = renameDraft.value.trim();
  const current = props.items.find((item) => item.id === id);

  // 没改或改空了就当作取消：发一个无意义的请求只会浪费一次往返，
  // 而「改成空名字」服务端本来也会拒绝
  if (!name || name === current?.name) {
    renamingId.value = null;
    return;
  }

  busyId.value = id;
  try {
    await props.onRename(id, name);
    renamingId.value = null;
  } catch {
    // 保留改名态与输入：同名冲突时用户想改的正是这几个字
  } finally {
    busyId.value = null;
  }
}

/**
 * 删除（带确认）。
 *
 * @param item 目标容器
 */
async function remove(item: ContainerItem): Promise<void> {
  const { message } = containerDeleteText({
    count: item.count,
    container: props.container,
    noun: props.noun,
    orphanLabel: props.orphanLabel,
  });

  const confirmed = await confirmDialog({
    title: `删除「${item.name}」？`,
    description: message,
    confirmText: '删除',
    danger: true,
  });
  if (!confirmed) return;

  busyId.value = item.id;
  try {
    await props.onRemove(item.id);
  } catch {
    // 同上，提示由调用方负责
  } finally {
    busyId.value = null;
  }
}

/** 面板打开时清空草稿（可能是上次失败留下的） */
watch(
  () => props.modelValue,
  (visible) => {
    if (visible) {
      draft.value = '';
      renamingId.value = null;
    }
  },
);
</script>

<template>
  <WbModal
    :model-value="modelValue"
    :title="title"
    size="sm"
    @update:model-value="(visible: boolean) => !visible && close()"
  >
    <div ref="root" class="container-manager">
      <ul v-if="items.length > 0" class="container-manager__list">
        <li v-for="item in items" :key="item.id" class="container-manager__row">
          <!-- 改名态：原地换成输入框，避免再开一层弹窗 -->
          <WbInput
            v-if="renamingId === item.id"
            v-model="renameDraft"
            size="sm"
            :aria-label="`重命名 ${item.name}`"
            @keyup.enter="submitRename"
            @keyup.esc="renamingId = null"
            @blur="submitRename"
          />

          <template v-else>
            <span class="container-manager__name">{{ item.name }}</span>
            <span class="container-manager__count">{{ item.count }}</span>

            <div class="container-manager__actions">
              <WbIconButton
                icon="edit"
                size="sm"
                :label="`重命名 ${item.name}`"
                :disabled="busyId === item.id"
                @click="startRename(item)"
              />
              <WbIconButton
                icon="trash"
                size="sm"
                :label="`删除 ${item.name}`"
                :disabled="busyId === item.id"
                @click="remove(item)"
              />
            </div>
          </template>
        </li>
      </ul>

      <p v-else class="container-manager__empty">还没有{{ container }}，在下面新建一个。</p>

      <div class="container-manager__create">
        <WbInput
          v-model="draft"
          size="sm"
          :placeholder="placeholder ?? `新${container}名称`"
          :aria-label="`新${container}名称`"
          @keyup.enter="create"
        />
        <WbButton size="sm" :loading="creating" :disabled="!draft.trim()" @click="create">
          <template #icon><WbIcon name="plus" :size="14" /></template>
          新建
        </WbButton>
      </div>
    </div>

    <template #footer="{ close: closeModal }">
      <WbButton variant="ghost" size="sm" @click="closeModal">关闭</WbButton>
    </template>
  </WbModal>
</template>

<style scoped lang="less">
.container-manager {
  display: flex;
  flex-direction: column;
  gap: @space-3;
}

.container-manager__list {
  display: flex;
  flex-direction: column;
  /* 容器多了之后面板会很长，限高滚动而不是把弹窗撑出屏幕 */
  max-height: 260px;
  overflow-y: auto;

  list-style: none;
}

.container-manager__row {
  display: flex;
  align-items: center;
  gap: @space-2;

  min-height: 34px;
  padding: 2px 4px;
  border-radius: @radius-sm;

  &:hover {
    background: color-mix(in srgb, var(--wb-color-text-3) 8%, transparent);

    /* 操作按钮平时隐身：一屏里排开十几个删除按钮太吵 */
    .container-manager__actions {
      opacity: 1;
    }
  }
}

.container-manager__name {
  flex: 1;
  min-width: 0;

  font-size: 13px;
  color: var(--wb-color-text-1);

  .truncate();
}

.container-manager__count {
  flex: none;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;
}

.container-manager__actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;

  opacity: 0;
  transition: opacity @dur-fast @ease-out;

  /* 键盘用户也要能拿到这些按钮，不能只靠 :hover */
  &:focus-within {
    opacity: 1;
  }
}

.container-manager__empty {
  padding: @space-2 0;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.container-manager__create {
  display: flex;
  align-items: center;
  gap: @space-2;

  padding-top: @space-2;
  border-top: 1px solid var(--wb-glass-border-soft);
}
</style>
