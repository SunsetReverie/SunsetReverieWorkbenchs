<script setup lang="ts">
import { ref } from 'vue';
import { ACCENT_DESCRIPTORS, type AccentKey } from '@workbench/shared';
import { WbIcon, WbIconButton, useClickOutside, useThemeStore } from '@workbench/ui';
import AppLogo from './AppLogo.vue';

/**
 * 认证舞台：登录页与首次初始化页共用的外壳。
 *
 * 两页的差别只有「表单字段 + 文案」，装饰与顶部工具完全一致 ——
 * 抽成组件而不是各写一份，是为了让「改一处装饰两页同时生效」，
 * 也避免两份样式慢慢漂移成看起来像但不是一套东西。
 *
 * 类名与结构对齐设计稿 login.html：漂浮玻璃球 + 右上角配色/主题切换 + 强玻璃卡。
 */
defineProps<{
  /** 卡片标题 */
  title: string;
  /** 标题下的说明文案 */
  sub: string;
}>();

/** 外观状态：与主界面顶栏共用同一份 */
const theme = useThemeStore();

/** 配色弹层是否展开 */
const paletteOpen = ref(false);
const paletteRef = ref<HTMLElement | null>(null);
useClickOutside(paletteRef, { enabled: paletteOpen, onClose: () => (paletteOpen.value = false) });

/**
 * 选择配色方案并收起弹层。
 *
 * @param key 配色 key
 */
function selectAccent(key: AccentKey): void {
  theme.setAccent(key);
  paletteOpen.value = false;
}
</script>

<template>
  <div class="auth-stage">
    <!-- 漂浮玻璃球：设计稿的主要装饰，实现时容易漏掉 -->
    <div class="orb orb--1" aria-hidden="true" />
    <div class="orb orb--2" aria-hidden="true" />
    <div class="orb orb--3" aria-hidden="true" />
    <div class="orb orb--4" aria-hidden="true" />

    <!-- 顶部工具：配色 + 主题（设计稿 login.html 右上角，与主界面顶栏同款交互） -->
    <div class="auth-top">
      <div ref="paletteRef" class="palette-wrap">
        <WbIconButton
          icon="palette"
          label="配色方案"
          :active="paletteOpen"
          @click="paletteOpen = !paletteOpen"
        />
        <div v-if="paletteOpen" class="palette-pop wb-glass">
          <button
            v-for="item in ACCENT_DESCRIPTORS"
            :key="item.key"
            class="acc-chip"
            :class="{ 'is-active': item.key === theme.accent }"
            type="button"
            @click="selectAccent(item.key)"
          >
            <!--
              每个色点的 data-accent 会就地重设该元素的 CSS 变量，
              因此 9 个点能同时显示各自的颜色，而 TS 侧不需要写任何色值。
            -->
            <i class="acc-chip__dot" :data-accent="item.key" />
            <span>{{ item.label }}</span>
            <WbIcon v-if="item.key === theme.accent" name="check" :size="13" />
          </button>
        </div>
      </div>

      <WbIconButton
        :icon="theme.isDark ? 'moon' : 'sun'"
        :label="theme.isDark ? '切换到浅色' : '切换到深色'"
        @click="theme.toggleTheme()"
      />
    </div>

    <div class="auth-card wb-glass">
      <div class="auth-logo">
        <AppLogo :size="34" tone="on-brand" />
      </div>

      <h1 class="auth-title">{{ title }}</h1>
      <p class="auth-sub">{{ sub }}</p>

      <slot />
    </div>
  </div>
</template>

<style scoped lang="less">
.auth-stage {
  position: relative;
  display: grid;
  place-items: center;
  min-height: 100vh;
  padding: @space-5;
  overflow: hidden;
}

/*
 * 桌面端自绘标题栏固定在顶部 32px，且 z-index 高于页面内容。
 * setup/login 是顶层路由，不经过 DefaultLayout，拿不到那边给 .shell 留的
 * padding-top；这里单独让卡片和右上工具避让，避免按钮被标题栏盖住。
 */
html[data-wb-platform='win32'] .auth-stage {
  padding-top: calc(32px + @space-5);
}

/* ---------- 漂浮玻璃球 ---------- */
/* 尺寸与延迟取自 design/css/style.css 的 .orb */
.orb {
  position: absolute;
  border-radius: 50%;
  background: linear-gradient(135deg, var(--wb-glass-hi-strong), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border);
  backdrop-filter: ~'blur(var(--wb-mat-blur-standard)) saturate(var(--wb-glass-saturate))';
  animation: wb-orb-bob @dur-orb-bob ease-in-out infinite;
  pointer-events: none;
}

.orb--1 {
  width: 120px;
  height: 120px;
  left: 14%;
  top: 18%;
}
.orb--2 {
  width: 66px;
  height: 66px;
  right: 18%;
  top: 24%;
  animation-delay: -3s;
}
.orb--3 {
  width: 88px;
  height: 88px;
  right: 26%;
  bottom: 16%;
  animation-delay: -6s;
}
.orb--4 {
  width: 46px;
  height: 46px;
  left: 24%;
  bottom: 22%;
  animation-delay: -4.5s;
}

@media (max-width: 640px) {
  .orb--1,
  .orb--3 {
    display: none;
  }
}

@keyframes wb-orb-bob {
  0%,
  100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-18px);
  }
}

/* ---------- 认证卡 ---------- */
.auth-card {
  /* 强玻璃：这是设计稿里材质最厚的一档 */
  .glass(strong);

  position: relative;
  z-index: @z-base;

  width: 100%;
  max-width: 400px;
  /* 40 / 36 / 32 取自 design 的 .login-card；36 不在间距 token 体系里，保留原值 */
  padding: @space-8 36px @space-7;
  /* 设计稿用 --r-xl（28px），覆盖 .glass() 默认的 radius-lg */
  border-radius: @radius-xl;
  text-align: center;
  animation: auth-fade-up 0.5s ease both;
}

/* 入场动效取自 design 的 fadeUp（reset.less 已全局适配 prefers-reduced-motion） */
@keyframes auth-fade-up {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.auth-logo {
  display: grid;
  place-items: center;
  width: 62px;
  height: 62px;
  margin: 0 auto 18px;
  border-radius: 20px;

  background: var(--wb-gradient);
  color: var(--wb-color-on-primary);
  box-shadow: 0 10px 26px var(--wb-glow);
}

.auth-title {
  font-size: 21px;
  font-weight: 800;
  letter-spacing: 0.4px;
}

.auth-sub {
  margin: 6px 0 26px;
  font-size: 13px;
  color: var(--wb-color-text-3);
}

/*
 * 表单字段样式。
 *
 * 字段写在插槽里（DOM 属于使用方），普通 scoped 规则够不到，
 * 因此用 :slotted() —— 两页不必各抄一份 label 样式。
 */
:slotted(.field) {
  display: block;
  margin-bottom: @space-4;
  text-align: left;
}

:slotted(.field__label) {
  display: block;
  margin-bottom: @space-2;
  font-size: 13px;
  font-weight: 600;
  color: var(--wb-color-text-2);
}

/* ---------- 顶部工具（配色 / 主题） ---------- */
.auth-top {
  position: absolute;
  top: @space-6;
  right: @space-6;
  z-index: @z-base;
  display: flex;
  gap: 10px; /* 设计稿原值，不在间距 token 体系里 */
}

/* 与上面的标题栏避让保持一致：工具按钮整体下移一个标题栏高度。 */
html[data-wb-platform='win32'] .auth-top {
  top: calc(32px + @space-6);
}

/* 配色弹层：与 DefaultLayout 顶栏同款（scoped 样式无法跨组件复用，此处为受控副本） */
.palette-wrap {
  position: relative;
}

.palette-pop {
  position: absolute;
  top: 46px;
  right: 0;
  z-index: @z-dropdown;

  width: 198px;
  padding: @space-2;
  display: flex;
  flex-direction: column;
  gap: 2px;

  border-radius: var(--wb-radius-md);
  animation: auth-pop-fade @dur-fast @ease-out both;
}

.acc-chip {
  display: flex;
  align-items: center;
  gap: @space-2;

  width: 100%;
  height: 36px;
  padding: 0 10px;
  border-radius: @radius-sm;

  font-size: 12.5px;
  color: var(--wb-color-text-2);
  text-align: left;

  transition: background @dur-fast @ease-out;

  .focus-ring();

  &:hover {
    background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
  }
}

.acc-chip.is-active {
  color: var(--wb-color-text-1);
  font-weight: 600;
  background: color-mix(in srgb, var(--wb-color-primary) 10%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--wb-color-primary) 40%, transparent);
}

.acc-chip__dot {
  width: 16px;
  height: 16px;
  flex: none;
  border-radius: 50%;
  background: var(--wb-accent-dot);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 35%);
}

@keyframes auth-pop-fade {
  from {
    opacity: 0;
    transform: translateY(-6px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
</style>
