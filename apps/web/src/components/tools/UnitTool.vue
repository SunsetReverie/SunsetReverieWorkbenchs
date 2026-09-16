<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { UNIT_GROUPS, convertUnit, formatConverted } from '@workbench/core';
import ToolPanel from './ToolPanel.vue';

/**
 * 单位换算。
 *
 * 除了一对一的换算，还把**同组的其它单位全列出来** ——
 * 换算的目的大多是「换个口径看看」，一次列全比来回改下拉框快。
 */

const groupKey = ref(UNIT_GROUPS[0]?.key ?? 'length');
const value = ref(1);
const fromKey = ref('m');

/** 当前分组 */
const group = computed(() => UNIT_GROUPS.find((item) => item.key === groupKey.value));

/**
 * 切换分组时把源单位重置到该组的第一项。
 *
 * 不重置的话会残留上一组的单位 key（比如从「长度」切到「温度」时
 * `fromKey` 还是 `m`），结果是所有换算都失败、界面一片空白。
 */
watch(groupKey, () => {
  fromKey.value = group.value?.units[0]?.key ?? '';
});

/** 数值是否可解析 */
const numeric = computed(() => {
  const parsed = typeof value.value === 'number' ? value.value : Number(value.value);
  return Number.isFinite(parsed) ? parsed : null;
});

/** 换算到同组所有单位 */
const rows = computed(() => {
  const current = group.value;
  const input = numeric.value;
  if (!current || input === null) return [];

  return current.units.map((unit) => {
    const result = convertUnit(current.key, fromKey.value, unit.key, input);
    return {
      key: unit.key,
      label: unit.label,
      isSource: unit.key === fromKey.value,
      text: result.ok ? formatConverted(result.value) : '—',
    };
  });
});

/** 源单位 */
const fromUnit = computed(() => group.value?.units.find((unit) => unit.key === fromKey.value));
</script>

<template>
  <ToolPanel title="单位换算" desc="长度 · 重量 · 温度 · 数据量" icon="ruler">
    <div class="unit__tabs">
      <button
        v-for="item in UNIT_GROUPS"
        :key="item.key"
        class="unit__tab"
        type="button"
        :class="{ 'is-active': item.key === groupKey }"
        @click="groupKey = item.key"
      >
        {{ item.label }}
      </button>
    </div>

    <div class="unit__bar">
      <input
        v-model.number="value"
        type="number"
        class="unit__value"
        aria-label="数值"
        step="any"
      />
      <select v-model="fromKey" class="unit__select" aria-label="源单位">
        <option v-for="unit in group?.units ?? []" :key="unit.key" :value="unit.key">
          {{ unit.label }}
        </option>
      </select>
      <span class="unit__arrow">→</span>
      <span class="unit__all">同组全部单位</span>
    </div>

    <p v-if="numeric === null" class="unit__error">请输入数值</p>

    <ul v-else class="unit__list">
      <li
        v-for="row in rows"
        :key="row.key"
        class="unit__row"
        :class="{ 'is-source': row.isSource }"
      >
        <span class="unit__label">{{ row.label }}</span>
        <span class="unit__number">{{ row.text }}</span>
      </li>
    </ul>

    <!--
      温度这一条必须写出来：它是唯一**不能用比例换算**的分组
      （0 °C = 32 °F，而不是 0 × 某个比例）。写在这里是因为
      用户对着结果看不出这件事，而它正是最常见的实现错误。
    -->
    <p v-if="groupKey === 'temperature'" class="unit__note">
      温度是「先缩放再平移」的换算，0 °C = 32 °F。用比例算的话 0 点上就是错的。
    </p>

    <p v-if="fromUnit && numeric !== null" class="unit__note">
      以 {{ numeric }} {{ fromUnit.label }} 为基准。
    </p>
  </ToolPanel>
</template>

<style scoped lang="less">
.unit__tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: @space-3;
}

.unit__tab {
  padding: 4px 12px;
  border-radius: @radius-pill;

  font-size: 12px;
  color: var(--wb-color-text-2);
  cursor: pointer;

  background: color-mix(in srgb, var(--wb-color-text-3) 9%, transparent);

  .focus-ring();

  &.is-active {
    color: var(--wb-color-on-primary);
    background: var(--wb-gradient);
  }
}

.unit__bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: @space-2;
}

.unit__value {
  .glassy-field();

  width: 132px;
  font-family: inherit;

  .focus-ring();
}

.unit__select {
  .glassy-field();

  padding: 9px 10px;
  font-family: inherit;
  cursor: pointer;
}

.unit__arrow {
  color: var(--wb-color-text-3);
}

.unit__all {
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.unit__list {
  margin-top: @space-3;
  border-radius: @radius-md;
  overflow: hidden;
}

.unit__row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: @space-3;

  padding: 8px 12px;

  & + & {
    border-top: 1px solid var(--wb-glass-border-soft);
  }

  /* 源单位高亮：一眼看出「哪个是输入的那个」 */
  &.is-source {
    background: color-mix(in srgb, var(--wb-color-primary) 12%, transparent);
  }
}

.unit__label {
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.unit__number {
  font-family: 'SF Mono', Menlo, Consolas, monospace;
  font-size: 14px;
  color: var(--wb-color-text-1);
  user-select: all;
  word-break: break-all;
}

.unit__note {
  margin-top: @space-3;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--wb-color-text-3);
}

.unit__error {
  margin-top: @space-3;
  padding: 10px 12px;
  border-radius: @radius-md;

  font-size: 12.5px;
  color: var(--wb-color-text-1);

  background: color-mix(in srgb, var(--wb-color-warning) 14%, transparent);
}
</style>
