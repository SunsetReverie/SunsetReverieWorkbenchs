import { defineConfig } from 'vitest/config';

/**
 * core 的测试配置。
 *
 * 唯一的目的：**把时区钉死**。
 *
 * 时间相关的逻辑（「今天」的边界、连续天数、按本地日聚合）在不同时区下
 * 结果是不同的。如果测试跟着运行机器的时区走，那么：
 * - 在 UTC 的 CI 上，本地日与 UTC 日恰好相同 → 「按时区分组」的测试
 *   **全绿但仍然漏掉这个 bug**；
 * - 换一台机器可能突然红掉，而原因看起来与代码无关。
 *
 * 因此显式指定 Asia/Shanghai（UTC+8）：偏移非零，本地日与 UTC 日的差异
 * 才能被真正测出来。配套还有一条自检断言（见 test/pomodoro.test.ts），
 * 万一这个设置没生效，它会直接失败，而不是让边界测试静默通过。
 */
export default defineConfig({
  test: {
    env: {
      TZ: 'Asia/Shanghai',
    },
  },
});
