<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { resolveDueState, type DueState } from '@workbench/core';
import {
  WbBadge,
  WbButton,
  WbCard,
  WbCheckbox,
  WbDateInput,
  WbDivider,
  WbDropdown,
  WbEmpty,
  WbIcon,
  WbInput,
  WbModal,
  WbPill,
  WbRing,
  WbSegmented,
  WbSkeleton,
  WbTag,
  confirmDialog,
  toast,
  type MenuItem,
  type Tone,
} from '@workbench/ui';
import type { Todo, TodoPriority } from '@workbench/shared';
import { useTodosStore, type TodoFilter } from '../stores/todos';
import { useDragSort } from '../composables/useDragSort';
import TagPicker from '../components/TagPicker.vue';

const store = useTodosStore();

/* ==================== 到期展示 ==================== */

/**
 * 当前时间。
 *
 * 作为响应式依赖参与「已逾期 / 今天」的判定：不刷新它的话，
 * 页面开着不动时「今天 14:00」永远不会变成「已逾期」。
 * 每分钟更新一次即可 —— 显示精度就是分钟。
 */
/**
 * 拖拽排序。
 *
 * 落位后走 store 的 `reorder` —— 它负责算「位次补丁」（见 core 的
 * `buildSortPatches`：只在可见项**已占据的位次**之间调换，
 * 因此不会与筛选/分页之外的任务撞位）。
 */
const { setContainer, draggingId, showIndicatorBefore, showIndicatorAtEnd, startDrag, move } =
  useDragSort<Todo>({
    items: () => store.list,
    onDrop: async (orderedIds) => {
      try {
        await store.reorder(orderedIds);
      } catch {
        toast.error('排序保存失败，已恢复原顺序');
      }
    },
  });

const now = ref(Date.now());
let clock: number | null = null;

/* ==================== 新建 ==================== */

/** 是否展开新建表单 */
const creating = ref(false);
const draftTitle = ref('');
const draftPriority = ref<TodoPriority>('mid');
const draftDueAt = ref<number | null>(null);
const saving = ref(false);

/** 新建表单里标题输入框的引用（用于展开后自动聚焦） */
const createInputRef = ref<InstanceType<typeof WbInput> | null>(null);

/** 是否正在编辑（编辑用弹窗，避免行内表单把列表挤变形） */
const editing = ref<Todo | null>(null);
const editTitle = ref('');
const editPriority = ref<TodoPriority>('mid');
const editDueAt = ref<number | null>(null);
/** 编辑弹窗里的标签（保存时随其它字段一起提交） */
const editTagIds = ref<string[]>([]);

/** 优先级选项 */
const PRIORITY_OPTIONS = [
  { value: 'high', label: '高' },
  { value: 'mid', label: '中' },
  { value: 'low', label: '低' },
];

/** 关键词输入（本地态 + 防抖，避免每敲一个字打一次接口） */
const keywordInput = ref('');
let keywordTimer: number | null = null;

/* ==================== 派生数据 ==================== */

/** 筛选胶囊的选中值（可写，直接触发查询） */
const filterValue = computed({
  get: () => store.filter,
  set: (value: string) => void store.setFilter(value as TodoFilter),
});

/** 顶部的进度摘要 */
const progress = computed(() => store.stats?.progress ?? { done: 0, total: 0, percent: 0 });

/** 是否有任何待办（用于区分「一条都没有」与「筛选后没有」两种空态） */
const hasAnyTodo = computed(() => (store.stats?.progress.total ?? 0) > 0);

/* ==================== 生命周期 ==================== */

onMounted(() => {
  void store.refresh();
  clock = window.setInterval(() => {
    now.value = Date.now();
  }, 60_000);
});

onBeforeUnmount(() => {
  if (clock !== null) window.clearInterval(clock);
  if (keywordTimer !== null) window.clearTimeout(keywordTimer);
});

// 关键词防抖：停止输入 300ms 后才查询
watch(keywordInput, (value) => {
  if (keywordTimer !== null) window.clearTimeout(keywordTimer);
  keywordTimer = window.setTimeout(() => void store.setKeyword(value.trim()), 300);
});

/* ==================== 展示辅助 ==================== */

/**
 * 计算某条待办的到期展示态。
 *
 * @param todo 待办
 * @returns 到期状态（含可直接渲染的 label）
 */
function dueOf(todo: Todo): DueState {
  return resolveDueState(todo.dueAt, now.value, todo.status);
}

/**
 * 到期文案；无截止时间时返回 null。
 *
 * 单独抽出来是为了让模板只调用一次并拿到可判空的字符串：
 * 若在模板里写 `v-if="dueOf(todo).kind !== 'none'"` 再取 `.label`，
 * 两次独立调用之间没有类型收窄，`kind === 'none'` 那一支也就没有 label 可访问。
 *
 * @param todo 待办
 * @returns 可直接渲染的文案，或 null
 */
function dueLabel(todo: Todo): string | null {
  const state = dueOf(todo);
  return state.kind === 'none' ? null : state.label;
}

/**
 * 到期状态 → 语义色。
 *
 * @param state 到期状态
 * @returns 标签色
 */
function dueTone(state: DueState): Tone {
  if (state.kind === 'overdue') return 'red';
  if (state.kind === 'today') return 'orange';
  return 'default';
}

/**
 * 状态 → 徽标。
 *
 * @param todo 待办
 * @returns 文案与色调
 */
function statusBadge(todo: Todo): { label: string; tone: Tone } {
  if (todo.status === 'done') return { label: '已完成', tone: 'green' };
  if (dueOf(todo).kind === 'overdue') return { label: '逾期', tone: 'red' };
  if (todo.status === 'doing') return { label: '进行中', tone: 'blue' };
  return { label: '未开始', tone: 'default' };
}

/**
 * 取标签对象（用于渲染名称与颜色）。
 *
 * 标签字典来自 `stats.tagCloud`（`GET /tags` 同一份数据），
 * 因此不再单独拉一次 `/tags` —— 两处各存一份必然会不同步。
 *
 * @param id 标签 id
 * @returns 标签；未找到时返回 null
 */
function tagOf(id: string): { name: string; color: string | null } | null {
  return store.tagMap.get(id) ?? null;
}

/**
 * 行的操作菜单。
 *
 * @param todo 待办
 * @returns 菜单项（文案随当前状态变化）
 */
function rowMenu(todo: Todo): MenuItem[] {
  return [
    todo.status === 'done'
      ? { key: 'reopen', label: '标记未完成', icon: 'refresh' }
      : { key: 'done', label: '标记完成', icon: 'check' },
    { key: 'doing', label: '标为进行中', icon: 'timer', dividerBefore: todo.status === 'done' },
    { key: 'subtask', label: '添加子任务', icon: 'plus' },
    { key: 'edit', label: '编辑', icon: 'edit', dividerBefore: true },
    { key: 'delete', label: '删除', icon: 'trash', danger: true, dividerBefore: true },
  ];
}

/* ==================== 子任务 ==================== */

/**
 * 子任务输入框的草稿（按父任务 id）。
 *
 * 用「按父任务分别记草稿」而不是一个全局草稿：展开 A 写了一半、
 * 又展开 B 写一半，切回来时 A 的内容不该丢。
 */
const subtaskDraft = ref<Record<string, string>>({});
const savingSubtask = ref<string | null>(null);

/**
 * 添加一个子任务。
 *
 * @param parentId 父任务 id
 */
async function onAddSubtask(parentId: string): Promise<void> {
  const title = (subtaskDraft.value[parentId] ?? '').trim();
  if (!title) return;

  savingSubtask.value = parentId;

  try {
    await store.addSubtask(parentId, title);
    subtaskDraft.value = { ...subtaskDraft.value, [parentId]: '' };
  } catch {
    toast.error('添加子任务失败');
  } finally {
    savingSubtask.value = null;
  }
}

/**
 * 勾选 / 取消勾选子任务。
 *
 * @param parentId 父任务 id
 * @param subtask 子任务
 */
async function onToggleSubtask(parentId: string, subtask: Todo): Promise<void> {
  try {
    const warning = await store.toggleSubtask(parentId, subtask.id);
    if (warning) toast.warning(warning);
  } catch {
    toast.error('操作失败，请重试');
  }
}

/**
 * 删除子任务。
 *
 * 不做二次确认：子任务是轻量内容，而列表里每删一项都弹确认框
 * 会让清理变得很烦 —— 与「删除整篇笔记」那种不可逆操作不是一回事。
 *
 * @param parentId 父任务 id
 * @param subtask 子任务
 */
async function onRemoveSubtask(parentId: string, subtask: Todo): Promise<void> {
  try {
    await store.removeSubtask(parentId, subtask.id);
  } catch {
    toast.error('删除子任务失败');
  }
}

/* ==================== 交互 ==================== */

/**
 * 展开新建表单并聚焦到标题输入框。
 *
 * 用 `focus()` 而不是给输入框加 `autofocus` 属性：WbInput 的根节点是包裹 div，
 * 且没有透传 attrs，`autofocus` 会落在那层 div 上 —— 不报错，也不生效。
 * 所以 WbInput 提供了 focus() 方法，这里等渲染完成后再调用。
 */
async function startCreate(): Promise<void> {
  creating.value = true;
  draftTitle.value = '';
  draftPriority.value = 'mid';
  draftDueAt.value = null;

  await nextTick();
  createInputRef.value?.focus();
}

/** 提交新建 */
async function submitCreate(): Promise<void> {
  const title = draftTitle.value.trim();
  if (!title) {
    toast.warning('请先填写标题');
    return;
  }

  saving.value = true;
  try {
    await store.create({
      title,
      priority: draftPriority.value,
      dueAt: draftDueAt.value,
    });
    creating.value = false;
    toast.success('已添加');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '添加失败');
  } finally {
    saving.value = false;
  }
}

/**
 * 勾选 / 取消勾选。
 *
 * 未完成子任务的提醒由服务端给出 —— 判定口径只应有一处，
 * 前端自己数一遍迟早会和服务端不一致。
 *
 * @param todo 待办
 */
async function onToggle(todo: Todo): Promise<void> {
  try {
    const warning = await store.toggle(todo.id);
    if (warning) toast.warning(warning);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '更新失败');
  }
}

/**
 * 打开编辑弹窗。
 *
 * @param todo 待办
 */
function openEdit(todo: Todo): void {
  editing.value = todo;
  editTitle.value = todo.title;
  editPriority.value = todo.priority;
  editDueAt.value = todo.dueAt;
  // 复制一份：直接引用 todo.tagIds 会让弹窗里的改动立刻反映到列表行上，
  // 而取消编辑时又不会回滚
  editTagIds.value = [...todo.tagIds];
}

/** 保存编辑 */
async function submitEdit(): Promise<void> {
  const target = editing.value;
  if (!target) return;

  const title = editTitle.value.trim();
  if (!title) {
    toast.warning('标题不能为空');
    return;
  }

  saving.value = true;
  try {
    await store.update(target.id, {
      title,
      priority: editPriority.value,
      dueAt: editDueAt.value,
      tagIds: editTagIds.value,
      // 带版本号：若期间在别处改过，会得到明确的冲突提示而不是静默覆盖
      expectedUpdatedAt: target.updatedAt,
    });
    editing.value = null;
    toast.success('已保存');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '保存失败');
  } finally {
    saving.value = false;
  }
}

/**
 * 行操作分发。
 *
 * @param key 菜单项 key
 * @param todo 待办
 */
async function onRowAction(key: string, todo: Todo): Promise<void> {
  try {
    switch (key) {
      case 'done':
        await onToggle(todo);
        break;
      case 'reopen':
        await onToggle(todo);
        break;
      case 'doing':
        await store.update(todo.id, { status: 'doing' });
        break;
      case 'subtask':
        /*
         * 展开而不是直接弹输入框：子任务面板就在这一行下面，
         * 展开之后用户能看到已有的子任务 —— 那往往是他真正想看的。
         */
        if (store.expandedId !== todo.id) await store.toggleExpand(todo.id);
        break;
      case 'edit':
        openEdit(todo);
        break;
      case 'delete':
        await onDelete(todo);
        break;
      default:
        break;
    }
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '操作失败');
  }
}

/**
 * 删除（带确认）。
 *
 * @param todo 待办
 */
async function onDelete(todo: Todo): Promise<void> {
  const confirmed = await confirmDialog({
    title: '删除这条待办？',
    description: `「${todo.title}」将被删除，其子任务也会一并删除。`,
    confirmText: '删除',
    danger: true,
  });
  if (!confirmed) return;

  try {
    await store.remove(todo.id);
    toast.success('已删除');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '删除失败');
  }
}

/**
 * 点击标签云筛选。
 *
 * @param tagId 标签 id
 */
async function onTagClick(tagId: string): Promise<void> {
  await store.setTagFilter(tagId);
}
</script>

<template>
  <div class="todos">
    <!-- ==================== 页头 ==================== -->
    <header class="page-head">
      <div>
        <h1 class="page-title">待办事项</h1>
        <p class="page-sub">轻量任务管理 · 支持优先级、标签与截止提醒</p>
      </div>

      <div class="page-head__actions">
        <WbInput
          v-model="keywordInput"
          icon="search"
          size="sm"
          placeholder="搜索标题或描述"
          aria-label="搜索待办"
          clearable
          class="page-head__search"
        />
        <WbButton @click="startCreate">
          <template #icon><WbIcon name="plus" :size="15" /></template>
          新建待办
        </WbButton>
      </div>
    </header>

    <!-- ==================== 新建表单 ==================== -->
    <WbCard v-if="creating" class="create-card">
      <form class="create-form" @submit.prevent="submitCreate">
        <WbInput
          ref="createInputRef"
          v-model="draftTitle"
          placeholder="要做什么？例如：整理本周复盘"
          aria-label="待办标题"
        />

        <div class="create-form__row">
          <WbSegmented
            v-model="draftPriority"
            :options="PRIORITY_OPTIONS"
            size="sm"
            aria-label="优先级"
          />
          <WbDateInput v-model="draftDueAt" aria-label="截止日期" />
        </div>

        <div class="create-form__actions">
          <WbButton variant="ghost" size="sm" type="button" @click="creating = false">
            取消
          </WbButton>
          <WbButton size="sm" type="submit" :loading="saving">
            {{ saving ? '添加中…' : '添加' }}
          </WbButton>
        </div>
      </form>
    </WbCard>

    <!-- ==================== 主体 ==================== -->
    <div class="todos__grid">
      <section class="todos__main">
        <!-- 筛选胶囊 -->
        <div class="todos__filters">
          <WbPill v-model="filterValue" :options="store.filterOptions" aria-label="筛选待办" />

          <button
            v-if="store.hasActiveFilters"
            class="clear-filters"
            type="button"
            @click="store.clearFilters()"
          >
            清空筛选
          </button>
        </div>

        <!-- 加载中 -->
        <div v-if="store.loading && store.list.length === 0" class="task-list">
          <WbSkeleton v-for="index in 4" :key="index" variant="rect" width="100%" :height="72" />
        </div>

        <!-- 空态：区分「一条都没有」与「筛选后没有」，两者该给的建议完全不同 -->
        <template v-else-if="store.list.length === 0">
          <WbCard>
            <WbEmpty
              v-if="!hasAnyTodo"
              icon="todo"
              title="还没有任何待办"
              description="把今天要做的事情记下来，完成后勾掉它。"
            >
              <WbButton size="sm" @click="startCreate">
                <template #icon><WbIcon name="plus" :size="15" /></template>
                新建第一条待办
              </WbButton>
            </WbEmpty>
            <WbEmpty
              v-else
              icon="search"
              title="当前筛选下没有待办"
              description="换一个筛选条件，或清空筛选看看全部任务。"
            >
              <WbButton size="sm" variant="glass" @click="store.clearFilters()">清空筛选</WbButton>
            </WbEmpty>
          </WbCard>
        </template>

        <!-- 列表 -->
        <!--
              用**函数式 ref** 把容器交给组合式函数。
              字符串 `ref="容器名"` 由编译器在运行时按名字查找，类型检查看不到，
              于是那个 ref 会被判成「声明了没使用」；
              而 `:ref="容器ref"` 又会被当成一个值而不是 ref，同样通不过类型检查。
            -->
        <ul v-else :ref="setContainer" class="task-list">
          <!--
            用 <template v-for> 包住「任务行 + 子任务面板」两个 li：
            面板必须是**兄弟节点**而不是行内的子节点 —— 否则展开后
            行的中点会大幅下移，拖拽的落点计算跟着变得别扭。
            面板自身不带 data-sort-row，因此也不会成为拖拽目标。
          -->
          <template v-for="(todo, index) in store.list" :key="todo.id">
            <li
              class="task"
              :class="{
                'is-done': todo.status === 'done',
                'is-dragging': draggingId === todo.id,
                'is-drop-before': showIndicatorBefore(index),
              }"
              data-sort-row
              :data-sort-id="todo.id"
            >
              <!--
              拖拽手柄。
              绑在**手柄**而不是整行上：整行可拖的话，点复选框、
              点下拉菜单都会变成一次拖拽的开始。
              同时提供 Alt + 上/下 的键盘操作 —— 只能用鼠标拖的话，
              键盘与读屏用户完全无法重排列表。
            -->
              <button
                class="task__handle"
                type="button"
                :aria-label="`拖动排序：${todo.title}（也可按 Alt 加上下方向键）`"
                @pointerdown="startDrag($event, todo.id)"
                @keydown.alt.up.prevent="move(todo.id, -1)"
                @keydown.alt.down.prevent="move(todo.id, 1)"
              >
                <WbIcon name="grip" :size="14" />
              </button>

              <WbCheckbox
                :model-value="todo.status === 'done'"
                :aria-label="`标记「${todo.title}」为${todo.status === 'done' ? '未完成' : '已完成'}`"
                @update:model-value="onToggle(todo)"
              />

              <div class="task__body">
                <div class="task__head">
                  <div class="task__title">{{ todo.title }}</div>

                  <!--
                  展开入口只在**有子任务**（或已展开）时出现：
                  没有子任务的行多一个按钮只是噪音。
                  想给一条任务加第一个子任务，走行菜单的「添加子任务」。
                -->
                  <button
                    v-if="todo.subtaskTotal > 0 || store.expandedId === todo.id"
                    class="task__expand"
                    :class="{ 'is-open': store.expandedId === todo.id }"
                    type="button"
                    :aria-expanded="store.expandedId === todo.id"
                    :aria-label="`${store.expandedId === todo.id ? '收起' : '展开'}「${todo.title}」的 ${todo.subtaskTotal} 个子任务`"
                    @click="store.toggleExpand(todo.id)"
                  >
                    <span class="task__expand-count"
                      >{{ todo.subtaskDone }}/{{ todo.subtaskTotal }}</span
                    >
                    <WbIcon name="chevron-down" :size="13" />
                  </button>
                </div>
                <p v-if="todo.description" class="task__desc">{{ todo.description }}</p>

                <div class="task__foot">
                  <!-- 优先级用色点而不是文字：一屏之内扫视成本更低 -->
                  <span
                    class="task__dot"
                    :class="`task__dot--${todo.priority}`"
                    :title="`优先级：${todo.priority}`"
                  />

                  <WbTag
                    v-for="tagId in todo.tagIds"
                    :key="tagId"
                    size="sm"
                    :tone="(tagOf(tagId)?.color as Tone) ?? 'default'"
                  >
                    {{ tagOf(tagId)?.name ?? '已删除的标签' }}
                  </WbTag>

                  <WbTag v-if="dueLabel(todo)" size="sm" :tone="dueTone(dueOf(todo))">
                    {{ dueLabel(todo) }}
                  </WbTag>
                </div>
              </div>

              <WbBadge :tone="statusBadge(todo).tone" dot class="task__badge">
                {{ statusBadge(todo).label }}
              </WbBadge>

              <WbDropdown
                :items="rowMenu(todo)"
                :label="`「${todo.title}」的操作`"
                @select="(key) => onRowAction(key, todo)"
              />
            </li>

            <!-- 子任务面板 -->
            <li v-if="store.expandedId === todo.id" class="subtasks">
              <div v-if="store.loadingSubtasks === todo.id" class="subtasks__hint">加载中…</div>

              <ul v-else-if="(store.subtasks[todo.id] ?? []).length > 0" class="subtasks__list">
                <li v-for="sub in store.subtasks[todo.id] ?? []" :key="sub.id" class="subtask">
                  <WbCheckbox
                    :model-value="sub.status === 'done'"
                    :aria-label="`标记子任务「${sub.title}」为${sub.status === 'done' ? '未完成' : '已完成'}`"
                    @update:model-value="onToggleSubtask(todo.id, sub)"
                  />

                  <span class="subtask__title" :class="{ 'is-done': sub.status === 'done' }">
                    {{ sub.title }}
                  </span>

                  <button
                    class="subtask__remove"
                    type="button"
                    :aria-label="`删除子任务：${sub.title}`"
                    @click="onRemoveSubtask(todo.id, sub)"
                  >
                    <WbIcon name="close" :size="12" />
                  </button>
                </li>
              </ul>

              <p v-else class="subtasks__hint">还没有子任务</p>

              <div class="subtasks__add">
                <WbInput
                  v-model="subtaskDraft[todo.id]"
                  size="sm"
                  :placeholder="savingSubtask === todo.id ? '添加中…' : '添加子任务，回车确认'"
                  :aria-label="`给「${todo.title}」添加子任务`"
                  @keyup.enter="onAddSubtask(todo.id)"
                />
              </div>
            </li>
          </template>

          <!--
            末尾的落位指示线。
            没有它的话「拖到最后一个之后」没有任何视觉反馈 ——
            只能靠松手之后看结果，而那时候已经晚了。
          -->
          <li v-if="showIndicatorAtEnd" class="task-drop-end" aria-hidden="true" />
        </ul>
      </section>

      <!-- ==================== 侧栏 ==================== -->
      <aside class="todos__side">
        <WbCard>
          <template #header><div class="card-title">今日进度</div></template>

          <div class="progress">
            <WbRing
              :percent="progress.percent"
              :size="116"
              :center-label="`${progress.percent}%`"
              :center-sub-label="`${progress.done} / ${progress.total}`"
              :aria-label="`完成进度 ${progress.percent}%，共 ${progress.total} 项已完成 ${progress.done} 项`"
            />

            <div class="progress__rows">
              <div class="comp-row">
                <span>已完成</span><strong>{{ progress.done }}</strong>
              </div>
              <div class="comp-row">
                <span>进行中</span><strong>{{ store.stats?.counts.doing ?? 0 }}</strong>
              </div>
              <div class="comp-row">
                <span>已逾期</span>
                <strong :class="{ 'is-danger': (store.stats?.counts.overdue ?? 0) > 0 }">
                  {{ store.stats?.counts.overdue ?? 0 }}
                </strong>
              </div>
              <div class="comp-row">
                <span>今日到期</span><strong>{{ store.stats?.counts.today ?? 0 }}</strong>
              </div>
            </div>
          </div>
        </WbCard>

        <WbCard>
          <template #header><div class="card-title">标签云</div></template>

          <div v-if="(store.stats?.tagCloud.length ?? 0) > 0" class="tag-cloud">
            <button
              v-for="tag in store.stats?.tagCloud"
              :key="tag.id"
              class="tag-cloud__item"
              :class="{ 'is-active': store.activeTagId === tag.id }"
              type="button"
              :aria-pressed="store.activeTagId === tag.id"
              @click="onTagClick(tag.id)"
            >
              <WbTag size="sm" :tone="(tag.color as Tone) ?? 'default'">
                {{ tag.name }} ×{{ tag.usageCount }}
              </WbTag>
            </button>
          </div>
          <p v-else class="hint">
            还没有标签。创建待办时可以给它打上标签，之后就能在这里按标签筛选。
          </p>
        </WbCard>
      </aside>
    </div>

    <!-- ==================== 编辑弹窗 ==================== -->
    <WbModal
      :model-value="editing !== null"
      title="编辑待办"
      size="md"
      @update:model-value="(visible: boolean) => !visible && (editing = null)"
    >
      <div class="edit-form">
        <WbInput v-model="editTitle" aria-label="待办标题" placeholder="标题" />
        <div class="edit-form__row">
          <span class="edit-form__label">优先级</span>
          <WbSegmented
            v-model="editPriority"
            :options="PRIORITY_OPTIONS"
            size="sm"
            aria-label="优先级"
          />
        </div>
        <div class="edit-form__row">
          <span class="edit-form__label">截止日期</span>
          <WbDateInput v-model="editDueAt" aria-label="截止日期" />
        </div>
        <div class="edit-form__row">
          <span class="edit-form__label">标签</span>
          <!-- 这里只改草稿，提交由「保存」统一完成（与标题/优先级一致） -->
          <TagPicker v-model:tag-ids="editTagIds" />
        </div>
        <WbDivider spacing="sm" />
        <p class="hint">带版本号提交：若这条待办在此期间被别处修改过，会提示冲突而不是静默覆盖。</p>
      </div>

      <template #footer="{ close }">
        <WbButton variant="ghost" size="sm" @click="close">取消</WbButton>
        <WbButton size="sm" :loading="saving" @click="submitEdit">保存</WbButton>
      </template>
    </WbModal>
  </div>
</template>

<style scoped lang="less">
.todos {
  display: flex;
  flex-direction: column;
  gap: @space-4;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: @space-4;
  flex-wrap: wrap;
}

.page-title {
  font-size: @font-h1;
  font-weight: 700;
}

.page-sub {
  margin-top: 3px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.page-head__actions {
  display: flex;
  align-items: center;
  gap: @space-2;
}

.page-head__search {
  width: 224px;
}

/* ---- 新建 ---- */
.create-card {
  padding: @space-4;
}

.create-form {
  display: flex;
  flex-direction: column;
  gap: @space-3;
}

.create-form__row {
  display: flex;
  align-items: center;
  gap: @space-2;
  flex-wrap: wrap;
}

.create-form__actions {
  display: flex;
  justify-content: flex-end;
  gap: @space-2;
}

/* ---- 布局 ---- */
.todos__grid {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
  gap: @space-4;
  align-items: start;
}

.todos__main {
  display: flex;
  flex-direction: column;
  gap: @space-3;
  min-width: 0;
}

.todos__side {
  display: flex;
  flex-direction: column;
  gap: @space-3;
  min-width: 0;
}

.todos__filters {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-3;
  flex-wrap: wrap;
}

.clear-filters {
  font-size: 12px;
  color: var(--wb-color-text-3);

  .focus-ring();

  &:hover {
    color: var(--wb-color-primary);
  }
}

/* ---- 任务列表 ----
   刻意**不用玻璃**：滚动容器里几十个元素各带一次 backdrop-filter
   会明显掉帧（见 docs/设计系统与组件库.md §5.4）。
   这里用半透明底色 + 描边达到同样的层次感，代价低得多。 */
/* ==================== 拖拽排序 ==================== */

.task {
  /* 落位指示线是绝对定位的伪元素，父级需要有定位上下文 */
  position: relative;
}

.task__handle {
  display: flex;
  align-items: center;
  justify-content: center;

  flex: none;
  width: 18px;
  /* 与复选框顶端对齐：手柄比正文矮，用上外边距对齐第一行文字 */
  margin-top: 2px;

  color: var(--wb-color-text-3);
  cursor: grab;

  /*
   * 触屏必须显式关掉滚动接管，否则「按住往下拖」会被浏览器
   * 当成滚动手势，拖拽完全不会开始 —— 而桌面端看不出任何问题。
   */
  touch-action: none;

  /* 默认半透明，悬停/聚焦时才明显：手柄常驻会与内容抢注意力 */
  opacity: 0.45;
  transition: opacity 0.15s ease;

  .focus-ring();

  &:hover,
  &:focus-visible {
    opacity: 1;
    color: var(--wb-color-text-1);
  }

  &:active {
    cursor: grabbing;
  }
}

.task:hover .task__handle {
  opacity: 0.85;
}

/* 被拖起来的那一行：变淡并浮起来，表示「它正在跟着指针走」 */
.task.is-dragging {
  opacity: 0.55;
  /* 用项目里现有的最大一档阴影。审计脚本会挡住「写了一个不存在的变量」——
     我第一版写的是 `--wb-shadow-lg`（没有这个变量），
     而浏览器对未定义的变量是**静默丢弃**，界面上完全看不出问题。 */
  box-shadow: var(--wb-shadow-panel);
  /* 拖拽期间不要有过渡，否则会追着指针爬 */
  transition: none;
}

/*
 * 落位指示线。
 *
 * 画在行的**上边缘**：它表示「松手后会插到这里」。
 * 用主色的实线而不是虚线 —— 虚线在玻璃背景上很容易看不清。
 */
.task.is-drop-before::before {
  content: '';
  position: absolute;
  left: 8px;
  right: 8px;
  top: -5px;

  height: 2px;
  border-radius: 2px;
  background: var(--wb-color-primary);
}

/* 列表末尾的落位指示线（拖到最下方时） */
.task-drop-end {
  position: relative;
  height: 2px;
  border-radius: 2px;
  background: var(--wb-color-primary);
}

/* ==================== 子任务 ==================== */

/* 标题与展开按钮同一行：展开入口贴近它所展开的内容 */
.task__head {
  display: flex;
  align-items: flex-start;
  gap: @space-2;
}

.task__head .task__title {
  flex: 1;
  min-width: 0;
}

.task__expand {
  display: inline-flex;
  align-items: center;
  gap: 4px;

  flex: none;
  padding: 2px 8px;
  border-radius: @radius-pill;

  font-size: 11px;
  color: var(--wb-color-text-2);
  font-variant-numeric: tabular-nums;
  cursor: pointer;

  background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
    background: color-mix(in srgb, var(--wb-color-text-3) 20%, transparent);
  }

  /* 展开时箭头翻转，明确「再点一下会收起」 */
  .wb-icon {
    transition: transform 0.18s ease;
  }

  &.is-open .wb-icon {
    transform: rotate(180deg);
  }
}

.task__expand-count {
  color: inherit;
}

/* 子任务面板：整块缩进，视觉上从属于上面那一行 */
.subtasks {
  display: flex;
  flex-direction: column;
  gap: 6px;

  margin-top: -2px;
  padding: 10px 14px 12px 42px;
  border-radius: var(--wb-radius-lg);

  /* 比任务行更淡：它是附属内容，不该与任务行争视觉重量 */
  background: color-mix(in srgb, var(--wb-color-surface-solid) 26%, transparent);
  border: 1px solid var(--wb-glass-border-soft);
}

.subtasks__list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  list-style: none;
}

.subtask {
  display: flex;
  align-items: center;
  gap: @space-2;

  padding: 4px 0;

  &:hover .subtask__remove {
    opacity: 1;
  }
}

.subtask__title {
  flex: 1;
  min-width: 0;

  font-size: 12.5px;
  color: var(--wb-color-text-2);
  line-height: 1.5;

  .truncate();

  &.is-done {
    color: var(--wb-color-text-3);
    text-decoration: line-through;
  }
}

.subtask__remove {
  display: flex;
  align-items: center;
  justify-content: center;

  flex: none;
  width: 22px;
  height: 22px;
  border-radius: @radius-sm;

  color: var(--wb-color-text-3);
  cursor: pointer;

  /* 默认隐藏、悬停才出现：一列叉号会让面板看起来很吵 */
  opacity: 0;
  transition: opacity 0.15s ease;

  .focus-ring();

  &:hover {
    color: var(--wb-color-warning);
    background: color-mix(in srgb, var(--wb-color-warning) 12%, transparent);
  }

  /* 键盘走到它时必须可见，否则焦点落在了一个看不见的按钮上 */
  &:focus-visible {
    opacity: 1;
  }
}

.subtasks__hint {
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.subtasks__add {
  margin-top: 2px;
}

.task-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  list-style: none;
}

.task {
  display: flex;
  align-items: flex-start;
  gap: @space-3;

  padding: 12px 14px;
  border-radius: var(--wb-radius-lg);

  background: color-mix(in srgb, var(--wb-color-surface-solid) 46%, transparent);
  border: 1px solid var(--wb-glass-border-soft);

  transition:
    background @dur-base @ease-out,
    border-color @dur-base @ease-out;

  &:hover {
    background: color-mix(in srgb, var(--wb-color-surface-solid) 62%, transparent);
    border-color: var(--wb-glass-border);
  }
}

.task.is-done .task__title {
  color: var(--wb-color-text-3);
  text-decoration: line-through;
}

.task.is-done {
  opacity: 0.72;
}

.task__body {
  flex: 1;
  min-width: 0;
}

.task__title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--wb-color-text-1);
  line-height: 1.5;
  word-break: break-word;
}

.task__desc {
  margin-top: 2px;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--wb-color-text-3);
  word-break: break-word;
}

.task__foot {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-top: 7px;
}

.task__dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: none;
}

.task__dot--high {
  background: var(--wb-color-danger);
}
.task__dot--mid {
  background: var(--wb-color-warning);
}
.task__dot--low {
  background: var(--wb-color-text-3);
}

.task__badge {
  flex: none;
  margin-top: 2px;
}

/* ---- 侧栏卡片 ---- */
.card-title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.progress {
  display: flex;
  align-items: center;
  gap: @space-4;
  flex-wrap: wrap;
}

.progress__rows {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1;
  min-width: 120px;
}

.comp-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-2;

  font-size: 12.5px;
  color: var(--wb-color-text-2);

  strong {
    color: var(--wb-color-text-1);
  }

  strong.is-danger {
    color: var(--wb-color-danger);
  }
}

.tag-cloud {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.tag-cloud__item {
  border-radius: @radius-pill;

  .focus-ring();

  &.is-active {
    box-shadow: 0 0 0 2px var(--wb-color-primary);
  }
}

.hint {
  font-size: 12px;
  line-height: 1.7;
  color: var(--wb-color-text-3);
}

/* ---- 编辑表单 ---- */
.edit-form {
  display: flex;
  flex-direction: column;
  gap: @space-3;
}

.edit-form__row {
  display: flex;
  align-items: center;
  gap: @space-3;
  flex-wrap: wrap;
}

.edit-form__label {
  width: 60px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

/* ---- 响应式：窄屏时侧栏收到列表下方 ---- */
@media (max-width: 1023px) {
  .todos__grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

.only-bp(xs, {
  .page-head__search {
    width: 100%;
  }

  .page-head__actions {
    width: 100%;
  }

  .progress {
    justify-content: center;
  }
});
</style>
