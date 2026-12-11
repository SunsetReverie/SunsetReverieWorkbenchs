/**
 * Stylelint 配置 —— 只做一件事：**token 纪律**。
 *
 * 对应 docs/工程规范与交付.md §3.2 与 docs/设计系统与组件库.md §6.3 红线 1：
 * 业务与组件样式里禁止出现裸色值，唯一白名单是 packages/ui/styles/theme-var.less。
 *
 * 为什么值得单独配一个 linter：写死颜色的后果是切暗色主题时变成刺眼的白底黑字，
 * 而这类问题**只在特定配色下才肉眼可见**，靠 review 一定会漏。
 */
export default {
  customSyntax: 'postcss-less',
  ignoreFiles: [
    '**/node_modules/**',
    '**/dist/**',
    // electron-builder 产物：压缩后的样式不是源码，不参与 token 纪律检查
    '**/release/**',
    // 打包时若 release 旧目录无法清理，会改用 release-final 作为新输出目录
    '**/release-final/**',
    // 设计稿是视觉的唯一准绳，全量使用裸色值，不参与实现侧的纪律检查
    'DesignDrafts/**',
  ],
  rules: {
    'color-no-hex': true,
    'color-named': 'never',
    'declaration-property-value-disallowed-list': {
      '/^.*$/': ['/rgba?\\(/', '/hsla?\\(/'],
    },
  },
  overrides: [
    {
      // L2 语义令牌层：这里是唯一允许出现裸色值的地方（设计稿 token 的落地处）
      files: ['packages/ui/styles/theme-var.less'],
      rules: {
        'color-no-hex': null,
        'color-named': null,
        'declaration-property-value-disallowed-list': null,
      },
    },
    {
      // L1 原始值与 mixin 层：不含色值，但保留扩展余地
      files: ['packages/ui/styles/{tokens,mixins,reset,index}.less'],
      rules: {
        'color-named': null,
      },
    },
  ],
};
