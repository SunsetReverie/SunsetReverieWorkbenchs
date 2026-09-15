/**
 * 命令式反馈四件套。
 *
 * 分工（**不要用混**，否则同一个提示会出现两种行为）：
 *
 * | API | 场景 | 关键差异 |
 * |---|---|---|
 * | `toast` | 单次、轻量的一次性反馈 | 自动消失，同屏上限 5 条 |
 * | `message` | 会被反复触发的反馈 | 支持逻辑键，同键**原地更新**而非叠加 |
 * | `notification` | 需要知道、可能需要处理 | 带标题与操作按钮，停留更久或常驻 |
 * | `confirmDialog` | 需要用户确认 | 返回 `Promise<boolean>` |
 *
 * 这些 API 都写在**模块级**，因此可以在 store、路由守卫、axios 拦截器里直接调用，
 * 不需要组件实例。渲染由 `<WbFeedbackHost />` 负责（挂在 `App.vue`）。
 *
 * ⚠️ 忘记挂 `<WbFeedbackHost />` 的后果是**提示全部静默消失** ——
 * 调用成功、无报错、界面毫无反应。这是本项目最容易漏的一次性配置。
 */
export * from './queue';
export * from './toast';
export * from './message';
export * from './notification';
export * from './confirm';
export { default as WbFeedbackHost } from './WbFeedbackHost.vue';
