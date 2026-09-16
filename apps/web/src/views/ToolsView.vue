<script setup lang="ts">
import { computed, markRaw, ref, type Component } from 'vue';
import { WbCard, WbEmpty, WbIcon, WbTag, type IconName } from '@workbench/ui';
import Base64Tool from '../components/tools/Base64Tool.vue';
import ColorTool from '../components/tools/ColorTool.vue';
import JsonTool from '../components/tools/JsonTool.vue';
import RegexTool from '../components/tools/RegexTool.vue';
import TextStatsTool from '../components/tools/TextStatsTool.vue';
import TimestampTool from '../components/tools/TimestampTool.vue';
import UnitTool from '../components/tools/UnitTool.vue';
import UuidTool from '../components/tools/UuidTool.vue';

/**
 * 工具箱。
 *
 * 八个互相独立的纯本地工具。因此这个视图本身**没有状态**：
 * 选中的工具、分类筛选、搜索词是仅有的三项，其余都在各工具自己的组件里 ——
 * 工具之间不共享数据，硬把它们塞进一个 store 只会让「谁负责什么」变模糊。
 *
 * > 所有计算都在浏览器里完成，**不会有任何内容发出去**。
 * > 这不是一句宣传语：这里每个函数的实现在 `packages/core/src/tools/`，
 * > 全是纯函数，没有任何网络调用 —— 可以自己去看。
 */

/** 分类 */
type Category = 'dev' | 'office' | 'design';

/** 一个工具 */
interface ToolEntry {
  key: string;
  name: string;
  desc: string;
  category: Category;
  icon: IconName;
  component: Component;
}

/** 分类的显示名 */
const CATEGORY_LABEL: Record<Category, string> = {
  dev: '开发',
  office: '办公',
  design: '设计',
};

/**
 * 工具清单。
 *
 * 组件用 `markRaw` 包一层：它们从不需要是响应式的，
 * 而 Vue 对「放进响应式数据里的组件对象」会做一层代理并给出警告。
 */
const TOOLS: readonly ToolEntry[] = [
  {
    key: 'json',
    name: 'JSON 格式化',
    desc: '校验 · 压缩 · 格式化',
    category: 'dev',
    icon: 'braces',
    component: markRaw(JsonTool),
  },
  {
    key: 'regex',
    name: '正则测试',
    desc: '实时匹配 · 分组高亮',
    category: 'dev',
    icon: 'regex',
    component: markRaw(RegexTool),
  },
  {
    key: 'base64',
    name: 'Base64 编解码',
    desc: '文本互转 · URL 安全',
    category: 'dev',
    icon: 'repeat',
    component: markRaw(Base64Tool),
  },
  {
    key: 'timestamp',
    name: '时间戳转换',
    desc: '秒 / 毫秒 ↔ 日期',
    category: 'office',
    icon: 'clock',
    component: markRaw(TimestampTool),
  },
  {
    key: 'uuid',
    name: 'UUID 生成器',
    desc: 'v4 · 批量生成复制',
    category: 'dev',
    icon: 'hash',
    component: markRaw(UuidTool),
  },
  {
    key: 'textstats',
    name: '字数统计',
    desc: '字数 · 单字频次 · 行数',
    category: 'office',
    icon: 'type',
    component: markRaw(TextStatsTool),
  },
  {
    key: 'color',
    name: '颜色工具',
    desc: 'HEX / RGB / HSL 转换',
    category: 'design',
    icon: 'palette',
    component: markRaw(ColorTool),
  },
  {
    key: 'units',
    name: '单位换算',
    desc: '长度 · 重量 · 温度 · 数据量',
    category: 'office',
    icon: 'ruler',
    component: markRaw(UnitTool),
  },
];

/** 设计稿里列出的、尚未实现的工具。如实标注，而不是把卡片做成能点但没反应 */
const PLANNED = [
  { name: 'Cron 表达式解析', desc: '开发 · 解释下次执行时间' },
  { name: '二维码生成', desc: '效率 · 文本 / 链接 / 名片' },
  { name: '文本 Diff 对比', desc: '开发 · 逐行差异高亮' },
  { name: 'Markdown 导出图片', desc: '办公 · 分享长图生成' },
  { name: 'HTTP 状态码速查', desc: '开发 · 语义与排查建议' },
];

/* ==================== 视图状态 ==================== */

const category = ref<Category | 'all'>('all');
const keyword = ref('');
const activeKey = ref<string>(TOOLS[0]?.key ?? 'json');

/** 筛选后的工具 */
const visible = computed(() =>
  TOOLS.filter((tool) => {
    if (category.value !== 'all' && tool.category !== category.value) return false;
    if (!keyword.value.trim()) return true;

    const needle = keyword.value.trim().toLowerCase();
    return tool.name.toLowerCase().includes(needle) || tool.desc.toLowerCase().includes(needle);
  }),
);

/** 当前工具 */
const active = computed(() => TOOLS.find((tool) => tool.key === activeKey.value) ?? TOOLS[0]);

/**
 * 选中一个工具。
 *
 * 被筛掉的工具不在这里处理：它已经不在列表里了，
 * 用户点不到它 —— 硬要处理反而要额外维护「选中项是否可见」这个状态。
 *
 * @param key 工具标识
 */
function select(key: string): void {
  activeKey.value = key;
}

/** 分类选项 */
const CATEGORIES: Array<{ key: Category | 'all'; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'dev', label: '开发' },
  { key: 'office', label: '办公' },
  { key: 'design', label: '设计' },
];
</script>

<template>
  <div class="tools-view">
    <header class="page-head">
      <div>
        <h1 class="page-title">工具箱</h1>
        <p class="page-sub">集成办公与编程常用小工具 · 本地运行，数据不出本机</p>
      </div>

      <input
        v-model="keyword"
        class="page-search"
        type="search"
        placeholder="搜索工具"
        aria-label="搜索工具"
      />
    </header>

    <div class="filter-pills">
      <button
        v-for="item in CATEGORIES"
        :key="item.key"
        class="pill"
        type="button"
        :class="{ 'is-active': category === item.key }"
        @click="category = item.key"
      >
        {{ item.label }}
      </button>
    </div>

    <div v-if="visible.length" class="tool-grid">
      <button
        v-for="tool in visible"
        :key="tool.key"
        class="tool-card wb-glass"
        type="button"
        :class="{ 'is-active': tool.key === activeKey }"
        @click="select(tool.key)"
      >
        <span class="tool-card__ico">
          <WbIcon :name="tool.icon" :size="17" />
        </span>
        <span class="tool-card__name">{{ tool.name }}</span>
        <span class="tool-card__desc">{{ tool.desc }}</span>
        <span class="tool-card__cat">{{ CATEGORY_LABEL[tool.category] }}</span>
      </button>
    </div>

    <WbEmpty
      v-else
      icon="search"
      title="没有匹配的工具"
      description="换个关键词，或把分类切回「全部」。"
    />

    <!-- 选中的工具面板 -->
    <div v-if="active" class="tools-view__panel">
      <component :is="active.component" />
    </div>

    <!-- 即将上线：如实标注，而不是做成能点但没反应的卡片 -->
    <WbCard flush>
      <template #header>
        <div class="planned__head">
          <span>即将上线</span>
          <span class="planned__sub">按使用频率逐步集成</span>
        </div>
      </template>

      <ul class="planned">
        <li v-for="item in PLANNED" :key="item.name" class="planned__item">
          <div>
            <div class="planned__name">{{ item.name }}</div>
            <div class="planned__desc">{{ item.desc }}</div>
          </div>
          <WbTag size="sm">规划中</WbTag>
        </li>
      </ul>
    </WbCard>
  </div>
</template>

<style scoped lang="less">
.tools-view {
  display: flex;
  flex-direction: column;
  gap: var(--wb-content-gap);
}

.page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: @space-4;
  flex-wrap: wrap;
}

.page-title {
  font-size: @font-h1;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.page-sub {
  margin-top: 3px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.page-search {
  .glassy-field(@radius-pill);

  width: 190px;
  padding: 7px 13px;
  font-family: inherit;

  .focus-ring();
}

.filter-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.pill {
  padding: 5px 14px;
  border-radius: @radius-pill;

  font-size: 12.5px;
  color: var(--wb-color-text-2);
  cursor: pointer;

  background: color-mix(in srgb, var(--wb-color-text-3) 9%, transparent);

  .focus-ring();

  &.is-active {
    color: var(--wb-color-on-primary);
    background: var(--wb-gradient);
  }
}

.tool-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(184px, 1fr));
  gap: @space-3;
}

.tool-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;

  padding: 13px 14px;
  border-radius: @radius-lg;
  text-align: left;
  cursor: pointer;

  transition:
    transform 0.15s ease,
    border-color 0.15s ease;

  .focus-ring();

  &:hover {
    transform: translateY(-2px);
  }

  &.is-active {
    border-color: color-mix(in srgb, var(--wb-color-primary) 55%, transparent);
  }
}

.tool-card__ico {
  display: grid;
  place-items: center;

  width: 32px;
  height: 32px;
  margin-bottom: 3px;
  border-radius: @radius-md;

  color: var(--wb-color-on-primary);
  background: var(--wb-gradient);
}

.tool-card__name {
  font-size: 13px;
  font-weight: 600;
  color: var(--wb-color-text-1);
}

.tool-card__desc {
  font-size: 11.5px;
  color: var(--wb-color-text-3);

  .truncate();
}

/* 分类角标：筛选时会用到，放在右上角不占正文位置 */
.tool-card__cat {
  position: absolute;
  top: 11px;
  right: 12px;

  font-size: 10px;
  color: var(--wb-color-text-3);
}

.tools-view__panel {
  margin-top: 2px;
}

.planned__head {
  display: flex;
  align-items: baseline;
  gap: @space-3;

  font-size: 13px;
  font-weight: 600;
  color: var(--wb-color-text-1);
}

.planned__sub {
  font-size: 11.5px;
  font-weight: 400;
  color: var(--wb-color-text-3);
}

.planned {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: @space-2;
}

.planned__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-3;

  padding: 9px 12px;
  border-radius: @radius-md;

  background: color-mix(in srgb, var(--wb-color-text-3) 7%, transparent);
}

.planned__name {
  font-size: 12.5px;
  color: var(--wb-color-text-2);
}

.planned__desc {
  margin-top: 2px;
  font-size: 11px;
  color: var(--wb-color-text-3);
}
</style>
