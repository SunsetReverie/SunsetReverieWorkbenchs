import { fileURLToPath, URL } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

/** packages/ui 的样式目录（与 vite.config.ts 保持一致） */
const uiStyles = fileURLToPath(new URL('../../packages/ui/styles', import.meta.url));

/**
 * 前端单元测试配置。
 *
 * 只跑 store 层的逻辑测试，**不跑组件** —— 组件行为在 `packages/ui` 那侧测
 * （那边有完整的 @vue/test-utils 环境），应用层再测一遍是重复劳动。
 * 这里关心的是「状态机与持久化的组合是否正确」，那才是应用层独有的风险。
 *
 * 但 `vue()` 插件与 less 注入仍然必须配：store 会间接导入 `@workbench/ui`，
 * 而那个包里有 `.vue` 文件。少了插件会报
 * 「content contains invalid JS syntax. Install @vitejs/plugin-vue」——
 * 报错指向 `.vue` 文件，很容易误以为是组件本身写坏了。
 */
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
        // 与 vite.config.ts 同样注入 L1 常量与 mixin，否则组件样式块里的 @space-* 会未定义
        additionalData: `@import "${uiStyles}/tokens.less";\n@import "${uiStyles}/mixins.less";\n`,
        javascriptEnabled: true,
      },
    },
  },

  test: {
    environment: 'jsdom',
    // 显式钉住时区，理由同 packages/core：按本地日的逻辑必须与非零偏移一起测
    env: { TZ: 'Asia/Shanghai' },
  },
});
