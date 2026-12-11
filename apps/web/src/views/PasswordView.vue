<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { evaluatePasswordStrength, formatRelativeTime } from '@workbench/core';
import {
  PASSWORD_CATEGORIES,
  PASSWORD_CATEGORY_LABELS,
  PASSWORD_CATEGORY_TONES,
  type CreatePasswordInput,
  type PasswordCategory,
  type PasswordEntry,
} from '@workbench/shared';
import {
  WbButton,
  WbCard,
  WbEmpty,
  WbIcon,
  WbIconButton,
  WbInput,
  WbModal,
  WbSelect,
  WbTag,
  WbTextarea,
  confirmDialog,
  toast,
} from '@workbench/ui';
import { usePasswordStore } from '../stores/password';

/** 密码 store：筛选值由服务端接口消费，不在页面里另做一套搜索 */
const store = usePasswordStore();

type CategoryFilter = PasswordCategory | 'all';

/** WbSelect 只接受字符串选项，写回时再收窄到契约类型 */
interface SelectOption {
  value: string;
  label: string;
}

const CATEGORY_OPTIONS: SelectOption[] = PASSWORD_CATEGORIES.map((category) => ({
  value: category,
  label: PASSWORD_CATEGORY_LABELS[category],
}));
const FILTER_OPTIONS: SelectOption[] = [{ value: 'all', label: '全部分类' }, ...CATEGORY_OPTIONS];

/** 列表中固定长度的遮蔽串：不透露真实密码长度 */
const MASK = '••••••••••';

const searchDraft = ref(store.q);
let searchTimer: ReturnType<typeof setTimeout> | null = null;

/** 当前临时显示原文的记录 id；刷新页面后会重新遮蔽 */
const revealedIds = ref<Set<string>>(new Set());

/** 新建 / 编辑弹窗草稿 */
const draft = reactive({
  title: '',
  username: '',
  password: '',
  category: 'other' as PasswordCategory,
  website: '',
  note: '',
});
const modalVisible = ref(false);
const editingId = ref<string | null>(null);

const modalTitle = computed(() => (editingId.value ? '编辑密码' : '新建密码'));
const strength = computed(() => evaluatePasswordStrength(draft.password));
const hasFilter = computed(() => store.q !== '' || store.category !== 'all');

/** 搜索输入防抖：同步触发 timer，清除筛选时才能可靠地取消待执行请求 */
watch(
  searchDraft,
  () => {
    if (searchTimer) clearTimeout(searchTimer);
    const value = searchDraft.value;
    searchTimer = setTimeout(() => {
      void applySearch(value);
    }, 250);
  },
  { flush: 'sync' },
);

/**
 * 应用关键词筛选。
 *
 * @param value 搜索词
 */
async function applySearch(value: string): Promise<void> {
  if (store.q === value) return;
  store.q = value;
  await reload();
}

/** 统一加载入口，避免重复写失败提示 */
async function reload(): Promise<void> {
  try {
    await store.load();
  } catch {
    toast.error('加载密码记录失败');
  }
}

/** 切换分类筛选并立即刷新 */
function applyCategoryFilter(value: string): void {
  const next = value as CategoryFilter;
  if (store.category === next) return;
  store.category = next;
  void reload();
}

/** 清除全部筛选 */
async function clearFilters(): Promise<void> {
  if (searchTimer) clearTimeout(searchTimer);
  searchDraft.value = '';
  if (searchTimer) clearTimeout(searchTimer);
  store.q = '';
  store.category = 'all';
  await reload();
}

/**
 * 判断某条记录是否处于临时显示状态。
 *
 * @param id 记录 id
 */
function isRevealed(id: string): boolean {
  return revealedIds.value.has(id);
}

/** 列表展示值：默认只给固定长度圆点 */
function displayedPassword(item: PasswordEntry): string {
  return isRevealed(item.id) ? item.password : MASK;
}

/**
 * 切换单条记录的显隐。
 *
 * @param id 记录 id
 */
function toggleReveal(id: string): void {
  const next = new Set(revealedIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  revealedIds.value = next;
}

/**
 * 写剪贴板，带降级。
 *
 * 局域网 IP 访问时 `navigator.clipboard` 可能在非安全上下文里不可用，
 * 因此保留 `execCommand('copy')` 作为兜底 —— 复制密码是最常用的操作，
 * 不能因为协议环境就失效。
 *
 * @param text 要复制的文本
 * @returns 是否成功
 */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 权限被拒：落到下面的降级路径 */
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

/** 复制密码原文（不依赖当前是否处于显示态） */
async function copyPassword(item: PasswordEntry): Promise<void> {
  const ok = await copyText(item.password);
  if (ok) toast.success('密码已复制');
  else toast.error('复制失败，请手动显示后选择');
}

/** 打开新建弹窗 */
function openCreate(): void {
  editingId.value = null;
  draft.title = '';
  draft.username = '';
  draft.password = '';
  draft.category = 'other';
  draft.website = '';
  draft.note = '';
  modalVisible.value = true;
}

/** 打开编辑弹窗并回填记录 */
function openEdit(item: PasswordEntry): void {
  editingId.value = item.id;
  draft.title = item.title;
  draft.username = item.username;
  draft.password = item.password;
  draft.category = item.category;
  draft.website = item.website;
  draft.note = item.note;
  modalVisible.value = true;
}

/** 客户端校验并构造提交数据 */
function buildInput(): CreatePasswordInput | null {
  const title = draft.title.trim();
  if (!title) {
    toast.error('请输入记录名');
    return null;
  }
  if (!draft.password) {
    toast.error('请输入密码');
    return null;
  }

  return {
    title,
    username: draft.username.trim(),
    password: draft.password,
    category: draft.category,
    website: draft.website.trim(),
    note: draft.note.trim(),
  };
}

/** 保存新建 / 编辑 */
async function submit(): Promise<void> {
  const payload = buildInput();
  if (!payload) return;

  const id = editingId.value;
  try {
    if (id) await store.update(id, payload);
    else await store.create(payload);
    modalVisible.value = false;
    toast.success(id ? '已更新密码' : '已保存密码');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '保存密码失败');
  }
}

/** 删除记录（二次确认） */
async function onDelete(item: PasswordEntry): Promise<void> {
  const confirmed = await confirmDialog({
    title: '删除这条密码记录？',
    description: `「${item.title}」将被删除，此操作不可撤销。`,
    confirmText: '删除',
    danger: true,
  });
  if (!confirmed) return;

  try {
    await store.remove(item.id);
    toast.success('已删除密码记录');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '删除失败');
  }
}

onMounted(() => {
  void reload();
});

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer);
});
</script>

<template>
  <div class="password">
    <!-- ==================== 页头 ==================== -->
    <header class="page-head">
      <div>
        <h1 class="page-title">密码管理器</h1>
        <p class="page-sub">共 {{ store.items.length }} 条记录 · 密码默认隐藏</p>
      </div>

      <WbButton @click="openCreate">
        <template #icon><WbIcon name="plus" :size="15" /></template>
        新建密码
      </WbButton>
    </header>

    <!-- ==================== 筛选区 ==================== -->
    <WbCard class="filter-card">
      <div class="filter-row">
        <div class="filter-field filter-field--search">
          <span class="filter-label">搜索</span>
          <WbInput
            v-model="searchDraft"
            icon="search"
            clearable
            aria-label="搜索密码记录"
            placeholder="搜索名称、账号、网址或备注"
            @enter="() => void applySearch(searchDraft)"
          />
        </div>

        <div class="filter-field filter-field--category">
          <span class="filter-label">分类</span>
          <WbSelect
            :model-value="store.category"
            :options="FILTER_OPTIONS"
            size="sm"
            aria-label="密码分类筛选"
            @update:model-value="applyCategoryFilter"
          />
        </div>

        <div class="filter-field filter-field--actions">
          <span class="filter-label filter-label--placeholder" aria-hidden="true">清除筛选</span>
          <WbButton size="sm" variant="warning" :disabled="store.loading" @click="clearFilters">
            <template #icon><WbIcon name="refresh" :size="14" /></template>
            清除筛选
          </WbButton>
        </div>
      </div>

      <p class="security-note">
        <WbIcon name="lock" :size="13" />
        密码保存在本机数据库中，界面默认遮蔽。点击眼睛可临时显示，点击复制按钮直接复制原文。
      </p>
    </WbCard>

    <!-- ==================== 列表 ==================== -->
    <WbCard class="list-card">
      <template #header>
        <div class="list-head">
          <div>
            <h2 class="list-title">密码列表</h2>
            <p class="list-sub">按最近更新排序</p>
          </div>
          <span class="list-count">{{ store.items.length }} 条</span>
        </div>
      </template>

      <div v-if="store.loading && store.items.length === 0" class="loading-hint">加载中…</div>

      <WbEmpty
        v-else-if="store.items.length === 0"
        :icon="hasFilter ? 'search' : 'lock'"
        :title="hasFilter ? '当前筛选下没有记录' : '还没有密码记录'"
        :description="
          hasFilter
            ? '换个关键词或分类，或清除筛选查看全部记录。'
            : '把常用账号与密码记下来，之后可以直接搜索、显示和复制。'
        "
      >
        <WbButton v-if="hasFilter" size="sm" variant="glass" @click="clearFilters">
          清除筛选
        </WbButton>
        <WbButton v-else size="sm" @click="openCreate">
          <template #icon><WbIcon name="plus" :size="15" /></template>
          新建第一条
        </WbButton>
      </WbEmpty>

      <div v-else class="entry-grid">
        <article v-for="item in store.items" :key="item.id" class="entry">
          <div class="entry-top">
            <div class="entry-identity">
              <span class="entry-icon"><WbIcon name="lock" :size="17" /></span>
              <div class="entry-titles">
                <h3 class="entry-title">{{ item.title }}</h3>
                <p class="entry-username" :class="{ 'is-muted': !item.username }">
                  {{ item.username || '未填写账号' }}
                </p>
              </div>
            </div>

            <WbTag size="sm" :tone="PASSWORD_CATEGORY_TONES[item.category]">
              {{ PASSWORD_CATEGORY_LABELS[item.category] }}
            </WbTag>
          </div>

          <div class="secret-row">
            <div class="secret-value" :class="{ 'is-revealed': isRevealed(item.id) }">
              {{ displayedPassword(item) }}
            </div>
            <div class="entry-actions">
              <WbIconButton
                :icon="isRevealed(item.id) ? 'eye-off' : 'eye'"
                :label="isRevealed(item.id) ? '隐藏密码' : '显示密码'"
                size="sm"
                @click="toggleReveal(item.id)"
              />
              <WbIconButton icon="copy" label="复制密码" size="sm" @click="copyPassword(item)" />
              <WbIconButton icon="edit" label="编辑密码" size="sm" @click="openEdit(item)" />
              <WbIconButton
                icon="trash"
                label="删除密码"
                size="sm"
                :disabled="store.saving"
                @click="onDelete(item)"
              />
            </div>
          </div>

          <a
            v-if="item.website"
            class="entry-website"
            :href="item.website"
            target="_blank"
            rel="noopener noreferrer"
          >
            <WbIcon name="link" :size="12" />
            {{ item.website }}
          </a>
          <p v-if="item.note" class="entry-note">{{ item.note }}</p>

          <div class="entry-time">更新于 {{ formatRelativeTime(item.updatedAt) }}</div>
        </article>
      </div>
    </WbCard>

    <!-- ==================== 新建 / 编辑弹窗 ==================== -->
    <WbModal
      :model-value="modalVisible"
      :title="modalTitle"
      size="md"
      @update:model-value="(visible: boolean) => !visible && (modalVisible = false)"
    >
      <div class="form">
        <div class="form-field">
          <span class="form-label">记录名</span>
          <WbInput
            v-model="draft.title"
            :maxlength="100"
            aria-label="记录名"
            placeholder="如 GitHub、公司邮箱"
          />
        </div>

        <div class="form-row">
          <div class="form-field">
            <span class="form-label">账号</span>
            <WbInput
              v-model="draft.username"
              :maxlength="100"
              aria-label="账号"
              placeholder="用户名或邮箱（选填）"
            />
          </div>
          <div class="form-field">
            <span class="form-label">分类</span>
            <WbSelect
              :model-value="draft.category"
              :options="CATEGORY_OPTIONS"
              aria-label="密码分类"
              @update:model-value="(value: string) => (draft.category = value as PasswordCategory)"
            />
          </div>
        </div>

        <div class="form-field">
          <span class="form-label">密码</span>
          <WbInput
            v-model="draft.password"
            type="password"
            autocomplete="new-password"
            :maxlength="500"
            aria-label="密码"
            placeholder="输入要保存的密码"
          />
          <div class="strength">
            <div class="strength-bars">
              <span
                v-for="step in 4"
                :key="step"
                class="strength-bar"
                :class="[`tone-${strength.score}`, { 'is-active': step <= strength.score }]"
              />
            </div>
            <span class="strength-label">强度：{{ strength.label }}</span>
          </div>
          <p v-if="strength.hints.length" class="form-hint">{{ strength.hints.join('，') }}</p>
        </div>

        <div class="form-field">
          <span class="form-label">网址</span>
          <WbInput
            v-model="draft.website"
            type="url"
            :maxlength="500"
            aria-label="关联网址"
            placeholder="https://example.com（选填）"
          />
        </div>

        <div class="form-field">
          <span class="form-label">备注</span>
          <WbTextarea
            v-model="draft.note"
            :rows="3"
            :maxlength="1000"
            :resizable="false"
            aria-label="密码备注"
            placeholder="补充说明（选填）"
          />
        </div>
      </div>

      <template #footer="{ close }">
        <WbButton variant="ghost" size="sm" @click="close">取消</WbButton>
        <WbButton size="sm" :loading="store.saving" @click="submit">保存</WbButton>
      </template>
    </WbModal>
  </div>
</template>

<style scoped lang="less">
.password {
  display: flex;
  flex-direction: column;
  gap: @space-4;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: @space-4;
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

.filter-card :deep(.wb-card__body) {
  padding: @space-3 @space-4;
}

.filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: @space-3;
}

.filter-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 160px;
}

.filter-field--search {
  flex: 1 1 280px;
}

.filter-field--category {
  min-width: 140px;
}

.filter-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--wb-color-text-2);
}

.filter-field--actions {
  min-width: 0;
  margin-left: auto;
}

/* 占位标签让按钮与下拉框处于同一列结构，避免只靠 flex-end 凑对齐 */
.filter-label--placeholder {
  visibility: hidden;
}

/* 同时覆盖 height 与 min-height，防止触控档的 44px 覆盖只让其中一侧变高 */
.filter-field--category :deep(.wb-select--sm .wb-select__field),
.filter-field--actions :deep(.wb-button--sm) {
  height: 36px;
  min-height: 36px;
}

.security-note {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: @space-3 0 0;
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.list-card :deep(.wb-card__body) {
  min-height: 320px;
}

.list-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: @space-3;
  width: 100%;
}

.list-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.list-sub {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.list-count {
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.loading-hint {
  padding: @space-6;
  text-align: center;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.entry-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: @space-3;
}

.entry {
  display: flex;
  flex-direction: column;
  gap: @space-2;
  padding: @space-3 @space-4;
  border: 1px solid var(--wb-glass-border-soft);
  border-radius: @radius-md;
  background: color-mix(in srgb, var(--wb-color-text-3) 6%, transparent);
  transition:
    border-color @dur-base ease,
    box-shadow @dur-base ease;

  &:hover {
    border-color: color-mix(in srgb, var(--wb-color-primary) 35%, transparent);
    box-shadow: var(--wb-shadow-sm);
  }
}

.entry-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: @space-2;
}

.entry-identity {
  display: flex;
  align-items: center;
  gap: @space-2;
  min-width: 0;
}

.entry-icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 34px;
  height: 34px;
  border-radius: 11px;
  color: var(--wb-color-primary);
  background: color-mix(in srgb, var(--wb-color-primary) 14%, transparent);
}

.entry-titles {
  min-width: 0;
}

.entry-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 700;
  color: var(--wb-color-text-1);
  overflow-wrap: anywhere;
}

.entry-username {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--wb-color-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;

  &.is-muted {
    color: var(--wb-color-text-3);
  }
}

.secret-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-2;
  padding: 6px 8px;
  border-radius: @radius-sm;
  background: color-mix(in srgb, var(--wb-color-primary) 8%, transparent);
}

.secret-value {
  min-width: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 13px;
  letter-spacing: 1px;
  color: var(--wb-color-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;

  &.is-revealed {
    letter-spacing: normal;
    font-weight: 600;
    color: var(--wb-color-text-1);
  }
}

.entry-actions {
  display: flex;
  flex: none;
  gap: 4px;
}

.entry-website,
.entry-note {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 0;
  font-size: 12px;
  color: var(--wb-color-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.entry-website {
  color: var(--wb-color-primary);
  text-decoration: none;

  &:hover {
    text-decoration: underline;
  }
}

.entry-time {
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.form {
  display: flex;
  flex-direction: column;
  gap: @space-3;
}

.form-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: @space-3;
}

.form-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.form-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--wb-color-text-2);
}

.form-hint {
  margin: 0;
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.strength {
  display: flex;
  align-items: center;
  gap: @space-2;
  margin-top: 2px;
}

.strength-bars {
  display: flex;
  flex: 1;
  gap: 4px;
}

.strength-bar {
  flex: 1;
  height: 5px;
  border-radius: 999px;
  background: var(--wb-color-track);

  &.is-active.tone-0,
  &.is-active.tone-1 {
    background: var(--wb-tone-red);
  }

  &.is-active.tone-2 {
    background: var(--wb-tone-orange);
  }

  &.is-active.tone-3 {
    background: var(--wb-tone-blue);
  }

  &.is-active.tone-4 {
    background: var(--wb-tone-green);
  }
}

.strength-label {
  flex: none;
  font-size: 12px;
  color: var(--wb-color-text-3);
}

@media (max-width: 760px) {
  .filter-field--actions {
    width: 100%;
    margin-left: 0;
  }

  .form-row {
    grid-template-columns: minmax(0, 1fr);
  }

  .secret-row {
    flex-wrap: wrap;
  }

  .entry-actions {
    width: 100%;
    justify-content: flex-end;
  }
}
</style>
