<script setup lang="ts">
import { computed, ref } from 'vue';
import { formatCronRun, nextCronRuns } from '@workbench/core';
import cronstrue from 'cronstrue';
// 只注册中文（全语言版打包后 200KB，而主包 + 单个 locale 不到 30KB）
import 'cronstrue/locales/zh_CN';

/**
 * Cron 表达式解析。
 *
 * 三块信息对应三个问题：「这个表达式是什么意思」→ 中文描述；
 * 「它接下来什么时候跑」→ 下次执行时间；「我为啥写错了」→ 解析错误。
 *
 * 解析与推算都在 `@workbench/core`（零依赖纯函数），这里只管展示。
 */

/** 常用预设（点一下就填进去，省得对着 5 个星号发呆） */
const PRESETS: ReadonlyArray<{ expr: string; label: string }> = [
  { expr: '*/5 * * * *', label: '每 5 分钟' },
  { expr: '0 * * * *', label: '每小时整点' },
  { expr: '0 9 * * 1-5', label: '工作日 9 点' },
  { expr: '0 0 1 * *', label: '每月 1 号' },
  { expr: '30 2 * * 0', label: '每周日 02:30' },
];

const expression = ref('0 9 * * 1-5');

/**
 * 中文描述。
 *
 * cronstrue 对非法表达式会抛错，这里吞掉即可 ——
 * 错误提示由 core 的解析结果统一给出，不重复报两次。
 */
const description = computed(() => {
  try {
    return cronstrue.toString(expression.value, { locale: 'zh_CN' });
  } catch {
    return '';
  }
});

/** 下次执行时间（含语法校验） */
const next = computed(() => nextCronRuns(expression.value, 5));
</script>

<template>
  <ToolPanel title="Cron 表达式解析" desc="解释执行节奏 · 推算下次执行时间" icon="clock">
    <div class="cron__input-row">
      <input
        v-model="expression"
        class="cron__input"
        type="text"
        spellcheck="false"
        placeholder="分 时 日 月 周，如 0 9 * * 1-5"
        aria-label="Cron 表达式"
      />
    </div>

    <!-- 字段顺序是初学者最容易搞混的地方，直接标在输入框下方 -->
    <p class="cron__hint">
      五个字段：<b>分 时 日 月 周</b> · <code>*</code> 任意 · <code>,</code> 枚举 ·
      <code>-</code> 范围 · <code>/</code> 步长
    </p>

    <div class="cron__presets">
      <button
        v-for="preset in PRESETS"
        :key="preset.expr"
        class="cron__preset"
        type="button"
        @click="expression = preset.expr"
      >
        {{ preset.label }}
      </button>
    </div>

    <p v-if="!next.ok" class="cron__error">{{ next.error }}</p>

    <template v-else>
      <p v-if="description" class="cron__desc">{{ description }}</p>

      <div v-if="next.runs.length" class="cron__runs">
        <div class="cron__runs-title">接下来 5 次执行</div>
        <ol>
          <li v-for="run in next.runs" :key="run.getTime()">
            <span class="cron__dot" />
            {{ formatCronRun(run) }}
          </li>
        </ol>
      </div>

      <!-- 语法合法但永远不成立（如 2 月 30 日）时要说清楚，而不是显示空白 -->
      <p v-else class="cron__empty">未来四年内不会执行（检查一下日期是否永远不成立）。</p>
    </template>
  </ToolPanel>
</template>

<style scoped lang="less">
.cron__input-row {
  display: flex;
  gap: @space-2;
}

.cron__input {
  .glassy-field(@radius-sm);

  flex: 1;
  min-width: 0;
  padding: 9px 13px;

  font-family: 'SF Mono', Menlo, Consolas, monospace;
  font-size: 13px;
  letter-spacing: 0.5px;

  .focus-ring();
}

.cron__hint {
  margin-top: 7px;
  font-size: 11.5px;
  color: var(--wb-color-text-3);

  b {
    color: var(--wb-color-text-2);
  }

  code {
    padding: 1px 4px;
    border-radius: 5px;
    font-family: 'SF Mono', Menlo, Consolas, monospace;
    background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
  }
}

.cron__presets {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: @space-3;
}

.cron__preset {
  padding: 4px 11px;
  border-radius: @radius-pill;
  border: 1px solid var(--wb-glass-border-soft);

  font-size: 11.5px;
  color: var(--wb-color-text-2);
  cursor: pointer;

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  transition: all 0.2s;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
    transform: translateY(-1px);
  }
}

.cron__desc {
  margin-top: @space-3;
  padding: 11px 13px;
  border-radius: @radius-sm;

  font-size: 13px;
  font-weight: 500;
  color: var(--wb-color-text-1);

  background: color-mix(in srgb, var(--wb-color-primary) 9%, transparent);
}

.cron__error {
  margin-top: @space-3;
  padding: 11px 13px;
  border-radius: @radius-sm;

  font-size: 12.5px;
  color: var(--wb-color-danger);

  background: color-mix(in srgb, var(--wb-color-danger) 11%, transparent);
}

.cron__runs {
  margin-top: @space-3;
}

.cron__runs-title {
  margin-bottom: 6px;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.3px;
  color: var(--wb-color-text-3);
}

.cron__runs ol {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.cron__runs li {
  display: flex;
  align-items: center;
  gap: 9px;

  padding: 7px 11px;
  border-radius: @radius-sm;

  font-size: 12.5px;
  color: var(--wb-color-text-2);
  font-variant-numeric: tabular-nums;

  background: color-mix(in srgb, var(--wb-color-text-3) 7%, transparent);
}

.cron__dot {
  flex: none;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--wb-gradient);
}

.cron__empty {
  margin-top: @space-3;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}
</style>
