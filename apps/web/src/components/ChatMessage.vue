<script setup lang="ts">
import { computed, ref } from 'vue';
import { formatClock } from '@workbench/core';
import type { ChatMessage } from '@workbench/shared';
import { WbAvatar, WbIcon } from '@workbench/ui';
import { renderMarkdown } from '../lib/markdown';
import { useCodeCopy } from '../lib/useCodeCopy';
import type { ToolCard } from '../stores/ai';
import ToolConfirmCard from './ToolConfirmCard.vue';

/**
 * 一条对话消息。
 *
 * ## 为什么单独一个组件（而不是在列表里直接渲染）
 *
 * 流式生成时，正文每 90ms 刷新一次。若在父组件的模板里对**每条**消息
 * 调 `renderMarkdown()`，那么每次刷新都会把整个会话的历史消息
 * 全部重新解析一遍 —— 一段长对话加上长回复，主线程会被占满、
 * 输入框卡到没法打字。
 *
 * 拆成组件后，只要父组件传进来的 `message` **对象引用没变**，
 * Vue 就不会更新这个子组件，`html` 这个 computed 也就不会重算。
 * 父组件因此刻意只为「正在生成的那条」创建新对象，
 * 其余消息一律原样传递（见 AiView 的 `displayMessages`）。
 *
 * 这是「用引用稳定性换渲染性能」的常规做法，但很容易在重构时被"顺手写简洁"改掉 ——
 * 改掉之后功能完全正常，只是长对话会越来越卡，而且没人会把它和渲染联系起来。
 */
const props = defineProps<{
  message: ChatMessage;
  /** 是否正在生成（显示光标动画、隐藏时间戳） */
  streaming?: boolean;
  /**
   * 这条消息下的工具调用卡片。
   *
   * ⚠️ 父组件必须传**引用稳定**的数组（同一份数据不要每次渲染都新建数组），
   * 否则这个子组件会跟着流式刷新反复重渲染 ——
   * 那正是「拆组件缓存 Markdown 解析」想避免的事。
   */
  tools?: ToolCard[];
  /**
   * 工具卡片是否折叠成一行摘要。
   *
   * 来自设置 › AI 助手 › 工具调用卡片 =「折叠为一行」；
   * 「隐藏只读记录」在父层（AiView 的 visibleCardsByMessage）过滤，不会传到这里。
   */
  compactTools?: boolean;
  /**
   * 当前用户昵称：不直接显示在消息里（对话中隐藏昵称），
   * 仅作为头像兜底字符（无 avatarText 时取首字）
   */
  userName?: string;
  /** 图片头像地址（设置里上传的）；null/未传时回退到字符头像 */
  userAvatarUrl?: string | null;
  /** 字符头像（设置里配置的单字符）；与顶栏用户区同一数据源 */
  userAvatarText?: string | null;
}>();

defineEmits<{
  /** 点击「重新生成」 */
  regenerate: [];
  /** 把这条回答保存为笔记（携带 Markdown 原文） */
  saveNote: [content: string];
  /** 批准写操作 */
  confirmTool: [id: string];
  /** 拒绝写操作 */
  rejectTool: [id: string];
  /** 撤销写操作 */
  undoTool: [id: string];
}>();

/** 渲染后的 HTML（配置来自 lib/markdown.ts，html 解析已关闭） */
const html = computed(() => renderMarkdown(props.message.content));

/** 消息气泡容器：代码块复制按钮的事件委托挂在这（见 lib/useCodeCopy.ts） */
const mdRef = ref<HTMLElement | null>(null);
useCodeCopy(mdRef);

/** 推理过程是否展开（默认折叠：它是模型的草稿，多数时候不需要看） */
const reasoningOpen = ref(false);

/** 是否为用户发出的消息 */
const isUser = computed(() => props.message.role === 'user');

/** 状态标签 */
const statusLabel = computed(() => {
  if (props.streaming) return '';
  if (props.message.status === 'aborted') return '已中断';
  if (props.message.status === 'error') return '生成失败';
  return '';
});

/** 用量摘要 */
const usageText = computed(() => {
  const { promptTokens, completionTokens } = props.message;
  if (promptTokens === null && completionTokens === null) return '';
  return `${promptTokens ?? 0} → ${completionTokens ?? 0} tokens`;
});
</script>

<template>
  <div class="msg" :class="{ 'msg--user': isUser }">
    <!-- 用户：头像（图片头像优先，回退字符/昵称首字），对话中不显示昵称；AI：✦ 图标 -->
    <WbAvatar
      v-if="isUser"
      class="msg__avatar-user"
      :text="props.userAvatarText || props.userName || '我'"
      :src="props.userAvatarUrl ?? undefined"
      :label="props.userName || '我'"
      size="sm"
    />
    <div v-else class="msg__avatar" aria-hidden="true">
      <WbIcon name="ai" :size="15" />
    </div>

    <div class="msg__body">
      <!-- 推理过程：默认折叠 -->
      <div v-if="message.reasoning" class="reasoning">
        <button class="reasoning__toggle" type="button" @click="reasoningOpen = !reasoningOpen">
          <WbIcon :name="reasoningOpen ? 'minus' : 'plus'" :size="12" />
          思考过程
        </button>
        <pre v-if="reasoningOpen" class="reasoning__text">{{ message.reasoning }}</pre>
      </div>

      <div class="msg__bubble">
        <!-- 用户消息按纯文本渲染：用户输入的 Markdown 不该被当作文档排版 -->
        <p v-if="isUser" class="msg__plain">{{ message.content }}</p>

        <!--
          助手消息渲染 Markdown。这里必须用 v-html，因此渲染配置
          必须保持 html: false（见 lib/markdown.ts）——
          模型输出是可以被第三方内容诱导的，不能当可信内容处理。
        -->
        <!-- eslint-disable-next-line vue/no-v-html -- 渲染配置来自 lib/markdown.ts，已关闭 html 解析 -->
        <div v-else ref="mdRef" class="msg__md" v-html="html" />

        <span v-if="streaming" class="caret" aria-hidden="true" />
        <!-- 时间戳在气泡内（对应设计稿 b-time）；流式中还没有可靠时间 -->
        <span v-if="!streaming" class="msg__btime">{{ formatClock(message.createdAt) }}</span>
      </div>

      <!-- 写操作确认卡片：跟在正文之后，属于同一条消息 -->
      <ToolConfirmCard
        v-for="card in tools ?? []"
        :key="card.id"
        :card="card"
        :compact="compactTools"
        @confirm="$emit('confirmTool', $event)"
        @reject="$emit('rejectTool', $event)"
        @undo="$emit('undoTool', $event)"
      />

      <div class="msg__meta">
        <span v-if="statusLabel" class="msg__status">{{ statusLabel }}</span>
        <span v-if="usageText" class="msg__usage">{{ usageText }}</span>

        <!--
          有工具卡片时不提供「重新生成」：重生成会丢掉这条消息上的
          待确认操作，用户刚决定好的东西会凭空消失。
        -->
        <button
          v-if="
            !isUser && !streaming && message.status !== 'streaming' && !(tools && tools.length > 0)
          "
          class="msg__retry"
          type="button"
          @click="$emit('regenerate')"
        >
          <WbIcon name="refresh" :size="12" />
          重新生成
        </button>

        <!-- 存为笔记：AI 回答（含中断的部分回答）只要有内容就可保存 -->
        <button
          v-if="!isUser && !streaming && message.content.trim()"
          class="msg__save"
          type="button"
          @click="$emit('saveNote', message.content)"
        >
          <WbIcon name="note-text" :size="12" />
          存为笔记
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped lang="less">
.msg {
  display: flex;
  gap: 10px;

  & + & {
    margin-top: @space-4;
  }
}

.msg__avatar {
  display: grid;
  place-items: center;
  flex: none;

  width: 28px;
  height: 28px;
  margin-top: 2px;
  border-radius: 50%;

  color: var(--wb-color-on-primary);
  background: var(--wb-gradient);
}

.msg__body {
  flex: 1;
  min-width: 0;
}

/* 气泡（对应设计稿 .bubble）：AI 玻璃底、用户渐变底。四角统一 20px ——
   设计稿原本有「尖角指向说话者」的 8px 变角，视觉上被误读为渲染 bug，已按需求抹平 */
.msg__bubble {
  position: relative;

  padding: 10px 14px;
  border-radius: 20px;

  font-size: 13px;
  line-height: 1.75;
  color: var(--wb-color-text-1);

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border-soft);

  /* 用户消息靠右变色，一眼区分「谁说的」 */
  .msg--user & {
    color: var(--wb-color-on-primary);
    background: var(--wb-gradient);
    border: none;

    box-shadow: 0 6px 18px color-mix(in srgb, var(--wb-color-primary) 38%, transparent);
  }
}

/* 用户字母头像：WbAvatar 自带渐变底与圆形，这里只管与气泡顶对齐 */
.msg__avatar-user {
  flex: none;
  margin-top: 2px;
}

/* 气泡内时间戳（.b-time） */
.msg__btime {
  display: block;
  margin-top: 6px;

  font-size: 10.5px;
  opacity: 0.55;
}

.msg--user {
  flex-direction: row-reverse;

  .msg__meta {
    justify-content: flex-start;
  }
}

.msg__plain {
  white-space: pre-wrap;
  word-break: break-word;
}

/* ---- Markdown 内容 ---- */
.msg__md {
  word-break: break-word;

  :deep(> :first-child) {
    margin-top: 0;
  }

  :deep(> :last-child) {
    margin-bottom: 0;
  }

  :deep(p) {
    margin: 0 0 8px;
  }

  :deep(h1),
  :deep(h2),
  :deep(h3) {
    margin: 14px 0 6px;
    font-size: 14px;
    font-weight: 600;
  }

  :deep(ul),
  :deep(ol) {
    margin: 6px 0;
    padding-left: 20px;
  }

  :deep(li) {
    margin: 3px 0;
  }

  :deep(code) {
    padding: 1.5px 5px;
    border-radius: 5px;
    font-size: 12px;
    background: color-mix(in srgb, var(--wb-color-text-3) 16%, transparent);
  }

  :deep(pre) {
    margin: 8px 0;
    padding: 10px 12px;
    border-radius: @radius-md;
    overflow-x: auto;

    /* 与笔记预览 / 设计稿同一套深底：代码区与正文材质分离，
       且全局 hljs token 配色（packages/ui/styles/highlight.less）按深底调校，
       两处 Markdown 的代码块必须保持同一底色，配色才只有一份 */
    color: #dbe4ff;
    background: rgba(23, 28, 46, 0.88);

    code {
      padding: 0;
      background: none;
      color: inherit;
    }
  }

  :deep(blockquote) {
    margin: 8px 0;
    padding-left: 10px;
    border-left: 2px solid color-mix(in srgb, var(--wb-color-primary) 50%, transparent);
    color: var(--wb-color-text-2);
  }

  :deep(a) {
    color: var(--wb-color-primary);
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  :deep(table) {
    width: 100%;
    margin: 8px 0;
    border-collapse: collapse;
    font-size: 12.5px;
  }

  :deep(th),
  :deep(td) {
    padding: 5px 8px;
    border: 1px solid var(--wb-glass-border-soft);
    text-align: left;
  }

  :deep(img) {
    max-width: 100%;
    border-radius: @radius-md;
  }
}

/* 流式光标 */
.caret {
  display: inline-block;

  width: 7px;
  height: 14px;
  margin-left: 2px;
  vertical-align: text-bottom;

  background: var(--wb-color-primary);
  animation: blink 1s steps(2, start) infinite;
}

@keyframes blink {
  to {
    visibility: hidden;
  }
}

/* ---- 推理过程 ---- */
.reasoning {
  margin-bottom: 6px;
}

.reasoning__toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;

  font-size: 11.5px;
  color: var(--wb-color-text-3);

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-2);
  }
}

.reasoning__text {
  margin-top: 6px;
  padding: 8px 11px;
  border-radius: @radius-md;

  font-size: 11.5px;
  line-height: 1.7;
  color: var(--wb-color-text-3);
  white-space: pre-wrap;

  background: color-mix(in srgb, var(--wb-color-text-3) 8%, transparent);
  border-left: 2px solid var(--wb-glass-border-soft);
}

/* ---- 底部信息 ---- */
.msg__meta {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 5px;
  min-height: 16px;

  font-size: 11px;
  color: var(--wb-color-text-3);
}

.msg__status {
  color: var(--wb-color-warning);
}

.msg__usage {
  font-variant-numeric: tabular-nums;
}

.msg__retry,
.msg__save {
  display: inline-flex;
  align-items: center;
  gap: 4px;

  color: var(--wb-color-text-3);

  .focus-ring();

  &:hover {
    color: var(--wb-color-primary);
  }
}
</style>
