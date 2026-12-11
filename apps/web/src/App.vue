<script setup lang="ts">
import { RouterView } from 'vue-router';
import { WbFeedbackHost } from '@workbench/ui';
import DesktopTitleBar from './components/DesktopTitleBar.vue';

/**
 * 应用根组件。
 *
 * 负责三件事：
 * 1. 渲染极光背景层（底色渐变 + 四色光斑**同层**承载，z-index: -2）；
 * 2. 挂载命令式反馈的宿主 —— **少挂这一次，全站 toast / notification /
 *    confirmDialog 都会静默消失**（调用成功、无报错、界面毫无反应）；
 * 3. 提供路由出口。
 *
 * ⚠️ 底色绝不能铺到 `body` 上 —— 那会盖死 z-index 为负的光斑，
 * 而且不报错、DOM 正常，只能靠像素比对发现。详见 docs/落地陷阱与验收清单.md §1。
 */
</script>

<template>
  <!-- Windows 桌面端的自绘标题栏；浏览器与 macOS 下不渲染 -->
  <DesktopTitleBar />

  <div class="wb-bg" aria-hidden="true">
    <div class="wb-blob wb-blob--1" />
    <div class="wb-blob wb-blob--2" />
    <div class="wb-blob wb-blob--3" />
    <div class="wb-blob wb-blob--4" />
  </div>

  <RouterView />

  <!-- 命令式反馈的渲染宿主：必须有且只有一次 -->
  <WbFeedbackHost />
</template>
