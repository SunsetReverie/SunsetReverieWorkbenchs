import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

/** 组件库样式目录（与 apps/web/vite.config.ts 的注入保持一致） */
const uiStyles = fileURLToPath(new URL('./styles/', import.meta.url));

export default defineConfig({
  plugins: [vue()],

  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts'],
  },

  css: {
    preprocessorOptions: {
      less: {
        // 与 web 端一致：注入 L1（tokens）与 mixin，组件 <style> 才能编译通过。
        // L2（theme-var.less）不注入 —— 它必须全应用只引一次。
        additionalData: `@import "${uiStyles}/tokens.less";\n@import "${uiStyles}/mixins.less";\n`,
        javascriptEnabled: true,
      },
    },
  },
});
