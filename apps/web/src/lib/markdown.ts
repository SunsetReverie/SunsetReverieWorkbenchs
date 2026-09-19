import MarkdownIt from 'markdown-it';
import { highlightFence } from './highlight';

/**
 * Markdown 渲染（**全应用唯一的一份配置**）。
 *
 * ## 为什么必须只有一份
 *
 * 笔记与 AI 对话都要把 Markdown 渲染成 HTML 再交给 `v-html`。
 * 只要存在两处 `new MarkdownIt(...)`，迟早会有一处被改成 `html: true` ——
 * 而改的那处**不一定是被审查的那处**。
 * 这两处的信任级别还不同：
 *
 * - 笔记：用户自己的内容（或导入的 `.md`）；
 * - **AI 对话：模型输出，而模型可以被第三方内容影响**（联网检索的网页、
 *   工具返回的数据、被导入的笔记……）。
 *
 * 也就是说，AI 那条链路上的恶意 HTML 是**别人诱导模型生成的**，
 * 而不是用户自己写进去的。同一个渲染器，后者的危险高得多。
 * 抽成一份之后，收紧配置对所有调用点同时生效。
 *
 * ## 各项配置的理由
 *
 * - `html: false`：**不可改**。开启后 Markdown 里的原始 HTML 会被原样插入 DOM，
 *   配合 `v-html` 就是一个 XSS 入口。
 * - `linkify: true`：模型给的网址常常是裸文本，自动成链体验更好。
 * - `breaks: true`：单换行即换行。聊天场景下用户与模型都按这个直觉写。
 * - `highlight`：围栏代码块语法着色（见 lib/highlight.ts）。返回值已转义，
 *   fence 规则会包上 `<pre><code class="language-x">`。
 *
 * 链接协议由 markdown-it 默认的 `validateLink` 拦截（`javascript:` /
 * `vbscript:` / `file:` / `data:` 等）。
 *
 * > 图片未做特殊处理：本项目跑在 localhost，`Referer` 不泄露任何有用信息，
 * > 而 `<img>` 本身不执行脚本。若将来部署到公网，需要给外链图片加
 * > `referrerpolicy="no-referrer"` 或改成代理加载 —— 那会泄露「你看了哪条回复」。
 */
const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
  highlight: highlightFence,
});

/*
 * 外链一律新窗口打开，并带上 `noopener noreferrer`。
 *
 * 不加 `noopener` 的话，新页面能通过 `window.opener` 反向操作本页面
 * （经典的反向 tabnabbing）。对本地应用来说危害有限，
 * 但这是零成本的一行，没有理由省。
 */
/**
 * 从实例本身推导规则类型。
 *
 * 不从 `MarkdownIt.Renderer.RenderRule` 取：类型包里那个命名空间
 * 与默认导入**不绑定**，写出来会报「找不到命名空间」。
 * 从 `md.renderer.rules` 的索引签名推导不依赖导入形式，也不会因为
 * 类型包换写法而失效。
 */
type RenderRule = NonNullable<(typeof md.renderer.rules)[string]>;

const defaultLinkOpen: RenderRule =
  md.renderer.rules.link_open ??
  ((tokens, index, options, _env, self) => self.renderToken(tokens, index, options));

/**
 * 链接渲染规则：外链新窗口打开并带 `rel`。
 *
 * 显式标注成变量而不是内联箭头函数，是为了让参数拿到类型 ——
 * 内联赋值时上下文推断不生效，五个参数会全变成隐式 any。
 */
const linkOpenRule: RenderRule = (tokens, index, options, env, self) => {
  const token = tokens[index];
  if (token) {
    token.attrSet('target', '_blank');
    token.attrSet('rel', 'noopener noreferrer');
  }
  return defaultLinkOpen(tokens, index, options, env, self);
};

md.renderer.rules.link_open = linkOpenRule;

/*
 * 围栏代码块包一层 `.md-code` wrapper，并放一个复制按钮。
 *
 * 按钮是渲染器自己输出的固定字符串（不含任何用户内容），在 `html: false`
 * 的安全模型下是干净的；点击行为由 useCodeCopy 在容器上做事件委托 ——
 * `v-html` 里的元素无法绑定 Vue 事件。
 *
 * 复用默认 fence 规则生成 `<pre>…</pre>`（语言 class、highlight 壳的
 * 处理都在里面），外面只加壳，不重写解析逻辑。
 */
const defaultFence: RenderRule =
  md.renderer.rules.fence ??
  ((tokens, index, options, _env, self) => self.renderToken(tokens, index, options));

const fenceWithCopyRule: RenderRule = (tokens, index, options, env, self) => {
  const inner = defaultFence(tokens, index, options, env, self);
  return (
    `<div class="md-code">` +
    `<button type="button" class="md-code__copy" data-code-copy>复制</button>` +
    `${inner}</div>`
  );
};

md.renderer.rules.fence = fenceWithCopyRule;

/**
 * 把 Markdown 渲染为 HTML。
 *
 * ⚠️ 返回值只能交给 `v-html`。它**已经**过了上面那套配置的处理，
 * 不要再在调用点做「二次加工」（比如再拼一段字符串进去）。
 *
 * @param source Markdown 源文本
 * @returns 可直接交给 `v-html` 的 HTML
 */
export function renderMarkdown(source: string): string {
  if (!source) return '';
  return md.render(source);
}

/**
 * 把 Markdown 渲染为**单行** HTML（列表摘要用）。
 *
 * 不换行的原因：摘要通常放在固定高度的容器里，块级元素会把布局撑开。
 *
 * @param source Markdown 源文本
 * @returns 单行 HTML
 */
export function renderMarkdownInline(source: string): string {
  if (!source) return '';
  return md.renderInline(source);
}
