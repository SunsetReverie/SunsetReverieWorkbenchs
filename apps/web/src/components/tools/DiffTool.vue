<script setup lang="ts">
import { computed, ref } from 'vue';
import { diffLines } from 'diff';
import { WbButton, WbTextarea } from '@workbench/ui';
import ToolPanel from './ToolPanel.vue';

/**
 * 文本 Diff 对比。
 *
 * ## 为什么在这里调库，而不是把逻辑放进 core
 *
 * `packages/core` 至今零第三方依赖（服务端也在用它），
 * 引入 `diff` 会让 core 多出一份运行时依赖。逐行差异是纯展示需求，
 * 因此只在组件里调用 —— 与「纯口径必须放 core」的原则并不冲突。
 *
 * ## 大段未变的行为什么要折叠
 *
 * 两份 300 行的文件只改了 3 行时，全部平铺会让人滚上半天才能找到
 * 那 3 行 —— 折叠成「省略 N 行未变更」，差异才是主角。
 */

/** 一行 diff（gap 是折叠提示，不对应具体行） */
interface DiffRow {
  type: 'add' | 'del' | 'same' | 'gap';
  text: string;
  /** 原文本行号（新增行为 null） */
  beforeNo: number | null;
  /** 新文本行号（删除行为 null） */
  afterNo: number | null;
}

/** 折叠时保留的上下文行数（首尾各留这么多） */
const KEEP = 3;

/** 连续相同行超过这个数才折叠（不然小文件里全是省略提示） */
const FOLD_THRESHOLD = 8;

const before = ref('');
const after = ref('');

const hasInput = computed(() => before.value.length > 0 || after.value.length > 0);

/**
 * 逐行差异（含两侧行号）。
 *
 * `diffLines` 返回的是「块」：一个块可能是新增的多行、删除的多行
 * 或未变的多行，因此这里要按行拆开并各自推进行号。
 */
const rows = computed<DiffRow[]>(() => {
  if (!hasInput.value) return [];

  const result: DiffRow[] = [];
  let beforeNo = 1;
  let afterNo = 1;

  for (const change of diffLines(before.value, after.value)) {
    const lines = change.value.split('\n');
    // 块以换行结尾时会多出一个空串，它不代表真实的一行
    if (lines[lines.length - 1] === '') lines.pop();

    for (const text of lines) {
      if (change.added) {
        result.push({ type: 'add', text, beforeNo: null, afterNo: afterNo++ });
      } else if (change.removed) {
        result.push({ type: 'del', text, beforeNo: beforeNo++, afterNo: null });
      } else {
        result.push({ type: 'same', text, beforeNo: beforeNo++, afterNo: afterNo++ });
      }
    }
  }

  return result;
});

/** 折叠后的渲染行 */
const displayRows = computed<DiffRow[]>(() => {
  const out: DiffRow[] = [];
  let index = 0;

  while (index < rows.value.length) {
    const row = rows.value[index];
    if (!row || row.type !== 'same') {
      if (row) out.push(row);
      index += 1;
      continue;
    }

    let end = index;
    while (end < rows.value.length && rows.value[end]?.type === 'same') end += 1;

    const count = end - index;
    if (count > FOLD_THRESHOLD) {
      out.push(...rows.value.slice(index, index + KEEP));
      out.push({
        type: 'gap',
        text: `省略 ${count - KEEP * 2} 行未变更`,
        beforeNo: null,
        afterNo: null,
      });
      out.push(...rows.value.slice(end - KEEP, end));
    } else {
      out.push(...rows.value.slice(index, end));
    }

    index = end;
  }

  return out;
});

/** 新增 / 删除的行数 */
const stats = computed(() => ({
  added: rows.value.filter((row) => row.type === 'add').length,
  removed: rows.value.filter((row) => row.type === 'del').length,
}));

/** 内容完全一致（有输入但没有任何增删） */
const identical = computed(
  () => hasInput.value && stats.value.added === 0 && stats.value.removed === 0,
);

/** 左右对调 */
function swap(): void {
  const temp = before.value;
  before.value = after.value;
  after.value = temp;
}

/** 清空两侧 */
function clearAll(): void {
  before.value = '';
  after.value = '';
}

/** 载入示例：一眼能看出增删与折叠三种形态 */
function loadSample(): void {
  before.value = [
    '# 发布清单',
    '',
    '- 跑单测',
    '- 更新 CHANGELOG',
    '- 打 tag',
    '',
    '/* 下面的行都不变，用来演示折叠 */',
    'build();',
    'preview();',
    'upload();',
    'notify();',
    'archive();',
    'cleanup();',
  ].join('\n');

  after.value = [
    '# 发布清单',
    '',
    '- 跑单测（含端到端）',
    '- 更新 CHANGELOG',
    '- 打 tag',
    '- 通知群组',
    '',
    '/* 下面的行都不变，用来演示折叠 */',
    'build();',
    'preview();',
    'upload();',
    'notify();',
    'archive();',
    'cleanup();',
  ].join('\n');
}
</script>

<template>
  <ToolPanel title="文本 Diff 对比" desc="逐行差异高亮 · 自动折叠未变行" icon="code">
    <template #actions>
      <WbButton size="sm" variant="ghost" @click="loadSample">示例</WbButton>
      <WbButton size="sm" variant="ghost" :disabled="!hasInput" @click="swap">交换</WbButton>
      <WbButton size="sm" variant="ghost" :disabled="!hasInput" @click="clearAll">清空</WbButton>
    </template>

    <div class="diff__inputs">
      <div class="diff__field">
        <span class="diff__label">原文本</span>
        <WbTextarea
          v-model="before"
          :rows="6"
          :resizable="false"
          placeholder="粘贴原始文本…"
          aria-label="原文本"
        />
      </div>

      <div class="diff__field">
        <span class="diff__label">新文本</span>
        <WbTextarea
          v-model="after"
          :rows="6"
          :resizable="false"
          placeholder="粘贴修改后的文本…"
          aria-label="新文本"
        />
      </div>
    </div>

    <template v-if="hasInput">
      <div class="diff__summary">
        <span class="diff__badge is-add">+{{ stats.added }}</span>
        <span class="diff__badge is-del">-{{ stats.removed }}</span>
        <span v-if="identical" class="diff__identical">两侧内容一致</span>
      </div>

      <ul class="diff__rows">
        <li
          v-for="(row, index) in displayRows"
          :key="index"
          class="diff__row"
          :class="`is-${row.type}`"
        >
          <!-- gap 行不占行号列，直接整行显示提示 -->
          <template v-if="row.type === 'gap'">
            <span class="diff__gap">{{ row.text }}</span>
          </template>

          <template v-else>
            <span class="diff__no">{{ row.afterNo ?? row.beforeNo }}</span>
            <span class="diff__sign">{{
              row.type === 'add' ? '+' : row.type === 'del' ? '-' : ' '
            }}</span>
            <span class="diff__text">{{ row.text }}</span>
          </template>
        </li>
      </ul>
    </template>

    <p v-else class="diff__empty">两侧填入文本后，这里会逐行列出差异。</p>
  </ToolPanel>
</template>

<style scoped lang="less">
.diff__inputs {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: @space-3;
}

.bp-md({
  .diff__inputs {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
});

.diff__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.diff__label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--wb-color-text-3);
}

.diff__summary {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: @space-3;
}

.diff__badge {
  padding: 2px 9px;
  border-radius: @radius-pill;

  font-size: 11.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;

  &.is-add {
    color: var(--wb-color-success);
    background: color-mix(in srgb, var(--wb-color-success) 14%, transparent);
  }

  &.is-del {
    color: var(--wb-color-danger);
    background: color-mix(in srgb, var(--wb-color-danger) 14%, transparent);
  }
}

.diff__identical {
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.diff__rows {
  margin-top: @space-2;

  max-height: 420px;
  overflow: auto;

  border-radius: @radius-sm;
  background: color-mix(in srgb, var(--wb-color-text-3) 5%, transparent);
}

.diff__row {
  display: flex;
  align-items: baseline;
  gap: 8px;

  padding: 2px 10px;

  font-family: 'SF Mono', Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.7;

  &.is-add {
    background: color-mix(in srgb, var(--wb-color-success) 13%, transparent);
  }

  &.is-del {
    background: color-mix(in srgb, var(--wb-color-danger) 13%, transparent);
  }
}

.diff__no {
  flex: none;
  width: 34px;

  font-size: 10.5px;
  text-align: right;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;
  user-select: none;
}

.diff__sign {
  flex: none;
  width: 8px;
  text-align: center;
  font-weight: 700;
  color: var(--wb-color-text-3);
  user-select: none;
}

/* 增删行的符号跟着语义色走（只看底色在深色主题下不够） */
.is-add .diff__sign {
  color: var(--wb-color-success);
}

.is-del .diff__sign {
  color: var(--wb-color-danger);
}

.diff__text {
  flex: 1;
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--wb-color-text-1);
}

.diff__gap {
  width: 100%;
  padding: 1px 0;

  font-size: 10.5px;
  text-align: center;
  letter-spacing: 0.3px;
  color: var(--wb-color-text-3);
  user-select: none;
}

.diff__empty {
  margin-top: @space-3;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}
</style>
