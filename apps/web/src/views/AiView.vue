<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { formatRelativeTime } from '@workbench/core';
import type { ChatMessage } from '@workbench/shared';
import {
  WbButton,
  WbEmpty,
  WbIcon,
  WbIconButton,
  WbInput,
  WbModal,
  confirmDialog,
  toast,
} from '@workbench/ui';
import { useRouter } from 'vue-router';
import ChatMessageBubble from '../components/ChatMessage.vue';
import { useAiStore, type ToolCard } from '../stores/ai';

const ai = useAiStore();
const router = useRouter();

/* ==================== 输入 ==================== */

const draft = ref('');
/** 输入框高度自增的上限（超过就内部滚动，避免把消息区挤没） */
const COMPOSER_MAX_HEIGHT = 140;

const composerRef = ref<HTMLTextAreaElement | null>(null);
const scrollerRef = ref<HTMLElement | null>(null);

/**
 * 自适应输入框高度。
 */
function resizeComposer(): void {
  const element = composerRef.value;
  if (!element) return;

  element.style.height = 'auto';
  element.style.height = `${Math.min(element.scrollHeight, COMPOSER_MAX_HEIGHT)}px`;
}

watch(draft, () => void nextTick(resizeComposer));

/* ==================== 消息列表 ==================== */

/**
 * 用于渲染的消息列表。
 *
 * ⚠️ **只有正在生成的那条会创建新对象**，其余一律原样返回。
 * 这是 `ChatMessageBubble` 里 markdown 渲染能被缓存的前提：
 * 对象引用不变 → 子组件不更新 → `renderMarkdown` 不重算。
 * 若这里写成 `messages.map(m => ({ ...m }))`，
 * 每次流式刷新都会让**整个会话**的历史消息重新解析一遍 Markdown，
 * 长对话下会把主线程占满。
 */
const displayMessages = computed<ChatMessage[]>(() =>
  ai.messages.map((message) => {
    if (!ai.streaming || message.id !== ai.streamingId) return message;

    return {
      ...message,
      content: ai.streamingText || message.content,
      reasoning: ai.streamingReasoning || message.reasoning,
      status: 'streaming' as const,
    };
  }),
);

/**
 * 按消息分组的工具卡片。
 *
 * 在 computed 里分组（而不是在模板里对每条消息调 `cardsOf`）：后者每次渲染
 * 都会新建数组，等于让所有历史消息都重渲染一遍。
 * 这里只在 `toolCards` 真的变化时才重算，且**没有卡片的消息**拿到的是
 * 同一个空数组常量（引用稳定 → 子组件不更新）。
 */
const EMPTY_CARDS: ToolCard[] = [];

const cardsByMessage = computed<Record<string, ToolCard[]>>(() => {
  const map: Record<string, ToolCard[]> = {};

  for (const card of Object.values(ai.toolCards)) {
    if (!card.messageId) continue;
    (map[card.messageId] ??= []).push(card);
  }

  return map;
});

/**
 * 取某条消息的卡片。
 *
 * @param messageId 消息 id
 * @returns 卡片列表（无卡片时返回同一个空数组）
 */
function cardsFor(messageId: string): ToolCard[] {
  return cardsByMessage.value[messageId] ?? EMPTY_CARDS;
}

/**
 * 确认 / 拒绝 / 撤销写操作。
 */
async function confirmTool(id: string, approve: boolean): Promise<void> {
  scrollToBottom(true);
  await ai.confirmTool(id, approve);
  scrollToBottom(true);
  if (ai.streamError) toast.error(ai.streamError.message);
}

async function undoTool(id: string): Promise<void> {
  await ai.undoTool(id);
  if (ai.streamError) toast.error(ai.streamError.message);
  else toast.success('已撤销');
}

/* ==================== 自动滚动 ==================== */

/** 是否吸附在底部（用户往上翻看历史时解除吸附） */
const stickToBottom = ref(true);

/**
 * 滚动事件：判断用户是否还在底部附近。
 */
function onScroll(): void {
  const element = scrollerRef.value;
  if (!element) return;

  // 留 40px 容差：微弱的上滑不该立刻解除吸附
  stickToBottom.value = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
}

/**
 * 滚到底部。
 *
 * @param force 是否无视吸附状态强制滚动（发送消息时用）
 */
function scrollToBottom(force = false): void {
  if (!force && !stickToBottom.value) return;

  void nextTick(() => {
    const element = scrollerRef.value;
    if (element) element.scrollTop = element.scrollHeight;
  });
}

// 流式内容变化时跟随；用户手动上翻后不再打扰
watch(
  () => [displayMessages.value.length, ai.streamingText, ai.streamingReasoning],
  () => scrollToBottom(),
);

// 切换会话时总是回到最新
watch(
  () => ai.activeId,
  () => {
    stickToBottom.value = true;
    scrollToBottom(true);
  },
);

/* ==================== 发送 ==================== */

/**
 * 发送当前草稿。
 */
async function submit(): Promise<void> {
  const content = draft.value.trim();
  if (!content || ai.streaming) return;

  // 没有会话时先建一个：用户不该为了提问先去点「新建对话」
  if (!ai.activeId) {
    const created = await ai.createSession();
    if (!created) {
      toast.error('创建会话失败');
      return;
    }
  }

  draft.value = '';
  await nextTick(resizeComposer);
  scrollToBottom(true);

  await ai.send(content);
  scrollToBottom(true);

  if (ai.streamError) toast.error(ai.streamError.message);
}

/**
 * 输入框按键：Enter 发送、Shift+Enter 换行。
 *
 * @param event 键盘事件
 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.shiftKey) return;
  // 输入法组合中的 Enter 是在选字，不是发送
  if (event.isComposing) return;

  event.preventDefault();
  void submit();
}

/**
 * 中断生成。
 */
async function stop(): Promise<void> {
  await ai.stop();
}

/**
 * 重新生成最后一条回复。
 */
async function regenerate(): Promise<void> {
  scrollToBottom(true);
  await ai.regenerate();
  if (ai.streamError) toast.error(ai.streamError.message);
}

/* ==================== 会话操作 ==================== */

const renameOpen = ref(false);
const renameTarget = ref<string | null>(null);
const renameText = ref('');

/**
 * 打开重命名弹窗。
 *
 * @param id 会话 id
 * @param title 当前标题
 */
function openRename(id: string, title: string): void {
  renameTarget.value = id;
  renameText.value = title;
  renameOpen.value = true;
}

/**
 * 提交重命名。
 */
async function submitRename(): Promise<void> {
  const id = renameTarget.value;
  const title = renameText.value.trim();
  if (!id || !title) return;

  try {
    await ai.renameSession(id, title);
    renameOpen.value = false;
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '重命名失败');
  }
}

/**
 * 删除会话（需确认）。
 *
 * @param id 会话 id
 * @param title 会话标题
 */
async function removeSession(id: string, title: string): Promise<void> {
  const confirmed = await confirmDialog({
    title: '删除这个对话？',
    description: `「${title}」及其全部消息都会被删除，此操作不可撤销。`,
    confirmText: '删除',
    danger: true,
  });
  if (!confirmed) return;

  try {
    await ai.removeSession(id);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '删除失败');
  }
}

/**
 * 导出当前会话。
 */
async function exportActive(): Promise<void> {
  if (!ai.activeId) return;
  try {
    await ai.exportSession(ai.activeId);
    toast.success('已导出为 Markdown');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '导出失败');
  }
}

/**
 * 关键词搜索（防抖）。
 */
let searchTimer: number | null = null;
watch(
  () => ai.keyword,
  () => {
    if (searchTimer !== null) window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => void ai.loadSessions(), 300);
  },
);

/* ==================== 生命周期 ==================== */

onMounted(async () => {
  await ai.loadSessions();
  // 刷新页面后把「待确认」的卡片补回来：它们的状态在服务端，
  // 本地内存里已经没有了
  await ai.loadPendingInvocations();
  scrollToBottom(true);
  // 进入页面就聚焦输入框：这是个「坐下来就问」的界面
  composerRef.value?.focus();
});

/**
 * 空状态下的建议提问。
 */
const SUGGESTIONS = [
  '帮我规划今天的工作重点',
  '把最近的待办按优先级排一下',
  '我想写一篇关于设计系统的笔记，给个提纲',
];
</script>

<template>
  <div class="ai">
    <!-- ==================== 会话侧栏 ==================== -->
    <aside class="ai-side wb-glass">
      <div class="ai-side__head">
        <WbButton size="sm" block @click="ai.createSession()">
          <template #icon><WbIcon name="plus" :size="14" /></template>
          新建对话
        </WbButton>
      </div>

      <div class="ai-side__search">
        <WbInput v-model="ai.keyword" size="sm" placeholder="搜索对话…" aria-label="搜索对话" />
      </div>

      <div class="ai-side__list">
        <div
          v-for="session in ai.sessions"
          :key="session.id"
          class="session"
          :class="{ 'is-active': session.id === ai.activeId }"
        >
          <button class="session__main" type="button" @click="ai.selectSession(session.id)">
            <span class="session__title">{{ session.title }}</span>
            <span class="session__meta">
              {{ session.messageCount }} 条 · {{ formatRelativeTime(session.updatedAt) }}
            </span>
          </button>

          <div class="session__actions">
            <WbIconButton
              icon="edit"
              size="sm"
              label="重命名"
              @click.stop="openRename(session.id, session.title)"
            />
            <WbIconButton
              icon="trash"
              size="sm"
              label="删除"
              @click.stop="removeSession(session.id, session.title)"
            />
          </div>
        </div>

        <p v-if="!ai.loadingSessions && ai.sessions.length === 0" class="ai-side__empty">
          {{ ai.keyword ? '没有匹配的对话' : '还没有对话' }}
        </p>

        <WbButton
          v-if="ai.nextCursor"
          size="sm"
          variant="ghost"
          block
          @click="ai.loadSessions({ append: true })"
        >
          加载更多
        </WbButton>
      </div>
    </aside>

    <!-- ==================== 对话区 ==================== -->
    <section class="ai-main wb-glass">
      <header class="ai-main__head">
        <div class="ai-main__title">
          <WbIcon name="ai" :size="16" />
          <span class="truncate">{{ ai.activeSession?.title ?? 'AI 助手' }}</span>
        </div>

        <div v-if="ai.activeId" class="ai-main__tools">
          <WbIconButton icon="download" size="sm" label="导出为 Markdown" @click="exportActive" />
        </div>
      </header>

      <!-- 消息区 -->
      <div ref="scrollerRef" class="ai-scroll" @scroll.passive="onScroll">
        <div v-if="displayMessages.length > 0" class="ai-scroll__inner">
          <ChatMessageBubble
            v-for="message in displayMessages"
            :key="message.id"
            :message="message"
            :streaming="ai.streaming && message.id === ai.streamingId"
            :tools="cardsFor(message.id)"
            @regenerate="regenerate"
            @confirm-tool="(id: string) => confirmTool(id, true)"
            @reject-tool="(id: string) => confirmTool(id, false)"
            @undo-tool="undoTool"
          />
        </div>

        <WbEmpty
          v-else-if="!ai.loadingMessages"
          icon="ai"
          title="开始一段对话"
          :description="
            ai.activeId
              ? '在下面输入你的问题，回车发送。'
              : '还没有对话，点左上角「新建对话」开始。'
          "
        >
          <div v-if="ai.activeId" class="suggestions">
            <button
              v-for="text in SUGGESTIONS"
              :key="text"
              class="suggestion"
              type="button"
              @click="draft = text"
            >
              {{ text }}
            </button>
          </div>
        </WbEmpty>
      </div>

      <!-- 错误提示 -->
      <div v-if="ai.streamError" class="ai-error">
        <WbIcon name="alert" :size="15" />
        <span class="ai-error__text">{{ ai.streamError.message }}</span>

        <!-- 未配置 Key 时给出可点的下一步，而不是只说「失败了」 -->
        <WbButton
          v-if="ai.streamError.kind === 'not_configured'"
          size="sm"
          variant="glass"
          @click="router.push({ name: 'settings', query: { panel: 'ai' } })"
        >
          去设置
        </WbButton>
        <WbButton
          v-else-if="ai.streamError.retryable"
          size="sm"
          variant="glass"
          @click="regenerate"
        >
          重试
        </WbButton>
      </div>

      <!-- 输入区 -->
      <div class="composer">
        <textarea
          ref="composerRef"
          v-model="draft"
          class="composer__input"
          rows="1"
          placeholder="输入消息，回车发送，Shift + 回车换行"
          aria-label="消息内容"
          @keydown="onKeydown"
        />

        <div class="composer__actions">
          <WbButton v-if="ai.streaming" size="sm" variant="glass" @click="stop">
            <template #icon><WbIcon name="stop" :size="13" /></template>
            停止
          </WbButton>
          <WbButton v-else size="sm" :disabled="!draft.trim()" @click="submit">
            <template #icon><WbIcon name="send" :size="13" /></template>
            发送
          </WbButton>
        </div>
      </div>
    </section>

    <!-- ==================== 重命名 ==================== -->
    <WbModal
      :model-value="renameOpen"
      title="重命名对话"
      size="sm"
      @update:model-value="(visible: boolean) => !visible && (renameOpen = false)"
    >
      <WbInput v-model="renameText" size="sm" placeholder="对话标题" aria-label="对话标题" />
      <template #footer="{ close }">
        <WbButton variant="ghost" size="sm" @click="close">取消</WbButton>
        <WbButton size="sm" :disabled="!renameText.trim()" @click="submitRename">保存</WbButton>
      </template>
    </WbModal>
  </div>
</template>

<style scoped lang="less">
.ai {
  display: grid;
  grid-template-columns: 232px minmax(0, 1fr);
  gap: var(--wb-content-gap);

  /* 固定高度而不是随内容增长：对话区要自己滚，整页不该跟着滚 */
  height: calc(100vh - @topbar-h - @space-4 * 2 - 8px);
  min-height: 420px;
}

/* ---- 会话侧栏 ---- */
.ai-side {
  display: flex;
  flex-direction: column;
  min-height: 0;

  border-radius: @radius-lg;
  overflow: hidden;
}

.ai-side__head {
  padding: @space-3 @space-3 @space-2;
}

.ai-side__search {
  padding: 0 @space-3 @space-2;
}

.ai-side__list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;

  padding: 0 @space-2 @space-2;
}

.ai-side__empty {
  padding: @space-4 0;
  font-size: 12px;
  text-align: center;
  color: var(--wb-color-text-3);
}

.session {
  position: relative;
  display: flex;
  align-items: center;

  border-radius: @radius-md;

  &:hover {
    background: color-mix(in srgb, var(--wb-color-text-3) 9%, transparent);
  }

  &.is-active {
    background: color-mix(in srgb, var(--wb-color-primary) 16%, transparent);
  }
}

.session__main {
  flex: 1;
  min-width: 0;
  padding: 8px 10px;
  text-align: left;

  .focus-ring();
}

.session__title {
  display: block;
  font-size: 12.5px;
  color: var(--wb-color-text-1);

  .truncate();
}

.session__meta {
  display: block;
  margin-top: 2px;
  font-size: 10.5px;
  color: var(--wb-color-text-3);
}

/* 操作按钮默认隐藏，hover 才出现：否则列表看起来很噪 */
.session__actions {
  display: none;
  gap: 2px;
  padding-right: 6px;

  .session:hover & {
    display: flex;
  }
}

/* ---- 对话区 ---- */
.ai-main {
  display: flex;
  flex-direction: column;
  min-height: 0;

  border-radius: @radius-lg;
  overflow: hidden;
}

.ai-main__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-3;

  padding: @space-3 @space-4;
  border-bottom: 1px solid var(--wb-glass-border-soft);
}

.ai-main__title {
  display: flex;
  align-items: center;
  gap: 8px;

  min-width: 0;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--wb-color-text-1);
}

.ai-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: @space-4;
}

.ai-scroll__inner {
  max-width: 760px;
  margin: 0 auto;
}

.suggestions {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: @space-3;
}

.suggestion {
  padding: 8px 12px;
  border-radius: @radius-pill;

  font-size: 12px;
  color: var(--wb-color-text-2);

  background: color-mix(in srgb, var(--wb-color-text-3) 10%, transparent);

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }
}

/* ---- 错误条 ---- */
.ai-error {
  display: flex;
  align-items: center;
  gap: 9px;

  margin: 0 @space-4 @space-2;
  padding: 9px 12px;
  border-radius: @radius-md;

  font-size: 12.5px;
  color: var(--wb-color-text-2);

  background: color-mix(in srgb, var(--wb-color-warning) 14%, transparent);
}

.ai-error__text {
  flex: 1;
  min-width: 0;
}

/* ---- 输入区 ---- */
.composer {
  display: flex;
  align-items: flex-end;
  gap: @space-2;

  padding: @space-3 @space-4 @space-4;
  border-top: 1px solid var(--wb-glass-border-soft);
}

.composer__input {
  flex: 1;
  min-width: 0;
  max-height: 140px;
  padding: 9px 12px;
  border-radius: @radius-md;
  resize: none;

  font-family: var(--wb-font-family);
  font-size: 13px;
  line-height: 1.6;
  color: var(--wb-color-text-1);

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border-soft);

  .focus-ring();

  &::placeholder {
    color: var(--wb-color-text-3);
  }
}

.composer__actions {
  flex: none;
  padding-bottom: 1px;
}

/* ---- 窄屏 ---- */
.only-bp(lg, {
  .ai {
    grid-template-columns: minmax(0, 1fr);
    height: auto;
  }

  .ai-side {
    max-height: 220px;
  }

  .ai-main {
    height: calc(100vh - @topbar-h - 260px);
    min-height: 360px;
  }
});
</style>
