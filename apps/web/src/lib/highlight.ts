import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import python from 'highlight.js/lib/languages/python';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

/**
 * 代码块语法高亮（**全应用唯一的一份注册表**）。
 *
 * ## 为什么按需注册，而不是 `import hljs from 'highlight.js'`
 *
 * 默认入口会注册 **190+ 种语言**（未压缩约 1 MB），而本应用的 Markdown
 * 代码块绝大多数落在下面这些常用语言里。按需注册后仍然走同一个
 * `hljs.highlight()` API。
 *
 * ## 为什么要拆分低频语言
 *
 * Java / Go / Rust 不是首屏 Markdown 的常见语言，静态 import 会把它们的
 * 语法表塞进入口 chunk。这里把三者拆成异步块：命中围栏时按需加载，
 * 并在浏览器空闲时预加载，尽量让用户真正遇到它们时已经就绪。
 *
 * `renderMarkdown()` 仍是同步接口：低频语言首次加载完成前的那次渲染走
 * 转义后纯色兜底，不把异步时序带进笔记预览和 AI 流式回复。
 */

/* xml 必须最先注册：vue 别名指向它 */
hljs.registerLanguage('xml', xml); // 含别名 html / svg
hljs.registerLanguage('javascript', javascript); // 含别名 js
hljs.registerLanguage('typescript', typescript); // 含别名 ts
/*
 * npm 包里没有独立的 vue 语法定义（highlight.js@11 的 lib/languages/ 无 vue.js）。
 * 把 `vue` 别名映射到 xml：SFC 的 <template> 按 HTML 着色，script/style 块
 * 落到纯色 —— 比未注册时的整块纯色兜底好得多。
 */
hljs.registerAliases('vue', { languageName: 'xml' });
hljs.registerLanguage('css', css);
hljs.registerLanguage('json', json);
hljs.registerLanguage('python', python); // 含别名 py
hljs.registerLanguage('bash', bash); // 含别名 sh / shell / zsh
hljs.registerLanguage('markdown', markdown); // 含别名 md
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('yaml', yaml); // 含别名 yml

type OptionalLanguageKey = 'java' | 'go' | 'rust';
type LanguageModule = { default: typeof xml };

const OPTIONAL_LANGUAGE_LOADERS: Record<OptionalLanguageKey, () => Promise<LanguageModule>> = {
  java: () => import('highlight.js/lib/languages/java'),
  go: () => import('highlight.js/lib/languages/go'),
  rust: () => import('highlight.js/lib/languages/rust'),
};

/** 语言别名在所有语言模块加载前也要能触发对应 chunk */
const OPTIONAL_LANGUAGE_ALIASES: Readonly<Record<string, OptionalLanguageKey>> = {
  golang: 'go',
  rs: 'rust',
};

const optionalLanguageLoads = new Map<OptionalLanguageKey, Promise<void>>();

function ensureOptionalLanguage(language: string): void {
  const key = OPTIONAL_LANGUAGE_ALIASES[language] ?? (language as OptionalLanguageKey);
  const loader = OPTIONAL_LANGUAGE_LOADERS[key];
  if (!loader || optionalLanguageLoads.has(key)) return;

  const pending = loader()
    .then(({ default: definition }) => {
      hljs.registerLanguage(key, definition);
    })
    .catch(() => undefined);
  optionalLanguageLoads.set(key, pending);
}

function preloadOptionalLanguages(): void {
  for (const key of Object.keys(OPTIONAL_LANGUAGE_LOADERS) as OptionalLanguageKey[]) {
    void ensureOptionalLanguage(key);
  }
}

if (typeof window !== 'undefined') {
  const idleWindow = window as Window & {
    requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  };
  if (idleWindow.requestIdleCallback) {
    idleWindow.requestIdleCallback(preloadOptionalLanguages, { timeout: 3_000 });
  } else {
    window.setTimeout(preloadOptionalLanguages, 1_500);
  }
}

/**
 * HTML 转义（未注册语言 / 高亮失败时的兜底路径用）。
 *
 * 不从 markdown-it 取 `utils.escapeHtml`：那是实例方法链上的内部工具，
 * 这里自己写五个字符的替换更直白，也不依赖 markdown-it 的导出形态。
 *
 * @param raw 任意文本
 * @returns 可安全放入 HTML 的文本
 */
function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * markdown-it `highlight` 钩子：把围栏代码块着色成 `<span class="hljs-*">` 序列。
 *
 * 返回值**不含** `<pre><code>` 壳 —— markdown-it 的 fence 规则会把它包进
 * `<pre><code class="language-xxx">`，语言名因此仍留在 class 上（CSS 可据此做
 * 语言角标之类的事）。
 *
 * 语言未注册时**不做** `highlightAuto` 自动探测：自动探测又慢又容易猜错
 * （一段 JSON 会被猜成 JavaScript，注释全着色错），纯色兜底反而干净。
 *
 * @param code 代码原文
 * @param lang 围栏标注的语言（可能为空串）
 * @returns 高亮 HTML（已转义，可直接进 `v-html` 链路）
 */
export function highlightFence(code: string, lang: string): string {
  const language = lang.trim();
  if (language && hljs.getLanguage(language)) {
    try {
      return hljs.highlight(code, { language, ignoreIllegals: true }).value;
    } catch {
      /* 语法极端非法时 hljs 可能抛错：落到纯色兜底，不能让渲染整块失败 */
    }
  } else if (language) {
    // 低频语言可能还在异步块里：先触发加载，本次仍用纯色兜底。
    ensureOptionalLanguage(language);
  }
  return escapeHtml(code);
}
