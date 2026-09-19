import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

/** packages/ui 的样式目录：把 L1 常量与 mixin 注入到每个组件样式块，避免逐文件 import */
const uiStyles = fileURLToPath(new URL('../../packages/ui/styles', import.meta.url));

export default defineConfig({
  plugins: [vue()],

  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },

  css: {
    preprocessorOptions: {
      less: {
        // 注入 L1（tokens）与 mixin：组件样式里可直接用 @bp-md / .glass()，无需逐个 import。
        // markdown.less 里的 .markdown-body() 由笔记预览与 Markdown 导出图片共用。
        // 注意：L2（theme-var.less，CSS 变量）**不在这里注入** —— 它必须全应用只引一次。
        additionalData:
          `@import "${uiStyles}/tokens.less";\n` +
          `@import "${uiStyles}/mixins.less";\n` +
          `@import "${uiStyles}/markdown.less";\n`,
        javascriptEnabled: true,
      },
    },
  },

  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      // 前端不写死后端地址，统一走相对路径 /api
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: false,
      },
    },
  },
});
