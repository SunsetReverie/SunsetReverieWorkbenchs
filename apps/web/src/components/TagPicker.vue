<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import { filterTagCandidates, findTagByName, shouldOfferCreateTag } from '@workbench/core';
import { WbIcon, WbInput, WbPopover, WbTag, toast, type Tone } from '@workbench/ui';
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
  /** 只读（例如笔记正在保存冲突态） */
  disabled?: boolean;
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

/**
 * 候选（排除已挂上的）。
 *
 * 刻意**不写** `computed<TagLike[]>`：显式标注会把泛型推出来的具体类型
 * 擦成 `TagLike`，于是模板里 `tag.usageCount` 就拿不到了
 * （类型检查报过一次）。让泛型自己推，`TagWithUsage` 会原样保留。
 */
const candidates = computed(() =>
  filterTagCandidates({
    tags: tags.list,
    query: query.value,
    excludeIds: props.tagIds,
  }),
);

/** 是否提供「新建」（归一化后没有命中已有标签时才给） */
const offerCreate = computed(() => shouldOfferCreateTag(tags.list, query.value));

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
  return tags.byId.get(id)?.name ?? '已删除的标签';
}

/**
 * 取标签色。
 *
 * 与待办页保持一致：没有显式色就用中性色。
 * （契约里提到「按名称哈希取稳定色」，但全应用都还没实现，
 * 不在这里单独引入第二套配色规则。）
 *
 * @param id 标签 id
 * @returns 语义色
 */
function toneOf(id: string): Tone {
  return (tags.byId.get(id)?.color as Tone | undefined) ?? 'default';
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
    const tag = await tags.create(name);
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

  const existing = findTagByName(tags.list, name);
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
onMounted(() => void tags.load());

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
  void tags.load(true);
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
    <template v-if="tags.loaded">
      <WbTag
        v-for="id in tagIds"
        :key="id"
        size="sm"
        closable
        :tone="toneOf(id)"
        @close="removeTag(id)"
      >
        {{ nameOf(id) }}
      </WbTag>
    </template>

    <WbPopover trigger="click" placement="bottom-start" @open="onOpen">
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

        <p v-if="tags.loading && !tags.loaded" class="tag-picker__hint">加载中…</p>

        <ul v-else-if="candidates.length > 0" class="tag-picker__list">
          <li v-for="tag in candidates" :key="tag.id">
            <button class="tag-picker__item" type="button" @click="addTag(tag.id)">
              <span class="tag-picker__name">{{ tag.name }}</span>
              <span v-if="tag.usageCount > 0" class="tag-picker__usage">{{ tag.usageCount }}</span>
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

        <p v-if="!tags.loading && candidates.length === 0 && !offerCreate" class="tag-picker__hint">
          {{ tags.list.length === 0 ? '还没有标签，输入一个名字新建' : '没有匹配的标签' }}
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

.tag-picker__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-2;

  width: 100%;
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
