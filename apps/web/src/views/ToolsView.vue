<script setup lang="ts">
import { computed, markRaw, ref, type Component } from 'vue';
import { WbCard, WbEmpty, WbIcon, WbTag, type IconName } from '@workbench/ui';
import Base64Tool from '../components/tools/Base64Tool.vue';
import ColorTool from '../components/tools/ColorTool.vue';
import CronTool from '../components/tools/CronTool.vue';
import DiffTool from '../components/tools/DiffTool.vue';
import HttpStatusTool from '../components/tools/HttpStatusTool.vue';
import ImageToPdfTool from '../components/tools/ImageToPdfTool.vue';
import JsonTool from '../components/tools/JsonTool.vue';
import MarkdownImageTool from '../components/tools/MarkdownImageTool.vue';
import PdfOrganizeTool from '../components/tools/PdfOrganizeTool.vue';
import PdfToImageTool from '../components/tools/PdfToImageTool.vue';
import ImageCompressTool from '../components/tools/ImageCompressTool.vue';
import QrCodeTool from '../components/tools/QrCodeTool.vue';
import RegexTool from '../components/tools/RegexTool.vue';
import TextStatsTool from '../components/tools/TextStatsTool.vue';
import TimestampTool from '../components/tools/TimestampTool.vue';
import UnitTool from '../components/tools/UnitTool.vue';
import UuidTool from '../components/tools/UuidTool.vue';

/**
 * 工具箱。
 *
 * 十七个互相独立的纯本地工具。因此这个视图本身**没有状态**：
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
  /** 图标 tile 的渐变底（设计稿 .qi-*：每个工具一色，扫起来才是彩色索引贴纸的节奏） */
  tint: string;
  icon: IconName;
  component: Component;
}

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
    tint: 'linear-gradient(135deg, #6d8bff, #5b6cff)',
    icon: 'braces',
    component: markRaw(JsonTool),
  },
  {
    key: 'regex',
    name: '正则测试',
    desc: '实时匹配 · 分组高亮',
    category: 'dev',
    tint: 'linear-gradient(135deg, #b473ff, #8b5cf6)',
    icon: 'regex',
    component: markRaw(RegexTool),
  },
  {
    key: 'base64',
    name: 'Base64 编解码',
    desc: '文本互转 · URL 安全',
    category: 'dev',
    tint: 'linear-gradient(135deg, #2dd4bf, #0d9488)',
    // 设计稿画的是 < > 代码括号，不是「循环箭头」—— 图标按设计稿逐段核对
    icon: 'code',
    component: markRaw(Base64Tool),
  },
  {
    key: 'timestamp',
    name: '时间戳转换',
    desc: '秒 / 毫秒 ↔ 日期',
    category: 'office',
    tint: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
    icon: 'clock',
    component: markRaw(TimestampTool),
  },
  {
    key: 'uuid',
    name: 'UUID 生成器',
    desc: 'v4 · 批量生成复制',
    category: 'dev',
    tint: 'linear-gradient(135deg, #34d399, #10b981)',
    // 设计稿是「名片」图标（人像 + 信息行），hash 的 # 语义不对
    icon: 'id-card',
    component: markRaw(UuidTool),
  },
  {
    key: 'textstats',
    name: '字数统计',
    desc: '字数 · 单字频次 · 行数',
    category: 'office',
    tint: 'linear-gradient(135deg, #ff7ab8, #ec4899)',
    icon: 'type',
    component: markRaw(TextStatsTool),
  },
  {
    key: 'color',
    name: '颜色工具',
    desc: 'HEX / RGB / HSL 转换',
    category: 'design',
    tint: 'linear-gradient(135deg, #6d8bff, #5b6cff)',
    icon: 'palette',
    component: markRaw(ColorTool),
  },
  {
    key: 'units',
    name: '单位换算',
    desc: '长度 · 重量 · 温度 · 数据量',
    category: 'office',
    tint: 'linear-gradient(135deg, #2dd4bf, #0d9488)',
    // 设计稿是 ↔ 双向箭头，ruler（直尺）是按名字近似选的
    icon: 'arrows-left-right',
    component: markRaw(UnitTool),
  },
  {
    key: 'httpstatus',
    name: 'HTTP 状态码',
    desc: '语义 · 常见成因与排查建议',
    category: 'dev',
    tint: 'linear-gradient(135deg, #34d399, #10b981)',
    icon: 'info',
    component: markRaw(HttpStatusTool),
  },
  {
    key: 'cron',
    name: 'Cron 表达式解析',
    desc: '中文描述 · 下次执行时间',
    category: 'dev',
    tint: 'linear-gradient(135deg, #6d8bff, #5b6cff)',
    icon: 'refresh',
    component: markRaw(CronTool),
  },
  {
    key: 'diff',
    name: '文本 Diff 对比',
    desc: '逐行差异 · 自动折叠未变行',
    category: 'dev',
    tint: 'linear-gradient(135deg, #ff7ab8, #ec4899)',
    icon: 'code',
    component: markRaw(DiffTool),
  },
  {
    key: 'qrcode',
    name: '二维码生成',
    desc: '文本 / 链接 · 导出 SVG / PNG',
    category: 'office',
    tint: 'linear-gradient(135deg, #b473ff, #8b5cf6)',
    icon: 'view-grid',
    component: markRaw(QrCodeTool),
  },
  {
    key: 'mdimage',
    name: 'Markdown 导出图片',
    desc: '分享长图 · 与预览同款排版',
    category: 'office',
    tint: 'linear-gradient(135deg, #2dd4bf, #0d9488)',
    icon: 'image',
    component: markRaw(MarkdownImageTool),
  },
  {
    key: 'pdf',
    name: 'PDF 整理',
    desc: '合并 · 提取 / 删页',
    category: 'office',
    tint: 'linear-gradient(135deg, #fb7185, #e11d48)',
    icon: 'note',
    component: markRaw(PdfOrganizeTool),
  },
  {
    key: 'img2pdf',
    name: '图片转 PDF',
    desc: '多图合成 · 原尺寸 / A4',
    category: 'office',
    tint: 'linear-gradient(135deg, #f97316, #ea580c)',
    icon: 'image',
    component: markRaw(ImageToPdfTool),
  },
  {
    key: 'pdf2img',
    name: 'PDF 转图片',
    desc: '逐页导出 PNG / JPG · 可选清晰度',
    category: 'office',
    tint: 'linear-gradient(135deg, #38bdf8, #0284c7)',
    icon: 'image',
    component: markRaw(PdfToImageTool),
  },
  {
    key: 'imgcompress',
    name: '图片压缩',
    desc: '质量 / 尺寸可调 · 批量打包下载',
    category: 'design',
    tint: 'linear-gradient(135deg, #a3e635, #65a30d)',
    icon: 'image',
    component: markRaw(ImageCompressTool),
  },
];

/** 设计稿里列出的、尚未实现的工具。如实标注，而不是把卡片做成能点但没反应 */
const PLANNED: ReadonlyArray<{ letter: string; name: string; desc: string; tint: string }> = [];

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
        <!-- 彩色渐变 tile（设计稿 .quick-ico）：每个工具一色 -->
        <span class="tool-card__ico" :style="{ background: tool.tint }">
          <WbIcon :name="tool.icon" :size="16" />
        </span>
        <span class="tool-card__name">{{ tool.name }}</span>
        <span class="tool-card__desc">{{ tool.desc }}</span>
      </button>
    </div>

    <WbEmpty
      v-else
      icon="search"
      title="没有匹配的工具"
      description="换个关键词，或把分类切回「全部」。"
    />

    <!-- 下方 7+5（设计稿 grid-12）：选中工具的面板 + 即将上线，窄屏各占整行。
         「即将上线」清空后面板独占整行（见 .is-single） -->
    <div class="tools-bottom" :class="{ 'is-single': !PLANNED.length }">
      <!-- 选中的工具面板 -->
      <div v-if="active" class="tools-bottom__panel">
        <component :is="active.component" />
      </div>

      <!-- 即将上线：如实标注，而不是做成能点但没反应的卡片。
           不能加 flush —— 那是给「内容自带内边距」的表格/编辑器用的，
           行列表直接放进去会贴住卡片边框。
           规划项清空后整块隐藏（不留一张只有标题的空卡） -->
      <WbCard v-if="PLANNED.length" class="tools-bottom__planned">
        <template #header>
          <div class="planned__head">
            <span>即将上线</span>
            <span class="planned__sub">按使用频率逐步集成</span>
          </div>
        </template>

        <ul class="planned">
          <li v-for="item in PLANNED" :key="item.name" class="planned__item">
            <!-- 渐变首字色块（设计稿 .ico-tile） -->
            <span class="planned__tile" :style="{ background: item.tint }" aria-hidden="true">{{
              item.letter
            }}</span>
            <div class="planned__text">
              <div class="planned__name">{{ item.name }}</div>
              <div class="planned__desc">{{ item.desc }}</div>
            </div>
            <WbTag size="sm">规划中</WbTag>
          </li>
        </ul>
      </WbCard>
    </div>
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
  font-weight: 800;
  letter-spacing: 0.3px;
  color: var(--wb-color-text-1);
}

.page-sub {
  margin-top: 3px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.page-search {
  .glassy-field(@radius-pill);

  width: 250px;
  padding: 7px 13px;
  font-family: inherit;

  .focus-ring();
}

.filter-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

/* 设计稿 .pill：玻璃胶囊（渐变底 + 描边），激活块渐变 + 辉光 */
.pill {
  height: 34px;
  padding: 0 16px;
  border-radius: @radius-pill;
  border: 1px solid var(--wb-glass-border-soft);

  font-size: 13px;
  font-weight: 500;
  color: var(--wb-color-text-2);
  cursor: pointer;

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  transition: all 0.2s;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }

  &.is-active {
    font-weight: 600;
    color: var(--wb-color-on-primary);
    border-color: transparent;
    background: var(--wb-gradient);
    box-shadow: 0 5px 14px var(--wb-glow);
  }
}

/* 设计稿：宽屏 4 列，窄屏 2 列、手机 1 列 */
.tool-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: @space-3;
}

.bp-sm({
  .tool-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
});

.bp-xl({
  .tool-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
});

.tool-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 7px;

  padding: 12px 14px;
  border-radius: @radius-lg;
  text-align: left;
  cursor: pointer;

  transition:
    transform 0.2s ease,
    box-shadow 0.2s ease,
    border-color 0.2s ease;

  .focus-ring();

  &:hover {
    transform: translateY(-3px);
    box-shadow: var(--wb-shadow-sm);
  }

  &.is-active {
    border-color: color-mix(in srgb, var(--wb-color-primary) 55%, transparent);
  }
}

/* 彩色渐变 tile（设计稿 .quick-ico 的 42px 偏大，收紧到 34 更贴合卡片比例） */
.tool-card__ico {
  display: grid;
  place-items: center;

  width: 34px;
  height: 34px;
  border-radius: 11px;

  color: #fff;
  box-shadow:
    0 5px 12px rgba(44, 46, 110, 0.2),
    inset 0 1px 0 rgba(255, 255, 255, 0.4);
}

.tool-card__name {
  font-size: 13px;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.tool-card__desc {
  font-size: 11px;
  line-height: 1.5;
  color: var(--wb-color-text-3);

  .truncate();
}

/* 下方 12 列栅格：工具面板 7 + 即将上线 5（设计稿同款），窄屏各占整行 */
.tools-bottom {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: var(--wb-content-gap);
  align-items: start;
}

.tools-bottom__panel,
.tools-bottom__planned {
  grid-column: span 12;
}

.bp-lg({
  .tools-bottom__panel {
    grid-column: span 7;
  }
  .tools-bottom__planned {
    grid-column: span 5;
  }

  /* 没有「即将上线」时面板不必再留 5 列空位 */
  .tools-bottom.is-single .tools-bottom__panel {
    grid-column: span 12;
  }
});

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

/* 设计稿 .row-list：单列行卡，hover 轻微右移 */
.planned {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.planned__item {
  display: flex;
  align-items: center;
  gap: 12px;

  padding: 11px 13px;
  border-radius: 15px;

  transition:
    background 0.2s,
    transform 0.2s;

  &:hover {
    background: color-mix(in srgb, var(--wb-color-text-3) 7%, transparent);
    transform: translateX(2px);
  }
}

/* 渐变首字色块（设计稿 .ico-tile） */
.planned__tile {
  display: grid;
  place-items: center;
  flex: none;

  width: 36px;
  height: 36px;
  border-radius: 12px;

  font-size: 12px;
  font-weight: 800;
  color: #fff;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35);
}

.planned__text {
  flex: 1;
  min-width: 0;
}

.planned__name {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--wb-color-text-1);
}

.planned__desc {
  margin-top: 3px;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}
</style>
