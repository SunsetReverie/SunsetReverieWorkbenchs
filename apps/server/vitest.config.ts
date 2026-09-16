import { defineConfig } from 'vitest/config';

/**
 * 服务端单元测试配置。
 *
 * 目前只跑**纯逻辑**（备份策略这类不碰 IO 的函数）。
 * 需要数据库或 HTTP 的用例应当走 `app.inject()` 的集成测试，
 * 那要求每个用例准备一个临时的 DATA_DIR —— 值得做，但等真正需要时再补，
 * 而不是现在先搭一套没人用的脚手架。
 *
 * `environment: node`（默认）：服务端不存在 `window`，
 * 用 jsdom 只会掩盖「误用了浏览器全局」这类问题。
 */
export default defineConfig({
  test: {
    environment: 'node',
    env: { TZ: 'Asia/Shanghai' },
  },
});
