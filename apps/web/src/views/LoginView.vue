<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ACCENT_DESCRIPTORS, type AccentKey } from '@workbench/shared';
import {
  WbButton,
  WbCheckbox,
  WbIcon,
  WbIconButton,
  WbInput,
  useClickOutside,
  useThemeStore,
} from '@workbench/ui';
import { useAuthStore } from '../stores/auth';

const router = useRouter();
const route = useRoute();
const auth = useAuthStore();
/** 外观状态：登录页右上角的配色 / 主题切换与主界面顶栏共用同一份 */
const theme = useThemeStore();

/** 密码输入值 */
const password = ref('');
/** 记住我（7 / 30 天，取决于服务端设置） */
const rememberMe = ref(true);

/** 配色弹层是否展开 */
const paletteOpen = ref(false);
const paletteRef = ref<HTMLElement | null>(null);
useClickOutside(paletteRef, { enabled: paletteOpen, onClose: () => (paletteOpen.value = false) });

/** 选择配色方案并收起弹层 */
function selectAccent(key: AccentKey): void {
  theme.setAccent(key);
  paletteOpen.value = false;
}

/**
 * 提交登录。
 *
 * 登录成功后跳到 `?redirect=` 指定的目标，没有则回仪表盘 ——
 * 这样「访问受保护页面 → 被拦到登录页 → 登录」的路径不会丢失意图。
 */
async function handleSubmit(): Promise<void> {
  if (!password.value) return;
  const ok = await auth.login(password.value, rememberMe.value);
  if (ok) {
    const redirect = route.query.redirect;
    void router.push(typeof redirect === 'string' ? redirect : '/dashboard');
  }
}
</script>

<template>
  <div class="login-stage">
    <!-- 漂浮玻璃球：登录页的主要装饰，实现时容易漏掉 -->
    <div class="orb orb--1" aria-hidden="true" />
    <div class="orb orb--2" aria-hidden="true" />
    <div class="orb orb--3" aria-hidden="true" />
    <div class="orb orb--4" aria-hidden="true" />

    <!-- 顶部工具：配色 + 主题（设计稿 login.html 右上角，与主界面顶栏同款交互） -->
    <div class="login-top">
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

    <form class="login-card wb-glass" @submit.prevent="handleSubmit">
      <div class="login-logo">
        <WbIcon name="note-text" :size="30" />
      </div>

      <h1 class="login-title">欢迎回来</h1>
      <p class="login-sub">登录你的个人工作台</p>

      <label class="field">
        <span class="field__label">密码</span>
        <WbInput
          v-model="password"
          type="password"
          placeholder="请输入密码"
          autocomplete="current-password"
          aria-label="密码"
          :invalid="Boolean(auth.error)"
        />
      </label>

      <div class="login-row">
        <WbCheckbox v-model="rememberMe">记住我（30 天）</WbCheckbox>
      </div>

      <p v-if="auth.error" class="login-error">{{ auth.error }}</p>

      <WbButton
        type="submit"
        size="lg"
        block
        class="login-submit"
        :loading="auth.pending"
        :disabled="!password"
      >
        进入工作台
        <WbIcon class="login-submit__arrow" name="chevron-right" :size="17" />
      </WbButton>

      <p class="login-foot">单用户模式 · 数据保存在本机</p>

      <RouterLink class="login-devlink" to="/dev/ui">查看组件与配色矩阵 →</RouterLink>
    </form>
  </div>
</template>

<style scoped lang="less">
.login-stage {
  position: relative;
  display: grid;
  place-items: center;
  min-height: 100vh;
  padding: @space-5;
  overflow: hidden;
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

/* ---------- 登录卡 ---------- */
.login-card {
  /* 强玻璃：登录卡是设计稿里材质最厚的一档 */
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
  animation: login-fade-up 0.5s ease both;
}

/* 入场动效取自 design 的 fadeUp（reset.less 已全局适配 prefers-reduced-motion） */
@keyframes login-fade-up {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.login-logo {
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

.login-title {
  font-size: 21px;
  font-weight: 800;
  letter-spacing: 0.4px;
}

.login-sub {
  margin: 6px 0 26px;
  font-size: 13px;
  color: var(--wb-color-text-3);
}

.field {
  display: block;
  margin-bottom: @space-4;
  text-align: left;
}

.field__label {
  display: block;
  margin-bottom: @space-2;
  font-size: 13px;
  font-weight: 600;
  color: var(--wb-color-text-2);
}

.login-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: @space-1 0 22px;
  font-size: 13px;
  color: var(--wb-color-text-2);
}

/* ---------- 顶部工具（配色 / 主题） ---------- */
.login-top {
  position: absolute;
  top: @space-6;
  right: @space-6;
  z-index: @z-base;
  display: flex;
  gap: 10px; /* 设计稿原值，不在间距 token 体系里 */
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
  animation: login-pop-fade @dur-fast @ease-out both;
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

@keyframes login-pop-fade {
  from {
    opacity: 0;
    transform: translateY(-6px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.login-error {
  margin-bottom: @space-3;
  font-size: 12.5px;
  color: var(--wb-color-danger);
}

/* 尾随箭头：WbButton 的 #icon 插槽固定在文字前，登录按钮的箭头在设计稿里在文字后，
   因此放进默认插槽。全局 reset 把 svg 设为 display: block（会强制换行），
   这里必须改回行内排列才能与文字同行 */
.login-submit :deep(.wb-icon) {
  display: inline-block;
  margin-left: @space-2;
  vertical-align: -3px;
}

.login-foot {
  margin-top: @space-6;
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.login-devlink {
  display: block;
  margin-top: @space-2;
  font-size: 11.5px;
  color: var(--wb-color-text-3);

  &:hover {
    color: var(--wb-color-primary);
  }
}
</style>
