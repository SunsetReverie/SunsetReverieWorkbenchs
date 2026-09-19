<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import {
  filterTagCandidates,
  findTagByName,
  resolveTagColor,
  shouldOfferCreateTag,
} from '@workbench/core';
import type { TagScope, TagWithUsage } from '@workbench/shared';
import { WbIcon, WbInput, WbPopover, WbTag, confirmDialog, toast, type Tone } from '@workbench/ui';
import { useTagsStore } from '../stores/tags';

/**
 * 标签选择器。
 *
 * ## 职责边界
 *
 * 组件只负责「选哪些标签」，**不负责持久化** —— 它把新的 id 列表通过
 * `change` 抛出去，由父组件决定怎么存（笔记走 `PATCH /notes/:id`，
 * 待办走 `PATCH /todos/:id`）。这样一个组件能同时服务两个模块。
 *
 * 唯一的例外是**新建标签**：那本身就是标签字典的操作，
 * 因此直接落到 `tags` store 上。
 *
 * ## 只读模式（`readonly`）
 *
 * 「看」与「改」分离：阅读视图等纯展示场景传 `readonly`，
 * 组件退化为一块静态 chip 列表 —— 没有关闭钮、没有添加入口。
 * 这样「摘掉一个标签」只可能发生在编辑上下文里，
 * 阅读时的误触不会变成一次数据变更。
 *
 * ## 作用域
 *
 * 标签按模块隔离（`scope` prop）：待办和笔记各有独立字典，
 * 同名标签互不冲突，候选列表也只来自本模块 ——
 * 「设计」在待办里是任务分类、在笔记里是文章主题，混在一起只会互相污染。
 *
 * ## 匹配规则全在 core
 *
 * 「输入的名字是否已经存在」这类判断有真实的坑（大小写、首尾空白），
 * 而同一个判定要在「是否显示新建」和「回车提交」两处用。
 * 规则放在 `core/tag/picker.ts` 里并单独测过 ——
 * 复制两份到组件里，迟早只有一份被修。
 */

defineOptions({ name: 'TagPicker' });

const props = defineProps<{
  /** 已挂的标签 id */
  tagIds: string[];
  /** 标签作用域：决定读写哪个模块的字典 */
  scope: TagScope;
  /** 只读（例如笔记正在保存冲突态） */
  disabled?: boolean;
  /**
   * 纯展示模式：只渲染标签 chip，不提供任何增删入口。
   * 用于「看」的场景（如笔记的阅读视图）—— 改标签是编辑行为，
   * 阅读时误触关闭钮就把标签摘掉了，属于意料之外的数据变更。
   */
  readonly?: boolean;
}>();

/*
 * 只用一个事件（`update:tagIds`），两种用法都走它：
 * - 笔记页：`@update:tag-ids="onTagsChange"` —— 收到就立刻保存
 * - 待办编辑弹窗：`v-model:tag-ids="editTagIds"` —— 先改草稿，点保存才提交
 *
 * 同时再发一个 `change` 事件看着更方便，但那会让「哪个才是权威」变得含糊，
 * 而两处迟早会有一处只监听其中一个。
 */
const emit = defineEmits<{
  /** 标签变化；父组件负责持久化（或先落在自己的草稿上） */
  'update:tagIds': [tagIds: string[]];
}>();

const tags = useTagsStore();

const query = ref('');
const creating = ref(false);
const inputRef = ref<InstanceType<typeof WbInput> | null>(null);

/* 本作用域的字典视图（store 按模块隔离，见 tags store 的说明） */
const scopeList = computed(() => tags.listFor(props.scope));
const scopeById = computed(() => new Map(scopeList.value.map((tag) => [tag.id, tag])));
const scopeLoaded = computed(() => tags.isLoaded(props.scope));
const scopeLoading = computed(() => tags.isLoading(props.scope));

/**
 * 候选（排除已挂上的）。
 *
 * 刻意**不写** `computed<TagLike[]>`：显式标注会把泛型推出来的具体类型
 * 擦成 `TagLike`，于是模板里 `tag.usageCount` 就拿不到了
 * （类型检查报过一次）。让泛型自己推，`TagWithUsage` 会原样保留。
 */
const candidates = computed(() =>
  filterTagCandidates({
    tags: scopeList.value,
    query: query.value,
    excludeIds: props.tagIds,
  }),
);

/** 是否提供「新建」（归一化后没有命中已有标签时才给） */
const offerCreate = computed(() => shouldOfferCreateTag(scopeList.value, query.value));

/**
 * 取标签名。
 *
 * ## 「已删除的标签」这个占位只能在**字典已加载**之后使用
 *
 * 标签被删掉时只解除关联，实体上仍留着它的 id，因此需要一个可读的占位
 * （否则那一格是空白，用户既不知道那是什么、也不知道能不能去掉）。
 *
 * 但字典没加载完时，每个 id 都查不到 —— 那时回退成「已删除的标签」
 * 就是在**说假话**：刷新页面后所有标签都会先闪一下「已删除的标签」，
 * 用户会以为标签丢了。所以模板里只在 `tags.loaded` 之后渲染 chip，
 * 这里的占位才是准确的。
 *
 * @param id 标签 id
 * @returns 展示用的名称
 */
function nameOf(id: string): string {
  return scopeById.value.get(id)?.name ?? '已删除的标签';
}

/**
 * 取标签色。
 *
 * 显式色优先，无色按名称哈希兜底（core/tag/color）——
 * 与待办列表、标签云走同一个规则，同一标签在任何界面颜色一致。
 *
 * @param id 标签 id
 * @returns 语义色
 */
function toneOf(id: string): Tone {
  const tag = scopeById.value.get(id);
  return tag ? resolveTagColor(tag) : 'default';
}

/** 提交新的 id 列表 */
function commit(next: string[]): void {
  emit('update:tagIds', next);
}

/**
 * 挂上一个标签。
 *
 * @param id 标签 id
 */
function addTag(id: string): void {
  if (props.tagIds.includes(id)) return;

  commit([...props.tagIds, id]);
  query.value = '';
}

/**
 * 摘掉一个标签。
 *
 * @param id 标签 id
 */
function removeTag(id: string): void {
  commit(props.tagIds.filter((tagId) => tagId !== id));
}

/**
 * 从字典里**删除**标签（区别于摘掉：摘掉只影响当前这条内容）。
 *
 * 删除会解除所有关联，是波及面最大的标签操作，因此：
 * 先确认（danger 档），成功后同步两处本地状态 ——
 * 字典（store）和当前实体已挂的列表（若还挂着）。
 */
async function onDeleteTag(tag: TagWithUsage): Promise<void> {
  const usage =
    tag.usageCount > 0
      ? `它正被 ${tag.usageCount} 条内容使用，删除后这些内容上的该标签会被移除`
      : '当前没有被任何内容使用';

  const confirmed = await confirmDialog({
    title: '删除标签',
    description: `「${tag.name}」${usage}。此操作不可撤销。`,
    confirmText: '删除',
    danger: true,
  });
  if (!confirmed) return;

  try {
    await tags.remove(tag.id, props.scope);

    // 当前实体还挂着它：从已挂列表里同步摘掉（否则 chip 会退化成「已删除的标签」）
    if (props.tagIds.includes(tag.id)) removeTag(tag.id);

    toast.success(`标签「${tag.name}」已删除`);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '删除标签失败');
  }
}

/**
 * 新建并挂上。
 *
 * 名字已存在时**复用**而不是新建 —— 判定来自 core（比服务端更宽），
 * 因此正常路径下不会撞上服务端的唯一约束。
 */
async function createAndAdd(): Promise<void> {
  const name = query.value.trim();
  if (!name || creating.value || !offerCreate.value) return;

  creating.value = true;

  try {
    const tag = await tags.create(name, props.scope);
    addTag(tag.id);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '新建标签失败');
  } finally {
    creating.value = false;
  }
}

/**
 * 输入框回车。
 *
 * 已有同名标签就**直接挂上**，否则新建 —— 让回车永远是「用这个名字」，
 * 而不是「必须先在下拉里点一下」。
 */
async function commitInput(): Promise<void> {
  const name = query.value.trim();
  if (!name) return;

  const existing = findTagByName(scopeList.value, name);
  if (existing) {
    addTag(existing.id);
    return;
  }

  await createAndAdd();
}

/**
 * 挂载时先把字典拉起来。
 *
 * 不能只等面板打开才拉：已挂的标签 chip **在不打开面板时也要显示名字**，
 * 而字典为空时它们会全部退化成一个占位文案（见 `nameOf` 的说明）。
 */
onMounted(() => void tags.load(props.scope));

/**
 * 面板打开时：**强制刷新**字典并聚焦输入框。
 *
 * ## 为什么必须强制刷新
 *
 * `tags.load()` 默认只拉一次（标签变化很少，没必要每次请求）。
 * 但字典过期会让这个选择器**给出错误的选择**：另一个标签页刚建了
 * 「Reading」，本页的字典里没有它，于是输入 `reading` 时会显示
 * 「新建「reading」」—— 点下去会被服务端以重名拒绝
 * （虽然 store 会兜住并复用已有的那个，但用户看到的是一个假选项）。
 *
 * 这个现象是在真实浏览器里发现的：接口刚建的标签，选择器假装它不存在。
 * 一次 GET 换掉这类假选项是划算的。
 */
async function onOpen(): Promise<void> {
  void tags.load(props.scope, true);
  await nextTick();
  inputRef.value?.focus();
}
</script>

<template>
  <div class="tag-picker">
    <!--
      字典到位后才渲染 chip：它决定每个 id 显示成什么名字，
      提前渲染只会得到一片「已删除的标签」（见 nameOf 的说明）。
    -->
    <template v-if="scopeLoaded">
      <WbTag
        v-for="id in tagIds"
        :key="id"
        size="sm"
        :closable="!readonly"
        :tone="toneOf(id)"
        @close="removeTag(id)"
      >
        {{ nameOf(id) }}
      </WbTag>
    </template>

    <!-- 只读模式没有「添加」入口：整个弹出面板不渲染 -->
    <WbPopover v-if="!readonly" trigger="click" placement="bottom-start" @open="onOpen">
      <template #trigger="{ active }">
        <!--
          触发按钮**不要**自己处理 click：WbPopover 的触发包裹层已经绑了
          `@click`，再绑一次会切换两次、面板永远打不开
          （这个坑在 WbDropdown 上真实发生过，见那里的注释与回归测试）。
        -->
        <button
          class="tag-picker__add"
          type="button"
          :disabled="disabled"
          :aria-expanded="active"
          aria-label="添加标签"
        >
          <WbIcon name="plus" :size="12" />
          <span>标签</span>
        </button>
      </template>

      <div class="tag-picker__panel">
        <WbInput
          ref="inputRef"
          v-model="query"
          size="sm"
          placeholder="搜索或输入新标签"
          aria-label="搜索或输入新标签"
          @keyup.enter="commitInput"
        />

        <p v-if="scopeLoading && !scopeLoaded" class="tag-picker__hint">加载中…</p>

        <ul v-else-if="candidates.length > 0" class="tag-picker__list">
          <li v-for="tag in candidates" :key="tag.id" class="tag-picker__row">
            <button class="tag-picker__item" type="button" @click="addTag(tag.id)">
              <span class="tag-picker__name">{{ tag.name }}</span>
              <span v-if="tag.usageCount > 0" class="tag-picker__usage">{{ tag.usageCount }}</span>
            </button>
            <!-- 删除是字典级操作（区别于点击行 = 挂上）：hover 浮现 + 确认框兜底 -->
            <button
              class="tag-picker__remove"
              type="button"
              :aria-label="`删除标签 ${tag.name}`"
              @click.stop="onDeleteTag(tag)"
            >
              <WbIcon name="trash" :size="11" />
            </button>
          </li>
        </ul>

        <button
          v-if="offerCreate"
          class="tag-picker__create"
          type="button"
          :disabled="creating"
          @click="createAndAdd"
        >
          <WbIcon name="plus" :size="13" />
          <span>新建「{{ query.trim() }}」</span>
        </button>

        <p v-if="!scopeLoading && candidates.length === 0 && !offerCreate" class="tag-picker__hint">
          {{ scopeList.length === 0 ? '还没有标签，输入一个名字新建' : '没有匹配的标签' }}
        </p>
      </div>
    </WbPopover>
  </div>
</template>

<style scoped lang="less">
.tag-picker {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
}

/*
 * 「添加标签」按钮做得很轻：标签是低频操作，
 * 与标题、正文抢视觉重量会让人以为它是必填项。
 */
.tag-picker__add {
  display: inline-flex;
  align-items: center;
  gap: 3px;

  padding: 2px 8px;
  border-radius: @radius-pill;

  font-size: 11px;
  color: var(--wb-color-text-3);
  cursor: pointer;

  border: 1px dashed var(--wb-glass-border-soft);

  .focus-ring();

  &:hover:not(:disabled) {
    color: var(--wb-color-text-1);
    border-color: var(--wb-color-primary);
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
}

.tag-picker__panel {
  display: flex;
  flex-direction: column;
  gap: 6px;

  width: 220px;
  padding: 10px;
}

.tag-picker__list {
  display: flex;
  flex-direction: column;
  list-style: none;

  /* 标签多了之后面板会很长，限高滚动而不是把下拉撑出屏幕 */
  max-height: 208px;
  overflow-y: auto;
}

/* 行容器：候选按钮占满，删除钮收在行尾 */
.tag-picker__row {
  display: flex;
  align-items: center;
  gap: 2px;
}

.tag-picker__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-2;

  flex: 1;
  min-width: 0;
  padding: 6px 8px;
  border-radius: @radius-sm;

  font-size: 12.5px;
  color: var(--wb-color-text-2);
  text-align: left;
  cursor: pointer;

  .focus-ring();

  &:hover,
  &:focus-visible {
    color: var(--wb-color-text-1);
    background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
  }
}

/*
 * 删除钮：低频且危险，常驻会诱导误点 —— hover 行时才浮现。
 * 触屏没有 hover，常显。
 */
.tag-picker__remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;

  flex: none;
  width: 22px;
  height: 22px;
  border-radius: @radius-sm;

  color: var(--wb-color-text-3);
  cursor: pointer;

  opacity: 0;
  transition: opacity @dur-fast @ease-out;

  .focus-ring();

  &:hover {
    color: var(--wb-color-danger);
    background: color-mix(in srgb, var(--wb-color-danger) 12%, transparent);
  }
}

.tag-picker__row:hover .tag-picker__remove,
.tag-picker__remove:focus-visible {
  opacity: 1;
}

@media (hover: none) {
  .tag-picker__remove {
    opacity: 1;
  }
}

.tag-picker__name {
  .truncate();
}

.tag-picker__usage {
  flex: none;
  font-size: 11px;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;
}

.tag-picker__create {
  display: flex;
  align-items: center;
  gap: 4px;

  padding: 6px 8px;
  border-radius: @radius-sm;

  font-size: 12.5px;
  color: var(--wb-color-primary);
  text-align: left;
  cursor: pointer;

  .focus-ring();

  &:hover:not(:disabled) {
    background: color-mix(in srgb, var(--wb-color-primary) 12%, transparent);
  }

  &:disabled {
    opacity: 0.6;
    cursor: progress;
  }
}

.tag-picker__hint {
  padding: 2px 0;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}
</style>
