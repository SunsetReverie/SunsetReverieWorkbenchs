<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import type { ChatMessage, ChatSession } from '@workbench/shared';
import {
  WbButton,
  WbEmpty,
  WbIcon,
  WbIconButton,
  WbInput,
  WbModal,
  WbSelect,
  WbTooltip,
  confirmDialog,
  toast,
} from '@workbench/ui';
import { useRouter } from 'vue-router';
import ChatMessageBubble from '../components/ChatMessage.vue';
import { useAiStore, type ToolCard } from '../stores/ai';
import { useAuthedImage } from '../lib/authed-image';
import { useAuthStore } from '../stores/auth';
import { useNotesStore } from '../stores/notes';
import { useSettingsStore } from '../stores/settings';

const ai = useAiStore();
const settings = useSettingsStore();
const auth = useAuthStore();

/** 对话里的用户头像（桌面端的 `<img>` 带不了 token，见 `lib/authed-image.ts`） */
const avatarSrc = useAuthedImage(computed(() => auth.user?.avatarUrl ?? null));
const notes = useNotesStore();
const router = useRouter();

/* ==================== 模型切换 ==================== */

/** 供应商配置档案列表（设置里存的全量） */
const aiProfiles = computed(
  () =>
    (settings.data?.['ai.profiles'] as
      Array<{ id: string; name: string; model: string }> | undefined) ?? [],
);

/** 当前使用的档案 id；空串表示「默认（.env）」 */
const activeProfileId = computed(() => settings.data?.['ai.activeProfileId'] ?? '');

/** 模型切换选项：设置里的全部档案 */
const modelOptions = computed(() =>
  aiProfiles.value.map((profile) => ({
    value: profile.id,
    label: `${profile.name} · ${profile.model}`,
  })),
);

/** 切换器显示的当前值；未设置过档案时回落第一项，避免显示成占位符 */
const modelSelectValue = computed(() => {
  const id = String(activeProfileId.value);
  return modelOptions.value.some((item) => item.value === id)
    ? id
    : (modelOptions.value[0]?.value ?? '');
});

/** 头部副标题：当前供应商 · 能力说明（对应设计稿 chat-panel-sub） */
const headerSubtitle = computed(() => {
  const profile = aiProfiles.value.find((item) => item.id === activeProfileId.value);
  return `${profile?.name ?? '默认模型'} · 流式输出 · 本地代理 · 数据不出本机`;
});

/**
 * 切换当前使用的供应商配置；切换立即生效，下一条消息就用新配置。
 *
 * @param value 档案 id
 */
async function onModelSelect(value: string): Promise<void> {
  await settings.setKeys({ 'ai.activeProfileId': value });
}

/* ==================== 会话分组 ==================== */

/**
 * 按「今天 / 昨天 / 更早」分组（对应设计稿 hist-group）。
 * 服务端列表本身按 updatedAt 倒序，组内顺序保持不变。
 */
const groupedSessions = computed<Array<{ label: string; sessions: ChatSession[] }>>(() => {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;

  const groups: Array<{ label: string; sessions: ChatSession[] }> = [
    { label: '今天', sessions: [] },
    { label: '昨天', sessions: [] },
    { label: '更早', sessions: [] },
  ];

  for (const session of ai.sessions) {
    if (session.updatedAt >= startOfToday) groups[0]?.sessions.push(session);
    else if (session.updatedAt >= startOfYesterday) groups[1]?.sessions.push(session);
    else groups[2]?.sessions.push(session);
  }

  return groups.filter((group) => group.sessions.length > 0);
});

/* ==================== 输入 ==================== */

const draft = ref('');

/** 左侧历史列表折叠态：收起后对话区占满整行（仅宽屏生效，窄屏本就单列） */
const historyCollapsed = ref(false);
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
  ai.messages
    // role='tool' 是回灌给模型的工具结果原文（wrapUntrusted 边界数据），
    // 已由工具卡片呈现摘要，绝不能当 AI 气泡渲染出来
    .filter((message) => message.role !== 'tool')
    .map((message) => {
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
 * 工具卡片的展示方式（设置 › AI 助手 › 工具调用卡片）。
 *
 * - full：完整卡片（默认，现状）
 * - compact：已结束的卡片折叠成一行摘要，点击展开
 * - hidden：只读卡片不显示（写操作确认卡片不受影响）
 */
const toolCardDisplay = computed(() => settings.data?.['ai.toolCardDisplay'] ?? 'full');

/**
 * 按展示模式过滤后的卡片分组。
 *
 * hidden 只隐藏**已结束**的只读卡片：pending 状态的读取批准（fetch_url）
 * 必须显示 —— 它是逐次批准流程的一环，藏掉它整个生成流程就卡死了。
 *
 * 过滤必须放在 computed 里（而不是在 `cardsFor` 里 filter）：后者每次调用
 * 都会新建数组，破坏传给子组件的引用稳定性，让流式刷新期间历史消息
 * 跟着反复重渲染（见 `cardsByMessage` 的注释）。
 */
const visibleCardsByMessage = computed<Record<string, ToolCard[]>>(() => {
  if (toolCardDisplay.value !== 'hidden') return cardsByMessage.value;

  const map: Record<string, ToolCard[]> = {};
  for (const [messageId, cards] of Object.entries(cardsByMessage.value)) {
    const kept = cards.filter((card) => card.kind === 'write' || card.status === 'pending');
    if (kept.length > 0) map[messageId] = kept;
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
  return visibleCardsByMessage.value[messageId] ?? EMPTY_CARDS;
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
 * 发送消息。
 *
 * @param content 不传时发送输入框草稿；快捷指令（chips）直接传固定文案
 */
async function submit(content?: string): Promise<void> {
  const text = (content ?? draft.value).trim();
  if (!text || ai.streaming) return;

  // 没有会话时先建一个：用户不该为了提问先去点「新建对话」
  if (!ai.activeId) {
    const created = await ai.createSession();
    if (!created) {
      toast.error('创建会话失败');
      return;
    }
  }

  // 只有发送草稿才清空输入框；快捷指令不该动用户正在打的内容
  if (content === undefined) {
    draft.value = '';
    await nextTick(resizeComposer);
  }
  scrollToBottom(true);

  await ai.send(text);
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
 * 从回答正文提取笔记标题：取首个非空行，剥掉 Markdown 标记后截 30 字。
 *
 * @param content 回答的 Markdown 原文
 * @returns 标题（兜底「AI 回答」）
 */
function noteTitleFrom(content: string): string {
  const firstLine = content
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  const plain = (firstLine ?? '')
    .replace(/^#{1,6}\s+/, '') // 标题标记
    .replace(/^[-*+]\s+/, '') // 列表标记
    .replace(/[*_`>]/g, '') // 行内强调与引用
    .trim();
  return plain ? plain.slice(0, 30) : 'AI 回答';
}

/**
 * 把一条 AI 回答保存为笔记（保存后笔记列表刷新并定位到新笔记）。
 *
 * @param content 回答的 Markdown 原文
 */
async function saveAnswerToNote(content: string): Promise<void> {
  try {
    await notes.create({ title: noteTitleFrom(content), contentMd: content });
    toast.success('已保存到笔记');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '保存失败');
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

/**
 * 输入区上方的快捷指令（对应设计稿 chatChips）。
 * 点击直接发送 —— 它们都是「一句话能说清」的常用意图。
 */
const QUICK_CHIPS = [
  { icon: 'todo', label: '总结本周待办' },
  { icon: 'note', label: '根据笔记生成周报' },
  { icon: 'search', label: '找到之前收藏的文章' },
  { icon: 'check', label: '建一个待办' },
] as const;
</script>

<template>
  <div class="ai" :class="{ 'is-history-collapsed': historyCollapsed }">
    <!-- ==================== 会话侧栏 ==================== -->
    <aside class="ai-side wb-glass">
      <div class="ai-side__head">
        <WbButton block @click="ai.createSession()">
          <template #icon><WbIcon name="plus" :size="15" /></template>
          新建对话
        </WbButton>
      </div>

      <div class="ai-side__search">
        <WbInput
          v-model="ai.keyword"
          size="sm"
          placeholder="搜索历史对话…"
          aria-label="搜索历史对话"
        />
      </div>

      <div class="ai-side__list no-scrollbar">
        <template v-for="group in groupedSessions" :key="group.label">
          <div class="ai-side__group">{{ group.label }}</div>

          <div
            v-for="session in group.sessions"
            :key="session.id"
            class="session"
            :class="{ 'is-active': session.id === ai.activeId }"
          >
            <button class="session__main" type="button" @click="ai.selectSession(session.id)">
              <span class="session__ico" aria-hidden="true"><WbIcon name="chat" :size="15" /></span>
              <span class="session__body">
                <span class="session__title">{{ session.title }}</span>
                <span class="session__meta">{{ session.messageCount }} 条消息</span>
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
        </template>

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

      <div class="ai-side__foot">✦ 已连接 笔记 · 待办 · 收藏<br />笔记 RAG 检索即将上线</div>
    </aside>

    <!-- ==================== 对话区 ==================== -->
    <section class="ai-main wb-glass">
      <header class="ai-main__head">
        <span class="ai-main__badge" aria-hidden="true"><WbIcon name="ai" :size="18" /></span>

        <div class="ai-main__heading">
          <div class="ai-main__title truncate">{{ ai.activeSession?.title ?? 'AI 助手' }}</div>
          <div class="ai-main__sub truncate">{{ headerSubtitle }}</div>
        </div>

        <div class="ai-main__tools">
          <!-- 折叠历史列表：紧贴模型切换器左侧，收起后对话区占满整行 -->
          <WbIconButton
            class="ai-main__toggle"
            :icon="historyCollapsed ? 'chevron-right' : 'chevron-left'"
            :label="historyCollapsed ? '展开历史列表' : '折叠历史列表'"
            :tooltip="historyCollapsed ? '展开历史列表' : '折叠历史列表'"
            @click="historyCollapsed = !historyCollapsed"
          />
          <!-- 模型切换：设置里的档案列表；切换立即生效，下一条消息就用新配置 -->
          <span class="ai-main__model">
            <WbSelect
              :model-value="modelSelectValue"
              :options="modelOptions"
              size="sm"
              aria-label="切换模型配置"
              @update:model-value="onModelSelect"
            />
          </span>

          <WbIconButton
            v-if="ai.activeId"
            icon="download"
            size="sm"
            label="导出为 Markdown"
            @click="exportActive"
          />
          <WbIconButton
            v-if="ai.activeId"
            icon="trash"
            size="sm"
            label="删除对话"
            @click.stop="removeSession(ai.activeId, ai.activeSession?.title ?? '')"
          />
        </div>
      </header>

      <!-- 消息区 -->
      <div ref="scrollerRef" class="ai-scroll no-scrollbar" @scroll.passive="onScroll">
        <div v-if="displayMessages.length > 0" class="ai-scroll__inner">
          <ChatMessageBubble
            v-for="message in displayMessages"
            :key="message.id"
            :message="message"
            :streaming="ai.streaming && message.id === ai.streamingId"
            :tools="cardsFor(message.id)"
            :compact-tools="toolCardDisplay === 'compact'"
            :user-name="auth.user?.displayName || auth.user?.username || '本地用户'"
            :user-avatar-text="auth.user?.avatarText"
            :user-avatar-url="avatarSrc ?? undefined"
            @regenerate="regenerate"
            @save-note="saveAnswerToNote"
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

      <!-- 底部：快捷指令 + 输入条 -->
      <footer class="ai-foot">
        <div class="ai-foot__chips">
          <button
            v-for="chip in QUICK_CHIPS"
            :key="chip.label"
            class="chip"
            type="button"
            :disabled="ai.streaming"
            @click="submit(chip.label)"
          >
            <WbIcon :name="chip.icon" :size="13" />
            {{ chip.label }}
          </button>
        </div>

        <div class="composer wb-glass">
          <textarea
            ref="composerRef"
            v-model="draft"
            class="composer__input"
            rows="1"
            placeholder="输入消息，或直接说「帮我创建一个待办…」"
            aria-label="消息内容"
            @keydown="onKeydown"
          />

          <WbTooltip v-if="ai.streaming" content="停止生成">
            <button class="composer__send" type="button" aria-label="停止生成" @click="stop">
              <WbIcon name="stop" :size="17" />
            </button>
          </WbTooltip>
          <WbTooltip v-else content="发送">
            <button
              class="composer__send"
              type="button"
              aria-label="发送"
              :disabled="!draft.trim()"
              @click="submit()"
            >
              <WbIcon name="send" :size="17" />
            </button>
          </WbTooltip>
        </div>
      </footer>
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
/* 对应设计稿 .ai-layout：272px 侧栏 + 自适应对话面板 */
.ai {
  display: grid;
  grid-template-columns: 272px minmax(0, 1fr);
  gap: var(--wb-content-gap);

  /* 固定高度而不是随内容增长：对话区要自己滚，整页不该跟着滚 */
  height: calc(100vh - @topbar-h - @space-4 * 2 - 8px);
  min-height: 520px;

  /*
   * 历史折叠动画：与笔记页同一套节奏 —— 列宽与 gap 一起归零，
   * 对话区平滑占满整行。
   */
  transition:
    grid-template-columns 260ms cubic-bezier(0.4, 0, 0.2, 1),
    gap 260ms cubic-bezier(0.4, 0, 0.2, 1);

  &.is-history-collapsed {
    grid-template-columns: 0px minmax(0, 1fr);
    gap: 0;
  }
}

/* ---- 会话侧栏（.ai-history）---- */
.ai-side {
  display: flex;
  flex-direction: column;
  min-height: 0;

  padding: 16px 12px 12px;
  border-radius: @radius-lg;
  overflow: hidden;

  // 折叠时列宽归零，overflow:hidden 已有；补淡出避免边框残影
  min-width: 0;
  opacity: 1;
  visibility: visible;
  transition:
    opacity 200ms ease,
    visibility 200ms;
}

/* 折叠态：历史侧栏整体退场（is-history-collapsed 挂在 .ai 上） */
.ai.is-history-collapsed .ai-side {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
}

.ai-side__head {
  flex: none;
  padding: 0 2px;
}

.ai-side__search {
  flex: none;
  padding: 12px 2px 0;
}

.ai-side__list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;

  padding: 2px 2px 6px;
  margin-top: 8px;
}

/* 分组标题（今天 / 昨天 / 更早） */
.ai-side__group {
  margin: 12px 8px 6px;

  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.5px;
  color: var(--wb-color-text-3);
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

  border-radius: 14px;

  &:hover {
    background: color-mix(in srgb, var(--wb-color-text-3) 9%, transparent);
  }

  &.is-active {
    background: color-mix(in srgb, var(--wb-color-primary) 12%, transparent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--wb-color-primary) 35%, transparent);
  }
}

.session__main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;

  padding: 9px 10px;
  text-align: left;

  .focus-ring();
}

/* 渐变软底小图标（.hist-ico） */
.session__ico {
  display: grid;
  place-items: center;
  flex: none;

  width: 32px;
  height: 32px;
  border-radius: 11px;

  color: var(--wb-color-primary);
  background: color-mix(in srgb, var(--wb-color-primary) 12%, transparent);
}

.session__body {
  flex: 1;
  min-width: 0;
}

.session__title {
  display: block;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--wb-color-text-1);

  .truncate();
}

.session__meta {
  display: block;
  margin-top: 1px;
  font-size: 11px;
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

/* 底部连接提示卡（.hist-foot） */
.ai-side__foot {
  flex: none;
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 14px;

  font-size: 11.5px;
  line-height: 1.6;
  color: var(--wb-color-text-2);

  background: color-mix(in srgb, var(--wb-color-primary) 8%, transparent);
  border: 1px dashed color-mix(in srgb, var(--wb-color-primary) 30%, transparent);
}

/* ---- 对话面板（.chat-panel）---- */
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
  gap: 12px;

  flex: none;
  padding: 13px 18px;
  border-bottom: 1px solid var(--wb-glass-border-soft);
}

/* 渐变徽标（38px，对应设计稿 chat-panel-head 的 hist-ico） */
.ai-main__badge {
  display: grid;
  place-items: center;
  flex: none;

  width: 38px;
  height: 38px;
  border-radius: 13px;

  color: var(--wb-color-on-primary);
  background: var(--wb-gradient);
}

.ai-main__heading {
  flex: 1;
  min-width: 0;
}

.ai-main__title {
  font-size: 14.5px;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.ai-main__sub {
  margin-top: 1px;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.ai-main__tools {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

/*
 * 模型切换器固定宽度，避免被标题挤压。
 * 必须是块级：`<span>` 默认 inline，inline 元素的 width 会被忽略，
 * 选择器就会按内容撑宽、盖住右边的导出/删除按钮（模型名一长必现）。
 */
.ai-main__model {
  display: block;
  flex: none;
  width: 200px;
  min-width: 0;
}

/* 消息区：通栏铺满 + 隐藏滚动条（.chat-list） */
.ai-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: none;

  padding: 20px 22px;

  &::-webkit-scrollbar {
    display: none;
  }
}

.ai-scroll__inner {
  max-width: 860px;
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

  flex: none;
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

/* ---- 底部（.chat-panel-foot）：快捷指令 + 输入条 ---- */
.ai-foot {
  flex: none;
  padding: 12px 18px 16px;
  border-top: 1px solid var(--wb-glass-border-soft);
}

.ai-foot__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;

  height: 32px;
  padding: 0 14px;
  border-radius: @radius-pill;

  font-size: 12.5px;
  color: var(--wb-color-text-2);

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border-soft);

  transition: all 0.2s;

  .focus-ring();

  &:hover:not(:disabled) {
    color: var(--wb-color-primary);
    border-color: color-mix(in srgb, var(--wb-color-primary) 45%, transparent);
    transform: translateY(-1px);
  }

  &:disabled {
    opacity: 0.55;
    cursor: default;
  }
}

/* 输入条（.chat-input-bar）：玻璃胶囊容器 + 右侧渐变发送钮 */
.composer {
  display: flex;
  align-items: flex-end;
  gap: 10px;

  padding: 10px 10px 10px 16px;
  border-radius: 20px;
  border: 1px solid var(--wb-glass-border-soft);
}

.composer__input {
  flex: 1;
  min-width: 0;
  max-height: 140px;
  padding: 8px 0;

  resize: none;
  border: none;
  outline: none;
  background: none;

  font-family: var(--wb-font-family);
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--wb-color-text-1);

  &::placeholder {
    color: var(--wb-color-text-3);
  }
}

/* 渐变发送 / 停止钮（.send-btn） */
.composer__send {
  display: grid;
  place-items: center;
  flex: none;

  width: 42px;
  height: 42px;
  border-radius: 15px;

  color: var(--wb-color-on-primary);
  background: var(--wb-gradient);

  box-shadow:
    0 4px 12px color-mix(in srgb, var(--wb-color-primary) 35%, transparent),
    inset 0 1px 0 rgba(255, 255, 255, 0.35);

  transition:
    transform 0.2s,
    filter 0.2s;

  .focus-ring();

  &:hover:not(:disabled) {
    filter: brightness(1.08);
    transform: translateY(-1px);
  }

  &:active:not(:disabled) {
    transform: scale(0.94);
  }

  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
}

/* ---- 窄屏 ---- */
.only-bp(lg, {
  .ai {
    grid-template-columns: minmax(0, 1fr);
    height: auto;
  }

  /* 窄屏本就单列堆叠，折叠无意义：强制恢复可见 */
  .ai.is-history-collapsed {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--wb-content-gap);
  }

  .ai.is-history-collapsed .ai-side {
    opacity: 1;
    visibility: visible;
    pointer-events: auto;
  }

  .ai-side {
    max-height: 320px;
  }

  .ai-main {
    height: calc(100vh - @topbar-h - 360px);
    min-height: 360px;
  }

  .ai-main__model {
    display: none;
  }

  /* 窄屏单列堆叠，折叠已强制失效：按钮一并隐藏，避免点了没反应 */
  .ai-main__toggle {
    display: none;
  }
});
</style>
