<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { WbButton, WbIcon } from '@workbench/ui';
import type { ToolCard } from '../stores/ai';

/**
 * 写操作确认卡片。
 *
 * ## 它是「二次确认」这条防线的**界面那一半**
 *
 * 后端保证「没有确认就绝不执行」，而这里保证**用户确实看到了他确认的是什么**。
 * 两者缺一不可：后端再严，只要界面把卡片做得让人不看内容就点确认，
 * 防线在实际上就没起作用。因此这张卡片：
 *
 * - 显示**服务端给的**影响范围摘要（不是前端自己拼的）；
 * - 参数完整可查（折叠而不是隐藏：需要时能核对，平时不占地方）；
 * - 「确认」是可撤销的次要按钮样式，不诱导点击。
 */

const props = defineProps<{
  card: ToolCard;
  /**
   * 是否以紧凑模式展示（设置 › AI 助手 › 工具调用卡片 =「折叠为一行」）。
   *
   * 只把**已结束**的卡片折叠成一行摘要，点击展开完整内容；
   * 待确认（pending）的卡片永远完整展示 —— 需要用户决策的东西不能被折叠掉，
   * 否则「二次确认」就退化成了盲签。
   */
  compact?: boolean;
}>();

const emit = defineEmits<{
  /** 用户批准 */
  confirm: [id: string];
  /** 用户拒绝 */
  reject: [id: string];
  /** 用户撤销 */
  undo: [id: string];
}>();

/** 参数是否展开 */
const argsOpen = ref(false);

/** 紧凑模式下完整卡片是否展开（false 时显示一行摘要） */
const compactExpanded = ref(false);

/**
 * 紧凑模式当前是否渲染为一行摘要。
 *
 * 待确认卡片不折叠：它是「这里需要你决定」的提示，折成一行等于弱化到看不见。
 */
const compactRowVisible = computed(
  () => props.compact && !compactExpanded.value && props.card.status !== 'pending',
);

/** 一行摘要的正文：优先执行结果（如「找到 0 篇笔记」），还没有结果时用影响范围摘要 */
const rowText = computed(() => props.card.result || props.card.summary);

/** 撤销窗口：文档规定 10 秒（界面侧的可用性设计，见服务端注释） */
const UNDO_WINDOW_MS = 10_000;

/** 执行完成的时间点（用于计算撤销剩余时间） */
const executedAt = ref<number | null>(null);

/** 当前时间（驱动倒计时显示） */
const now = ref(Date.now());

let ticker: number | null = null;

/**
 * 停止倒计时。
 */
function stopTicker(): void {
  if (ticker !== null) {
    window.clearInterval(ticker);
    ticker = null;
  }
}

/*
 * ⚠️ 计时器与时间戳的维护必须放在 watch 里，**不能放进 computed**。
 *
 * computed 要求是纯函数：Vue 只会在有人读它的时候才求值，
 * 因此「在 computed 里启动定时器」的时机完全不可控 ——
 * 卡片没被渲染就不会启动，而一旦渲染又可能在一次求值里
 * 反复改动依赖它的状态（`no-side-effects-in-computed-properties`
 * 拦下的正是这个）。这类问题表现为计时器时好时坏，极难复现。
 */
watch(
  () => [props.card.status, props.card.undoable] as const,
  ([status, undoable]) => {
    if (status !== 'executed' || !undoable) {
      stopTicker();
      return;
    }

    executedAt.value = Date.now();
    now.value = executedAt.value;

    if (ticker !== null) return;

    ticker = window.setInterval(() => {
      now.value = Date.now();

      // 窗口结束就自己停掉，不留一个每 500ms 空转的定时器
      if (executedAt.value !== null && now.value - executedAt.value >= UNDO_WINDOW_MS) {
        stopTicker();
      }
    }, 500);
  },
  { immediate: true },
);

onUnmounted(stopTicker);

/** 是否还在可撤销窗口内（纯计算，无副作用） */
const canUndo = computed(() => {
  if (props.card.status !== 'executed' || !props.card.undoable) return false;
  // 还没记录时间点（watch 尚未跑）时按可撤销处理：宁可多给一次机会，
  // 也不要因为一次时序差让用户失去撤销入口
  if (executedAt.value === null) return true;

  return now.value - executedAt.value < UNDO_WINDOW_MS;
});

/** 剩余秒数 */
const undoSecondsLeft = computed(() =>
  executedAt.value === null
    ? 0
    : Math.max(0, Math.ceil((UNDO_WINDOW_MS - (now.value - executedAt.value)) / 1000)),
);

/** 是否为写操作 */
const isWrite = computed(() => props.card.kind === 'write');

/**
 * 是否为待决定状态。
 *
 * 读操作也可能是待决定：读取外部网页**每次都**要用户批准
 * （理由见 tools.ts 里 `needsApproval` 的说明 —— 它是一条数据外泄通道）。
 */
const isPending = computed(() => props.card.status === 'pending');

/**
 * 待批准的外部地址。
 *
 * 只读的批准类操作会在参数里带 `url`。它需要在点「允许」之前
 * **不折叠地**显示出来 —— 让用户展开才看得到，等于让他盲签。
 */
const targetUrl = computed(() => {
  const value = props.card.arguments.url;
  return typeof value === 'string' ? value : '';
});
/** 是否正在执行 */
const isRunning = computed(() => props.card.status === 'running');

/** 状态徽章文案 */
const statusLabel = computed(() => {
  // 同样是 running / executed，读与写的说法完全不同
  const read = props.card.kind === 'read';

  switch (props.card.status) {
    case 'pending':
      return '等待确认';
    case 'running':
      return read ? '读取中' : '执行中';
    case 'executed':
      return read ? '已读取' : '已执行';
    case 'rejected':
      return '已取消';
    case 'undone':
      return '已撤销';
    case 'stale':
      return '已被处理';
    default:
      return read ? '读取失败' : '执行失败';
  }
});

/**
 * 工具名 → 中文标签。
 *
 * 与 store 里那份保持一致；这里再存一份是为了让组件独立可读
 * （卡片是唯一展示工具名的地方）。
 */
const TOOL_LABELS: Record<string, string> = {
  search_all: '全库检索',
  search_notes: '搜索笔记',
  get_note: '读取笔记',
  list_todos: '查看待办',
  get_stats: '查看统计',
  list_bookmarks: '查看收藏',
  list_bookmark_categories: '查看收藏分类',
  fetch_url: '读取网页',
  create_todo: '创建待办',
  update_todo: '修改待办',
  complete_todo: '标记待办完成',
  create_note: '创建笔记',
  append_note: '追加笔记内容',
  create_bookmark: '新建收藏',
  save_memory: '保存记忆',
  delete_memory: '删除记忆',
};

/** 展示用的工具名 */
const toolLabel = computed(() => TOOL_LABELS[props.card.name] ?? props.card.name);

/** 参数 JSON（折叠区内容） */
const argsJson = computed(() => JSON.stringify(props.card.arguments, null, 2));
</script>

<template>
  <!--
    紧凑模式的一行摘要：整行可点，展开下面的完整卡片。
    只覆盖已结束的卡片；待确认的始终走完整结构（见 compactRowVisible 的注释）。
  -->
  <button
    v-if="compactRowVisible"
    class="tool-card tool-card--row"
    :class="[`is-${card.status}`, { 'is-read': card.kind === 'read' }]"
    type="button"
    @click="compactExpanded = true"
  >
    <WbIcon :name="card.kind === 'read' ? 'eye' : 'check'" :size="13" />
    <span class="tool-card__row-name">{{ toolLabel }}</span>
    <span class="tool-card__row-text">{{ rowText }}</span>
    <span class="tool-card__badge">{{ statusLabel }}</span>
  </button>

  <div v-else class="tool-card" :class="[`is-${card.status}`, { 'is-read': card.kind === 'read' }]">
    <header class="tool-card__head">
      <WbIcon :name="isPending ? 'alert' : card.kind === 'read' ? 'eye' : 'check'" :size="14" />
      <span class="tool-card__name">{{ toolLabel }}</span>
      <span class="tool-card__badge">{{ statusLabel }}</span>
      <!-- 紧凑模式展开后给一个收起入口，不然只能靠刷新页面回到一行 -->
      <button
        v-if="compact"
        class="tool-card__collapse"
        type="button"
        @click="compactExpanded = false"
      >
        收起
      </button>
    </header>

    <!-- 影响范围：服务端用**已校验的参数**生成，与实际执行的一致 -->
    <p class="tool-card__summary">{{ card.summary }}</p>

    <!--
      待批准时把完整地址**不折叠地**展示：用户要判断的正是
      「为什么它要去这个站」，让展开才看得到就等于让他盲签。
      已完成之后收起来（此时域名已经在摘要里了）。
    -->
    <pre v-if="targetUrl && isPending" class="tool-card__url">{{ targetUrl }}</pre>

    <button class="tool-card__toggle" type="button" @click="argsOpen = !argsOpen">
      <WbIcon :name="argsOpen ? 'minus' : 'plus'" :size="11" />
      {{ argsOpen ? '收起参数' : '查看参数' }}
    </button>

    <pre v-if="argsOpen" class="tool-card__args">{{ argsJson }}</pre>

    <!-- 结果 -->
    <p v-if="card.result && !isPending" class="tool-card__result">{{ card.result }}</p>

    <!-- 操作 -->
    <div v-if="isPending || isRunning || canUndo" class="tool-card__actions">
      <template v-if="isPending">
        <WbButton size="sm" variant="ghost" @click="emit('reject', card.id)">
          {{ isWrite ? '取消' : '不允许' }}
        </WbButton>
        <WbButton size="sm" @click="emit('confirm', card.id)">
          {{ isWrite ? '确认执行' : '允许读取' }}
        </WbButton>
      </template>

      <span v-else-if="isRunning" class="tool-card__hint">正在执行…</span>

      <WbButton v-else size="sm" variant="glass" @click="emit('undo', card.id)">
        撤销（{{ undoSecondsLeft }}s）
      </WbButton>
    </div>

    <p v-if="card.status === 'pending'" class="tool-card__hint">确认之前不会有任何改动。</p>
  </div>
</template>

<style scoped lang="less">
.tool-card {
  margin-top: 8px;
  padding: 11px 13px;
  border-radius: @radius-lg;

  border: 1px solid var(--wb-glass-border-soft);
  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));

  /* 待确认时用暖色边框提示「这里需要你决定」 */
  &.is-pending {
    border-color: color-mix(in srgb, var(--wb-color-warning) 45%, transparent);
  }

  /* 读取记录弱化一点：它是「说明来源」，不是需要你操作的东西 */
  &.is-read {
    border-color: var(--wb-glass-border-soft);
    background: color-mix(in srgb, var(--wb-color-text-3) 6%, transparent);
  }

  &.is-executed {
    border-color: color-mix(
      in srgb,
      var(--wb-color-success, var(--wb-color-primary)) 40%,
      transparent
    );
  }
}

.tool-card__head {
  display: flex;
  align-items: center;
  gap: 7px;

  font-size: 12.5px;
  font-weight: 600;
  color: var(--wb-color-text-1);
}

.tool-card__badge {
  margin-left: auto;
  padding: 1.5px 7px;
  border-radius: @radius-pill;

  font-size: 10.5px;
  font-weight: 400;
  color: var(--wb-color-text-3);

  background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
}

.tool-card__summary {
  margin-top: 6px;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--wb-color-text-2);
  word-break: break-word;
}

.tool-card__toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-top: 6px;

  font-size: 11px;
  color: var(--wb-color-text-3);

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-2);
  }
}

.tool-card__args {
  max-height: 180px;
  margin-top: 6px;
  padding: 8px 10px;
  border-radius: @radius-md;
  overflow: auto;

  font-size: 11px;
  line-height: 1.6;
  color: var(--wb-color-text-2);
  white-space: pre-wrap;
  word-break: break-all;

  background: color-mix(in srgb, var(--wb-color-text-3) 9%, transparent);
}

.tool-card__url {
  max-height: 96px;
  margin-top: 7px;
  padding: 8px 10px;
  border-radius: @radius-md;
  overflow: auto;

  font-size: 11.5px;
  line-height: 1.6;
  color: var(--wb-color-text-1);
  white-space: pre-wrap;
  word-break: break-all;

  background: color-mix(in srgb, var(--wb-color-text-3) 9%, transparent);
}

.tool-card__result {
  margin-top: 7px;
  font-size: 12px;
  color: var(--wb-color-text-2);
}

.tool-card__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: @space-2;
  margin-top: 9px;
}

.tool-card__hint {
  margin-top: 6px;
  font-size: 11px;
  color: var(--wb-color-text-3);
}

/* ---- 紧凑模式：一行摘要 ---- */

/* 继承 .tool-card 的圆角/边框/玻璃底，这里只做「压扁成一行」与 button 重置 */
.tool-card--row {
  display: flex;
  align-items: center;
  gap: 7px;

  width: 100%;
  padding: 7px 11px;

  font-family: inherit;
  font-size: 12px;
  text-align: left;
  color: var(--wb-color-text-2);
  cursor: pointer;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }
}

.tool-card__row-name {
  flex: none;

  font-weight: 600;
  color: var(--wb-color-text-1);
}

/* 结果/摘要过长时省略号收尾，一行的高度不能被内容撑开 */
.tool-card__row-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;

  white-space: nowrap;
  text-overflow: ellipsis;
}

.tool-card__collapse {
  padding: 2px 6px;
  border-radius: @radius-sm;

  font-size: 11px;
  font-weight: 400;
  color: var(--wb-color-text-3);
  cursor: pointer;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-2);
  }
}
</style>
