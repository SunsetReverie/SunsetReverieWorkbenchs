import { defineAsyncComponent, h, markRaw, type Component } from 'vue';
import { TOOL_META, type ToolKey } from '@workbench/shared';
import { WbEmpty, WbLoading, type IconName } from '@workbench/ui';

/**
 * 工具箱注册表（UI 叠加层）。
 *
 * 名称、描述、分类来自 `@workbench/shared` 的 `TOOL_META`；
 * 图标、色值、异步组件是浏览器专属信息，留在这里。
 * 每个工具组件仍是独立动态 import，工具箱首屏不会加载全部实现。
 */

/** 工具组件首次加载时的占位态 */
const ToolLoading = () => h(WbLoading, { label: '工具加载中…' });

/** 工具组件加载失败时的兜底态 */
const ToolLoadError = () =>
  h(WbEmpty, {
    icon: 'info',
    title: '工具加载失败',
    description: '请刷新页面后重试。',
    size: 'sm',
  });

type ToolLoader = () => Promise<{ default: Component }>;

/** 把工具组件变成按需加载的异步组件 */
function asyncTool(loader: ToolLoader): Component {
  return markRaw(
    defineAsyncComponent({
      loader,
      loadingComponent: ToolLoading,
      errorComponent: ToolLoadError,
      delay: 120,
    }),
  );
}

/** 图标映射（key 与 TOOL_META 同源，漏配会类型报错） */
const TOOL_ICONS: Record<ToolKey, IconName> = {
  json: 'braces',
  regex: 'regex',
  base64: 'code',
  timestamp: 'clock',
  uuid: 'id-card',
  textstats: 'type',
  color: 'palette',
  units: 'arrows-left-right',
  httpstatus: 'info',
  cron: 'refresh',
  diff: 'code',
  qrcode: 'view-grid',
  mdimage: 'image',
  pdf: 'note',
  img2pdf: 'image',
  pdf2img: 'image',
  imgcompress: 'image',
};

/** 图标 tile 渐变底（设计稿 .qi-*：每个工具一色） */
const TOOL_TINTS: Record<ToolKey, string> = {
  json: 'linear-gradient(135deg, #6d8bff, #5b6cff)',
  regex: 'linear-gradient(135deg, #b473ff, #8b5cf6)',
  base64: 'linear-gradient(135deg, #2dd4bf, #0d9488)',
  timestamp: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
  uuid: 'linear-gradient(135deg, #34d399, #10b981)',
  textstats: 'linear-gradient(135deg, #ff7ab8, #ec4899)',
  color: 'linear-gradient(135deg, #6d8bff, #5b6cff)',
  units: 'linear-gradient(135deg, #2dd4bf, #0d9488)',
  httpstatus: 'linear-gradient(135deg, #34d399, #10b981)',
  cron: 'linear-gradient(135deg, #6d8bff, #5b6cff)',
  diff: 'linear-gradient(135deg, #ff7ab8, #ec4899)',
  qrcode: 'linear-gradient(135deg, #b473ff, #8b5cf6)',
  mdimage: 'linear-gradient(135deg, #2dd4bf, #0d9488)',
  pdf: 'linear-gradient(135deg, #fb7185, #e11d48)',
  img2pdf: 'linear-gradient(135deg, #f97316, #ea580c)',
  pdf2img: 'linear-gradient(135deg, #38bdf8, #0284c7)',
  imgcompress: 'linear-gradient(135deg, #a3e635, #65a30d)',
};

/** 组件加载器：仍是每个工具一个 chunk */
const TOOL_LOADERS: Record<ToolKey, ToolLoader> = {
  json: () => import('../components/tools/JsonTool.vue'),
  regex: () => import('../components/tools/RegexTool.vue'),
  base64: () => import('../components/tools/Base64Tool.vue'),
  timestamp: () => import('../components/tools/TimestampTool.vue'),
  uuid: () => import('../components/tools/UuidTool.vue'),
  textstats: () => import('../components/tools/TextStatsTool.vue'),
  color: () => import('../components/tools/ColorTool.vue'),
  units: () => import('../components/tools/UnitTool.vue'),
  httpstatus: () => import('../components/tools/HttpStatusTool.vue'),
  cron: () => import('../components/tools/CronTool.vue'),
  diff: () => import('../components/tools/DiffTool.vue'),
  qrcode: () => import('../components/tools/QrCodeTool.vue'),
  mdimage: () => import('../components/tools/MarkdownImageTool.vue'),
  pdf: () => import('../components/tools/PdfOrganizeTool.vue'),
  img2pdf: () => import('../components/tools/ImageToPdfTool.vue'),
  pdf2img: () => import('../components/tools/PdfToImageTool.vue'),
  imgcompress: () => import('../components/tools/ImageCompressTool.vue'),
};

/** 工具箱完整条目（供 ToolsView 直接渲染） */
export interface ToolEntry {
  key: ToolKey;
  name: string;
  desc: string;
  category: (typeof TOOL_META)[number]['category'];
  tint: string;
  icon: IconName;
  component: Component;
}

export const TOOLS: readonly ToolEntry[] = TOOL_META.map((meta) => ({
  ...meta,
  tint: TOOL_TINTS[meta.key],
  icon: TOOL_ICONS[meta.key],
  component: asyncTool(TOOL_LOADERS[meta.key]),
}));
