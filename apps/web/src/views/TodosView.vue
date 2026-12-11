<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { resolveDueState, resolveTagColor, type DueState } from '@workbench/core';
import {
  WbBadge,
  WbButton,
  WbCard,
  WbCheckbox,
  WbContextMenu,
  WbDatePicker,
  WbDivider,
  WbEmpty,
  WbIcon,
  WbInput,
  WbModal,
  WbPill,
  WbRing,
  WbSegmented,
  WbSkeleton,
  WbTag,
  WbTextarea,
  WbTooltip,
  confirmDialog,
  toast,
  type MenuItem,
  type Option,
  type Tone,
} from '@workbench/ui';
import type { Todo, TodoPriority } from '@workbench/shared';
import { useTodosStore, type TagCloudItem, type TodoFilter } from '../stores/todos';
import { useDragSort } from '../composables/useDragSort';
import TagPicker from '../components/TagPicker.vue';

const store = useTodosStore();
const route = useRoute();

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
/** 详情（设计稿的标题 + 详情两行结构，列表行会渲染在标题下方） */
const draftDescription = ref('');
const draftPriority = ref<TodoPriority>('mid');
const draftDueAt = ref<number | null>(null);
/** 新建表单里的标签（与编辑弹窗一致，先落草稿、提交时一起写） */
const draftTagIds = ref<string[]>([]);
const saving = ref(false);

/** 新建表单里标题输入框的引用（用于展开后自动聚焦） */
const createInputRef = ref<InstanceType<typeof WbInput> | null>(null);

/** 是否正在编辑（编辑用弹窗，避免行内表单把列表挤变形） */
const editing = ref<Todo | null>(null);
const editTitle = ref('');
const editDescription = ref('');
const editPriority = ref<TodoPriority>('mid');
const editDueAt = ref<number | null>(null);
/** 编辑弹窗里的标签（保存时随其它字段一起提交） */
const editTagIds = ref<string[]>([]);

/**
 * 优先级选项。
 *
 * 用 `satisfies` 而不是类型注解：既让 `value` 保持字面量类型（提交时无需断言），
 * 又校验值域与共享契约的 `TodoPriority` 一致（后端加档位时这里会报错）。
 */
const PRIORITY_OPTIONS = [
  { value: 'high', label: '高' },
  { value: 'mid', label: '中' },
  { value: 'low', label: '低' },
] as const satisfies readonly Option<TodoPriority>[];

/** 优先级菜单项的 key 前缀（行菜单靠它把这三项路由到保存逻辑） */
const PRIORITY_KEY_PREFIX = 'priority:';

/**
 * 构造优先级菜单项。
 *
 * 色点菜单（onPriorityMenu）与行右键菜单**共用同一份** ——
 * 「三项平铺、当前档打勾」的规则只有一处，不会两处漂移。
 *
 * @param current 当前档位，用于打勾
 * @param dividerBefore 是否在第一项之前插分隔线（行菜单里用来与上方动作分组）
 * @returns 高 / 中 / 低三项
 */
function buildPriorityItems(current: TodoPriority, dividerBefore = false): MenuItem[] {
  return PRIORITY_OPTIONS.map((option, index): MenuItem => ({
    key: `${PRIORITY_KEY_PREFIX}${option.value}`,
    label: `${option.label}优先级`,
    ...(option.value === current ? { icon: 'check' } : {}),
    ...(dividerBefore && index === 0 ? { dividerBefore: true } : {}),
  }));
}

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
  // 命令面板点开待办结果时会带 ?q=，这里接住它做真实预筛
  const q = typeof route.query.q === 'string' ? route.query.q.trim() : '';
  if (q) keywordInput.value = q;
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

// 从命令面板再次点进另一条结果时，同步新的预筛词
watch(
  () => route.query.q,
  (value) => {
    keywordInput.value = typeof value === 'string' ? value.trim() : '';
  },
);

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
 * 到期文案；无截止时间（或已完成）时返回 null。
 *
 * 模板里 kind（选图标与配色）与 label（文案）各自调用一次 `dueOf` ——
 * resolveDueState 是纯函数，同一渲染帧内输入相同、结果必然一致，
 * 不存在「红字配错图标」的撕裂窗口。
 *
 * @param todo 待办
 * @returns 可直接渲染的文案，或 null
 */
function dueLabel(todo: Todo): string | null {
  const state = dueOf(todo);
  return state.kind === 'none' ? null : state.label;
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
function tagOf(id: string): TagCloudItem | null {
  return store.tagMap.get(id) ?? null;
}

/**
 * 标签的展示色。
 *
 * 显式色优先；无色（本功能上线前创建的存量标签）按名称哈希兜底 ——
 * 同名永远同色，列表、标签云、选择器三处走同一个规则（core/tag/color），
 * 不会出现「同一个标签在不同界面颜色不一样」。
 *
 * @param tag 标签对象；null（查不到）时回中性色
 * @returns 语义色
 */
function tagToneOf(tag: { name: string; color: string | null } | null): Tone {
  return tag ? resolveTagColor(tag) : 'default';
}

/**
 * 优先级的中文文案（列表行色点旁的标注，与设计稿一致）。
 *
 * @param priority 优先级
 * @returns 「高 / 中 / 低」
 */
function priorityLabel(priority: TodoPriority): string {
  return PRIORITY_OPTIONS.find((option) => option.value === priority)?.label ?? priority;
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
    /*
      优先级收进子菜单（hover 在右侧展开）：三项平铺会把右键菜单拖得很长，
      而「改优先级」只是偶尔为之的操作。
      档位的定义与勾选规则与色点菜单同源（见 buildPriorityItems）。
    */
    {
      key: 'priority',
      label: '优先级',
      icon: 'star',
      dividerBefore: true,
      children: buildPriorityItems(todo.priority),
    },
    { key: 'edit', label: '编辑', icon: 'edit', dividerBefore: true },
    { key: 'delete', label: '删除', icon: 'trash', danger: true, dividerBefore: true },
  ];
}

/* ==================== 行右键菜单 ==================== */

/** 右键菜单实例（整个列表共用一个，打开时按行给 items） */
const rowMenuRef = ref<InstanceType<typeof WbContextMenu> | null>(null);

/** 最后一次打开菜单时针对的待办（菜单关闭后保留，不清空） */
const rowMenuTarget = ref<Todo | null>(null);

/** 菜单项随目标行动态变化 */
const rowMenuItems = computed(() => (rowMenuTarget.value ? rowMenu(rowMenuTarget.value) : []));

/**
 * 列表上的右键：事件委托到行（data-sort-id），在鼠标位置打开菜单。
 *
 * 用委托而不是每行包一层组件：列表是 ul > li，包一层会破坏合法结构；
 * 一个实例也省掉几十个 Teleport。
 *
 * @param event 右键事件
 */
function onListContextmenu(event: MouseEvent): void {
  const row = (event.target as HTMLElement | null)?.closest('[data-sort-id]');
  if (!row) return;

  const todo = store.list.find((item) => item.id === row.getAttribute('data-sort-id'));
  if (!todo) return;

  // 拦掉浏览器原生菜单 —— 否则它会和我们的菜单同时弹出来叠在一起。
  // 空白处右键不拦（那里我们不弹菜单，留着原生菜单更有用）
  event.preventDefault();

  // 先定目标再打开：items 按目标行计算，必须在菜单渲染前就位
  rowMenuTarget.value = todo;
  void rowMenuRef.value?.open(event.clientX, event.clientY);
}

/**
 * 菜单选中分发。
 *
 * @param key 菜单项 key
 */
function onRowMenuSelect(key: string): void {
  const todo = rowMenuTarget.value;
  if (todo) void onRowAction(key, todo);
}

/* ==================== 优先级就地设置 ==================== */

/**
 * 优先级菜单实例。
 *
 * 与行菜单**分成两个实例**：两者条目结构不同（行菜单随状态变，
 * 优先级菜单随当前档位打勾），共用一个实例会让 target 状态互相打架。
 */
const priorityMenuRef = ref<InstanceType<typeof WbContextMenu> | null>(null);

/** 最后一次打开优先级菜单时针对的待办 */
const priorityMenuTarget = ref<Todo | null>(null);

/**
 * 色点菜单的菜单项（与行右键菜单同源，见 buildPriorityItems）。
 *
 * 当前档位打勾而**不禁用**：禁用会把它变灰，而用户恰恰需要看清「现在在哪一档」。
 */
const priorityMenuItems = computed<MenuItem[]>(() =>
  priorityMenuTarget.value ? buildPriorityItems(priorityMenuTarget.value.priority) : [],
);

/**
 * 点行上的优先级色点：在它下方弹出档位菜单。
 *
 * 色点本身就是优先级的可视化，「点它改它」是最短的设置路径 ——
 * 否则要「右键 → 编辑 → 弹窗里改」三步，而单改一个档位不值当开弹窗。
 *
 * @param event 点击事件
 * @param todo 待办
 */
function onPriorityMenu(event: MouseEvent, todo: Todo): void {
  priorityMenuTarget.value = todo;
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  void priorityMenuRef.value?.open(rect.left, rect.bottom + 6);
}

/**
 * 保存优先级。
 *
 * 色点菜单与行右键菜单**共用这一条路径** —— 两个入口改同一件事，
 * 分成两份实现迟早会漂移。
 *
 * @param todo 待办
 * @param key 菜单项 key（形如 `priority:high`）
 */
async function savePriority(todo: Todo, key: string): Promise<void> {
  const option = PRIORITY_OPTIONS.find((item) => `${PRIORITY_KEY_PREFIX}${item.value}` === key);
  if (!option || todo.priority === option.value) return;

  try {
    // 不带 expectedUpdatedAt：只改一个枚举值，没有覆盖别处改动的风险
    await store.update(todo.id, { priority: option.value });
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '优先级保存失败');
  }
}

/**
 * 色点菜单选中。
 *
 * @param key 菜单项 key
 */
function onPriorityMenuSelect(key: string): void {
  const todo = priorityMenuTarget.value;
  if (todo) void savePriority(todo, key);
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
  draftDescription.value = '';
  draftPriority.value = 'mid';
  draftDueAt.value = null;
  // 每次展开都是空表单：残留上一次的标签会让人误以为已经选好了
  draftTagIds.value = [];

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
      // 清空后提交 null 而不是空串：契约里 null 才是「没有详情」，
      // 空串会让列表的 `v-if="todo.description"` 虽为假、但数据里留个 '' 语义不清
      description: draftDescription.value.trim() || null,
      priority: draftPriority.value,
      dueAt: draftDueAt.value,
      // 服务端会忽略已被删除的 id（见 CreateTodoInput 契约），
      // 因此这里不必先校验一遍标签是否还存在
      tagIds: draftTagIds.value,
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
  // null 表示没有详情，输入框里要用空串（`v-model` 收 null 会渲染成字面量）
  editDescription.value = todo.description ?? '';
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
      // 清空即删除详情：提交 null 让服务端把列置空
      description: editDescription.value.trim() || null,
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
    // 优先级三项共用一条保存路径（key 形如 `priority:high`）
    if (key.startsWith(PRIORITY_KEY_PREFIX)) {
      await savePriority(todo, key);
      return;
    }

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

    <!-- ==================== 新建弹窗 ==================== -->
    <WbModal
      :model-value="creating"
      title="新建待办"
      size="md"
      @update:model-value="(visible: boolean) => !visible && (creating = false)"
    >
      <form class="create-form" @submit.prevent="submitCreate">
        <WbInput
          ref="createInputRef"
          v-model="draftTitle"
          placeholder="要做什么？例如：整理本周复盘"
          aria-label="待办标题"
        />

        <!-- 标题 + 详情两行，与设计稿的行结构一致（列表行会把详情渲染在标题下方） -->
        <WbTextarea
          v-model="draftDescription"
          :rows="2"
          :maxlength="5000"
          placeholder="补充详情（可选）"
          aria-label="待办详情"
        />

        <div class="create-form__row">
          <WbSegmented
            v-model="draftPriority"
            :options="PRIORITY_OPTIONS"
            size="sm"
            aria-label="优先级"
          />
          <WbDatePicker v-model="draftDueAt" include-time aria-label="截止时间" />
        </div>

        <!-- 标签与编辑弹窗里的是同一个选择器（含「输入新名字直接新建」） -->
        <div class="create-form__row">
          <TagPicker v-model:tag-ids="draftTagIds" scope="todo" />
        </div>
      </form>

      <template #footer="{ close }">
        <WbButton variant="ghost" size="sm" @click="close">取消</WbButton>
        <WbButton size="sm" :loading="saving" @click="submitCreate">
          {{ saving ? '添加中…' : '添加' }}
        </WbButton>
      </template>
    </WbModal>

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
        <ul v-else :ref="setContainer" class="task-list" @contextmenu="onListContextmenu">
          <!--
            用 <template v-for> 包住「任务行 + 子任务面板」两个 li：
            面板必须是**兄弟节点**而不是行内的子节点 —— 否则展开后
            行的中点会大幅下移，拖拽的落点计算跟着变得别扭。
            面板自身不带 data-sort-row，因此也不会成为拖拽目标。
          -->
          <template v-for="(todo, index) in store.list" :key="todo.id">
            <!--
              整行都是拖拽起点（不再有独立的把手按钮）。
              行内的复选框、色点、链接由 useDragSort 的 ignoreSelector 豁免，
              按下它们不会变成拖拽；触屏上长按才确认拖拽，避免与滚动抢手势。
              键盘重排（Alt + 上/下）绑在行上：焦点在行内任何元素上时都可用 ——
              只能用鼠标拖的话，键盘与读屏用户完全无法重排列表。
            -->
            <li
              class="task"
              :class="{
                'is-done': todo.status === 'done',
                'is-dragging': draggingId === todo.id,
                'is-drop-before': showIndicatorBefore(index),
              }"
              data-sort-row
              :data-sort-id="todo.id"
              @pointerdown="startDrag($event, todo.id)"
              @keydown.alt.up.prevent="move(todo.id, -1)"
              @keydown.alt.down.prevent="move(todo.id, 1)"
            >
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
                  <!--
                    优先级：色点负责扫视，文字负责无歧义（设计稿两者都有）。
                    色点**兼作设置入口** —— 点它弹出档位菜单（见 onPriorityMenu），
                    就地改优先级，不用开编辑弹窗。
                    已完成的行不显示 —— 设计稿的完成态 foot 只剩标签与完成时间，
                    优先级对一条已经做完的任务没有行动价值。
                  -->
                  <template v-if="todo.status !== 'done'">
                    <WbTooltip content="设置优先级">
                      <button
                        type="button"
                        class="task__dot"
                        :class="`task__dot--${todo.priority}`"
                        :aria-label="`设置优先级，当前：${priorityLabel(todo.priority)}`"
                        aria-haspopup="menu"
                        @click.stop="onPriorityMenu($event, todo)"
                      />
                    </WbTooltip>
                    <span class="task__priority">{{ priorityLabel(todo.priority) }}</span>
                  </template>

                  <!--
                    字典（stats.tagCloud）到位前不渲染标签：那时 tagOf 一律
                    返回 null，于是每个 chip 都会先闪一下「已删除的标签」——
                    用户会以为标签丢了。TagPicker 里有一模一样的防护。
                    tagCloud 是全量标签（repo 用子查询算用量，不是 INNER JOIN），
                    因此「查不到」在它到位之后才等于真的已删除。
                  -->
                  <template v-if="store.stats">
                    <WbTag
                      v-for="tagId in todo.tagIds"
                      :key="tagId"
                      size="sm"
                      :tone="tagToneOf(tagOf(tagId))"
                    >
                      {{ tagOf(tagId)?.name ?? '已删除的标签' }}
                    </WbTag>
                  </template>

                  <!--
                    截止时间：设计稿是**纯文字**而不是胶囊（today 橙色加粗 /
                    overdue 红色加粗 / 其余灰）—— 胶囊会让它和用户标签抢视觉权重。
                    图标对应设计稿的 ⏰ / ⚠：逾期用警示图标，其余用时钟。
                  -->
                  <span
                    v-if="dueLabel(todo)"
                    class="task__due"
                    :class="`task__due--${dueOf(todo).kind}`"
                  >
                    <WbIcon :name="dueOf(todo).kind === 'overdue' ? 'alert' : 'clock'" :size="12" />
                    {{ dueLabel(todo) }}
                  </span>
                </div>
              </div>

              <WbBadge :tone="statusBadge(todo).tone" dot class="task__badge">
                {{ statusBadge(todo).label }}
              </WbBadge>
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

        <!-- 行右键菜单：整个列表共用一个实例（见 onListContextmenu） -->
        <WbContextMenu ref="rowMenuRef" :items="rowMenuItems" @select="onRowMenuSelect" />

        <!-- 优先级菜单：点行上的色点弹出（见 onPriorityMenu） -->
        <WbContextMenu
          ref="priorityMenuRef"
          :items="priorityMenuItems"
          @select="onPriorityMenuSelect"
        />
      </section>

      <!-- ==================== 侧栏 ==================== -->
      <aside class="todos__side">
        <WbCard>
          <template #header><div class="card-title">今日进度</div></template>

          <!--
            对齐设计稿的纵向结构：圆环居中在上（.ring-wrap），
            分隔线（hr.divider）之下是全宽统计行（.comp-row）。
          -->
          <div class="progress">
            <WbRing
              :percent="progress.percent"
              :size="120"
              :center-label="`${progress.percent}%`"
              :center-sub-label="`${progress.done} / ${progress.total}`"
              :aria-label="`完成进度 ${progress.percent}%，共 ${progress.total} 项已完成 ${progress.done} 项`"
            />

            <WbDivider />

            <div class="progress__rows">
              <div class="comp-row">
                <span>已完成</span><strong>{{ progress.done }}</strong>
              </div>
              <div class="comp-row">
                <span>进行中</span>
                <!-- 设计稿给「进行中」的数字用强调色，与「已完成」的中性色区分开 -->
                <strong class="is-accent">{{ store.stats?.counts.doing ?? 0 }}</strong>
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
              <WbTag size="sm" :tone="tagToneOf(tag)"> {{ tag.name }} ×{{ tag.usageCount }} </WbTag>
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
        <WbTextarea
          v-model="editDescription"
          :rows="3"
          :maxlength="5000"
          placeholder="详情（可选）"
          aria-label="待办详情"
        />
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
          <span class="edit-form__label">截止时间</span>
          <WbDatePicker v-model="editDueAt" include-time aria-label="截止时间" />
        </div>
        <div class="edit-form__row">
          <span class="edit-form__label">标签</span>
          <!-- 这里只改草稿，提交由「保存」统一完成（与标题/优先级一致） -->
          <TagPicker v-model:tag-ids="editTagIds" scope="todo" />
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

  /*
   * 侧栏卡与任务行并排，两者的底色渐变已是同一组令牌，
   * 但卡片自带 backdrop-filter 的 saturate(170%)：它会把透进来的
   * 光斑颜色加饱和七成，而任务行没有 backdrop-filter（性能取舍），
   * 光斑原样透过 —— 于是「今日进度」卡正压在最浓的紫光斑上时，
   * 紫得明显比行艳一截，看起来两张面板像贴上去的。
   * 这里去掉 saturate 只留 blur：卡片透出的光斑浓度与行一致。
   * （阴影不是割裂主因 —— 设计稿的卡片同样带 panel 阴影，保留。）
   */
  :deep(.wb-card) {
    -webkit-backdrop-filter: blur(var(--wb-mat-blur-standard));
    backdrop-filter: blur(var(--wb-mat-blur-standard));
  }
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
   刻意**不用玻璃的 backdrop-filter**：滚动容器里几十个元素各带一次
   backdrop-filter 会明显掉帧（见 docs/设计系统与组件库.md §5.4）。
   但底色必须与 .glass 同款渐变（同一组令牌）：设计稿里任务行
   （.glass.task-item）与侧栏卡片是同一种材质，观感一致；
   之前用 46% 均匀实白，行显得死白而侧栏卡透出页面渐变，
   两边颜色差得多。只用它的 background、不加 blur，性能取舍不变。 */
/* ==================== 拖拽排序 ==================== */

.task {
  /* 落位指示线是绝对定位的伪元素，父级需要有定位上下文 */
  position: relative;

  /* 整行是拖拽起点：grab 光标是最直白的「这里能拖」暗示 */
  cursor: grab;

  /*
   * 拖拽时不能选中文字（否则整行变蓝），触屏长按也不能弹出系统选择菜单。
   * 代价是标题不能划选复制 —— 拖拽排序列表的常见取舍。
   * 注意**不能**顺手写 touch-action: none：那会让整行无法滚动列表，
   * 触屏的滚动/拖拽分流由 useDragSort 的长按逻辑处理。
   */
  user-select: none;
  -webkit-touch-callout: none;

  /* 行内的交互元素恢复各自的指针语义，别跟着整行变 grab */
  :is(button, a, input, label) {
    cursor: pointer;
  }
}

/* 被拖起来的那一行：变淡并浮起来，表示「它正在跟着指针走」 */
.task.is-dragging {
  opacity: 0.55;
  /* 常态已是 panel 阴影，拖拽时再叠一层光晕投影拉开层次
     （与 WbCard hoverable 的叠加方式一致）；
     并抵消 hover 的上浮，拖拽行的位移只由拖拽逻辑驱动 */
  box-shadow:
    var(--wb-shadow-panel),
    0 6px 20px var(--wb-glow-soft);
  transform: none;
  /* 拖拽期间不要有过渡，否则会追着指针爬 */
  transition: none;
  cursor: grabbing;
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
  gap: 12px;
  list-style: none;
}

.task {
  display: flex;
  align-items: flex-start;
  gap: 13px;

  padding: 15px 17px;
  border-radius: var(--wb-radius-lg);

  /* 与 .glass(standard) 的 background 同一表达式：亮暗主题、accent 覆盖
     （如 indigo 把 --wb-glass-lo 提到 .52）都自动跟随 */
  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  /* 边框与阴影对齐 .glass 实档（设计稿的 .task-item 就是 .glass）：
     之前 soft 边框 + 无阴影，行「融」在背景里，和右侧卡片一对比像两个世界。
     阴影/边框是纯绘制属性，不进滚动性能账 —— 账上只有 backdrop-filter */
  border: 1px solid var(--wb-glass-border);
  box-shadow: var(--wb-shadow-panel);

  /* hover 动画照抄设计稿 .task-item：上浮 2px + 阴影收紧成 sm 档。
     底色不再随 hover 切换 —— 设计稿没这么做，且渐变之间无法过渡只会瞬跳 */
  transition:
    transform @dur-base @ease-out,
    box-shadow @dur-base @ease-out,
    border-color @dur-base @ease-out;

  &:hover {
    transform: translateY(-2px);
    box-shadow: var(--wb-shadow-sm);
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
  font-size: 14.5px;
  font-weight: 600;
  color: var(--wb-color-text-1);
  line-height: 1.45;
  word-break: break-word;
}

.task__desc {
  margin-top: 3px;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--wb-color-text-3);
  word-break: break-word;
}

.task__foot {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 9px;
}

.task__dot {
  /* 从「展示用的圆点」升级为控件：重置 button 的默认边框 / 底色 / 内边距 */
  position: relative;
  flex: none;
  width: 8px;
  height: 8px;
  padding: 0;
  border: none;
  border-radius: 50%;
  cursor: pointer;
  transition: transform @dur-fast @ease-out;

  .focus-ring();

  /*
    色点视觉只有 8px，直接当点击目标太小（手指点不准）。
    伪元素把热区扩到约 24px，视觉尺寸保持不变。
  */
  &::after {
    content: '';
    position: absolute;
    inset: -8px;
    border-radius: 50%;
  }

  &:hover {
    transform: scale(1.5);
  }
}

/*
  档位色：对齐设计稿的 .dot.high/mid/low —— 渐变 + 同色辉光。
  主端走全局功能色 token（与徽章 / toast 同源），亮端是设计稿指定的渐变色；
  辉光让色点在玻璃底上「浮」起来，也顺带提高小尺寸下的可见度。
*/
.task__dot--high {
  background: linear-gradient(135deg, var(--wb-color-danger), #ec4899);
  box-shadow: 0 0 8px rgba(244, 86, 122, 0.6);
}
.task__dot--mid {
  background: linear-gradient(135deg, var(--wb-color-warning), #f5c15c);
  box-shadow: 0 0 8px rgba(247, 169, 74, 0.55);
}
.task__dot--low {
  /* 低优先级是绿色而不是灰：设计稿用它表达「从容」，灰色读起来像「无状态」 */
  background: linear-gradient(135deg, var(--wb-color-success), #3ed6a7);
  box-shadow: 0 0 8px rgba(15, 185, 129, 0.5);
}

/* 优先级文字：字号与设计稿 task-foot 的标注一致（11.5px / text-3） */
.task__priority {
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

/*
  截止时间：设计稿是纯文字而不是胶囊 —— 胶囊会让它和用户标签抢视觉权重。
  today 橙色加粗（临近提醒）、overdue 红色加粗，其余默认灰。
*/
.task__due {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.task__due--today {
  color: var(--wb-color-warning);
  font-weight: 600;
}

.task__due--overdue {
  color: var(--wb-color-danger);
  font-weight: 600;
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

/* 「今日进度」：圆环居中在上，分隔线之下是全宽统计行（对齐设计稿的纵向结构） */
.progress {
  display: flex;
  flex-direction: column;
  align-items: center;

  /* 设计稿 ring-wrap 的内边距标注：8px 0 4px */
  padding: 8px 0 4px;
}

.progress__rows {
  display: flex;
  flex-direction: column;
  /* 设计稿 .comp-row + .comp-row 的 14px 行距 */
  gap: 14px;
  width: 100%;
}

.comp-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-2;

  /* 设计稿统计行的内联标注：13px */
  font-size: 13px;
  color: var(--wb-color-text-2);

  strong {
    color: var(--wb-color-text-1);
  }

  /* 设计稿：「进行中」的数字用强调色 */
  strong.is-accent {
    color: var(--wb-color-primary);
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
});
</style>
