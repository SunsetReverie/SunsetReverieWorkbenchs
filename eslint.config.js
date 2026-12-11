import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import pluginVue from 'eslint-plugin-vue';

/**
 * 依赖方向禁令（对应 docs/工程规范与交付.md §1.1）。
 * 用机器校验而不是靠自觉 —— 靠自觉一定会破。
 */
const NO_FRAMEWORK_OR_IO = [
  { group: ['fastify', 'fastify/*'], message: 'core 不得依赖 HTTP 框架' },
  {
    group: ['drizzle-orm', 'drizzle-orm/*', 'node:sqlite', 'node:fs', 'node:fs/*', 'node:path'],
    message: 'core 不得依赖数据库与文件系统（必须可被前端复用、可单测）',
  },
  { group: ['vue', 'vue/*', 'pinia', 'vue-router'], message: 'core 不得依赖前端框架' },
  {
    group: ['@workbench/ui', '@workbench/ui/*', '@workbench/platform', '@workbench/server'],
    message: 'core 不得依赖 ui / platform / server',
  },
];

const NO_UI_UPWARD = [
  {
    group: ['@workbench/core', '@workbench/core/*', '@workbench/platform', '@workbench/platform/*'],
    message: 'ui 是通用组件库，不得依赖业务逻辑与平台能力',
  },
  {
    group: ['@workbench/server', '@workbench/server/*', '@workbench/web', '@workbench/web/*'],
    message: 'ui 不得依赖应用层',
  },
];

const NO_CROSS_APP = [
  {
    group: ['@workbench/server', '@workbench/server/*'],
    message: 'apps/web 不得 import 后端代码；共享类型一律走 @workbench/shared',
  },
];

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      // electron-builder 产物：压缩后的前端资源不是源码，不参与 lint
      '**/release/**',
      // 打包时若 release 旧目录无法清理，会改用 release-final 作为新输出目录
      '**/release-final/**',
      '**/node_modules/**',
      '**/coverage/**',
      'DesignDrafts/**',
      'apps/server/drizzle/**',
      'data/**',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/recommended'],

  {
    files: ['**/*.vue'],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
        extraFileExtensions: ['.vue'],
        sourceType: 'module',
      },
    },
  },

  // ---- 依赖方向 ----
  {
    files: ['packages/core/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: NO_FRAMEWORK_OR_IO }],
      /**
       * core 是**同构包**（浏览器与 Node 都会跑），因此不能碰宿主环境专有的东西。
       *
       * 为什么需要这条：为了给 `URL` / `URLSearchParams` 拿到类型，
       * core 的 tsconfig 引入了整份 DOM lib（见 packages/core/tsconfig.json），
       * 副作用是 `document` / `window` 这些浏览器全局也能通过类型检查。
       * 用规则把口子堵上，否则「core 不依赖运行环境」这条纪律会静默失效 ——
       * 写的时候一切正常，直到服务端 import 它时在运行时炸掉。
       */
      'no-restricted-globals': [
        'error',
        { name: 'window', message: 'core 必须保持同构，不能依赖浏览器全局。' },
        { name: 'document', message: 'core 必须保持同构，不能依赖浏览器全局。' },
        { name: 'localStorage', message: 'core 必须保持同构，不能依赖浏览器全局。' },
        { name: 'sessionStorage', message: 'core 必须保持同构，不能依赖浏览器全局。' },
        { name: 'navigator', message: 'core 必须保持同构，不能依赖浏览器全局。' },
        { name: 'fetch', message: 'core 不做 IO；网络请求属于服务层。' },
      ],
    },
  },
  {
    files: ['packages/ui/**/*.{ts,vue}'],
    rules: { 'no-restricted-imports': ['error', { patterns: NO_UI_UPWARD }] },
  },
  {
    files: ['apps/web/**/*.{ts,vue}'],
    rules: { 'no-restricted-imports': ['error', { patterns: NO_CROSS_APP }] },
  },

  // ---- 通用规则 ----
  {
    rules: {
      // 基础组件名是 WbXxx，天然多词；这条对业务视图没有意义
      'vue/multi-word-component-names': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      // 显式 import 比自动引入更利于 strict TS 与依赖追踪
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
    },
  },

  // ---- TS / Vue 源码：放宽与语言特性冲突的规则 ----
  {
    files: ['**/*.{ts,vue}'],
    rules: {
      // TS 自己会报未定义标识符；在 .vue 的 <script setup> 里 ESLint 拿不到 DOM 全局类型
      'no-undef': 'off',
      // 属性换行、单行元素内容换行等纯排版规则交给 Prettier，
      // 两套格式化规则同时开启只会互相打架
      'vue/max-attributes-per-line': 'off',
      'vue/singleline-html-element-content-newline': 'off',
      'vue/html-self-closing': 'off',
      'vue/html-indent': 'off',
      'vue/attributes-order': 'off',
      /*
       * 引号也必须交给 Prettier。
       *
       * 这条是被一次真实的「格式化打架」找出来的：当属性值里本身含双引号时，
       * Prettier 会改用单引号（少转义、更可读），而本规则坚持双引号并把
       * 内容转义成 `&quot;` —— 两者互相覆盖，谁最后跑谁赢，
       * 于是同一个文件在每次提交时都会产生一次无意义的 diff。
       *
       * 保留它就是保留一场永不停歇的格式化战争，因此关掉。
       */
      'vue/html-quotes': 'off',
      /*
       * 同一个原因：Prettier 会在「标签属性很多、内容很短」时把内容换行，
       * 而本规则要求闭合括号紧跟内容。两者对同一段代码给出不同答案，
       * 于是每次跑完一个再跑另一个都会产生 diff。
       *
       * 这不是理论问题：本轮 `prettier --write .` 改了一行，
       * 紧接着 `eslint .` 就报了两条警告，指的正是同一处。
       */
      'vue/html-closing-bracket-newline': 'off',
      // 我们统一用 withDefaults 提供默认值，该规则识别不到那种写法
      'vue/require-default-prop': 'off',
    },
  },

  // ---- 脚本与配置文件放宽 ----
  {
    files: ['scripts/**/*.ts', '*.config.js', '*.config.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },

  // ---- Node 脚本：.mjs 由 Node 直接执行，补上 Node 全局以消除 no-undef 误报 ----
  {
    files: ['**/*.mjs'],
    languageOptions: {
      globals: {
        Buffer: 'readonly',
        console: 'readonly',
        process: 'readonly',
      },
    },
  },
);
