/**
 * @workbench/ui
 *
 * 自研玻璃拟态组件库 + 设计系统。三层结构：
 *   L1 tokens（styles/tokens.less，编译期常量）
 *   L2 theme（styles/theme-var.less，CSS 变量）
 *   L3 组件（components/*，零业务语义）
 *
 * 依赖方向：ui → shared（仅类型与纯常量）。**不允许**依赖 core / platform。
 * 样式入口由使用方单独引入：`import '@workbench/ui/styles/index.less'`
 */

// ---- 设计系统运行时 ----
export * from './theme';
export * from './composables';
export type * from './types';
export { ICONS, ICON_NAMES, type IconName } from './icons/icons';

// ---- 命令式反馈（toast / message / notification / confirmDialog）----
// 宿主组件 WbFeedbackHost 也必须从 @workbench/ui 解构出来，在 App.vue 挂一次。
export * from './feedback';

// ---- L2 基础组件 ----
// 布局与容器
export { default as WbCard } from './components/card/WbCard.vue';
export { default as WbDivider } from './components/divider/WbDivider.vue';
export { default as WbEmpty } from './components/empty/WbEmpty.vue';
export { default as WbSkeleton } from './components/skeleton/WbSkeleton.vue';
export { default as WbLoading } from './components/loading/WbLoading.vue';
// 基础控件
export { default as WbAvatar } from './components/avatar/WbAvatar.vue';
export { default as WbBadge } from './components/badge/WbBadge.vue';
export { default as WbButton } from './components/button/WbButton.vue';
export { default as WbIconButton } from './components/button/WbIconButton.vue';
export { default as WbCheckbox } from './components/checkbox/WbCheckbox.vue';
export { default as WbDateInput } from './components/date-input/WbDateInput.vue';
export { default as WbCalendar } from './components/calendar/WbCalendar.vue';
export { default as WbDatePicker } from './components/date-picker/WbDatePicker.vue';
export { default as WbTimePicker } from './components/time-picker/WbTimePicker.vue';
export { default as WbInput } from './components/input/WbInput.vue';
export { default as WbPill } from './components/pill/WbPill.vue';
export { default as WbSegmented } from './components/segmented/WbSegmented.vue';
export { default as WbSelect } from './components/select/WbSelect.vue';
export { default as WbSwitch } from './components/switch/WbSwitch.vue';
export { default as WbTag } from './components/tag/WbTag.vue';
export { default as WbTextarea } from './components/textarea/WbTextarea.vue';
// 展示
export { default as WbIcon } from './components/icon/WbIcon.vue';
export { default as WbKbd } from './components/kbd/WbKbd.vue';
// 数据展示（通用渲染器：只吃 { label, value }，不绑定业务语义）
export { default as WbRing } from './components/ring/WbRing.vue';
// 导航
export { default as WbNav } from './components/nav/WbNav.vue';
// 浮层与遮罩
export { default as WbTooltip } from './components/tooltip/WbTooltip.vue';
export { default as WbPopover } from './components/popover/WbPopover.vue';
export { default as WbDropdown } from './components/dropdown/WbDropdown.vue';
export { default as WbContextMenu } from './components/context-menu/WbContextMenu.vue';
export { default as WbMenuList } from './components/menu/WbMenuList.vue';
export { default as WbModal } from './components/modal/WbModal.vue';
export { default as WbDrawer } from './components/drawer/WbDrawer.vue';
