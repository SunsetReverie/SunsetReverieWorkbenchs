import type { IconName } from './icons/icons';

/**
 * 组件库共用的类型。
 *
 * 统一放在这里而不是每个组件各自的 types.ts：
 * 这些联合类型会被多个组件共享（如 variant 在 Button / Tag / Badge 上语义一致），
 * 分散定义会逐渐漂移出同义词 —— 而「不发明同义词」是组件 API 的第一原则。
 */

/** 控件尺寸：三档，不发明 `small` / `mini` / `tiny` 之类的别名 */
export type Size = 'sm' | 'md' | 'lg';

/** 按钮变体 */
export type ButtonVariant = 'primary' | 'glass' | 'ghost' | 'warning' | 'danger';

/** 标签 / 徽标的语义色 */
export type Tone = 'default' | 'blue' | 'purple' | 'pink' | 'green' | 'orange' | 'red';

/** 优先级（与后端的 todo.priority 对齐） */
export type Priority = 'high' | 'mid' | 'low';

/** 通用「值 + 文案」选项，用于分段控件 / 下拉等 */
export interface Option<T = string> {
  /** 选项值 */
  value: T;
  /** 展示文案 */
  label: string;
  /** 选项前的色点（可传 CSS 变量字符串，如 `var(--wb-tone-blue)`） */
  dotColor?: string;
  /** 是否禁用 */
  disabled?: boolean;
}

/**
 * 侧栏 / 横向导航项。
 *
 * 与 `MenuItem` 一样**不含业务语义**：`WbNav` 不认识「待办」「笔记」，
 * 它只知道「有一个叫某名字的入口，图标是什么、是否禁用、有没有角标」。
 * 路由跳转由调用方在 `navigate` 事件里决定，因此组件库不依赖 vue-router。
 */
export interface NavItem {
  /** 唯一标识，导航时回传 */
  key: string;
  /** 展示文案 */
  label: string;
  /** 图标 */
  icon?: IconName;
  /**
   * 原生链接地址。
   * 提供时渲染为 `<a>`，可被中键 / Cmd 点击在新标签页打开；
   * 不提供则渲染为 `<button>`（纯前端切换，如仪表盘内的分页签）。
   */
  href?: string;
  /** 禁用 */
  disabled?: boolean;
  /** 右侧角标文字（如未读数） */
  badge?: string;
  /** 角标语义色 */
  badgeTone?: 'primary' | 'danger';
}

/**
 * 下拉菜单项。
 *
 * 注意这里刻意**不含任何业务字段**（没有 `todoId`、`noteId`）——
 * 菜单只描述「长什么样、能不能点」，点击后做什么由调用方决定。
 */
export interface MenuItem {
  /** 唯一标识，点击时回传 */
  key: string;
  /** 展示文案 */
  label: string;
  /** 前置图标 */
  icon?: IconName;
  /** 危险操作（删除等），用警示色 */
  danger?: boolean;
  /** 禁用 */
  disabled?: boolean;
  /** 是否在本项之前插入分隔线（用于分组） */
  dividerBefore?: boolean;
  /**
   * 子菜单（**一层**，子项里再写 `children` 不会被渲染）。
   *
   * 带子项的项是「容器」：hover / 点击 / `→` 都只展开子菜单，
   * **不抛 `select`** —— 容器自身没有动作，抛出去只会让调用方
   * 收到一个它不认识的 key。
   */
  children?: MenuItem[];
}
