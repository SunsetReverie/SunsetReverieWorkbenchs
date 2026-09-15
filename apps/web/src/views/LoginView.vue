<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { WbButton, WbDivider, WbIcon, WbInput, WbSwitch } from '@workbench/ui';
import { useAuthStore } from '../stores/auth';

const router = useRouter();
const route = useRoute();
const auth = useAuthStore();

/** 密码输入值 */
const password = ref('');
/** 记住我（7 / 30 天，取决于服务端设置） */
const rememberMe = ref(true);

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

    <form class="login-card wb-glass" @submit.prevent="handleSubmit">
      <div class="login-logo">
        <WbIcon name="note" :size="26" />
      </div>

      <h1 class="login-title">欢迎回来</h1>
      <p class="login-sub">登录你的个人工作台</p>

      <label class="field">
        <span class="field__label">密码</span>
        <WbInput
          v-model="password"
          type="password"
          size="lg"
          placeholder="请输入密码"
          autocomplete="current-password"
          aria-label="密码"
          :invalid="Boolean(auth.error)"
        />
      </label>

      <div class="login-row">
        <span class="login-row__remember">
          <WbSwitch v-model="rememberMe" size="sm" label="记住我" />
          <span>记住我（30 天）</span>
        </span>
      </div>

      <p v-if="auth.error" class="login-error">{{ auth.error }}</p>

      <WbButton type="submit" size="lg" block :loading="auth.pending" :disabled="!password">
        进入工作台
        <template #icon>
          <WbIcon name="chevron-right" :size="17" />
        </template>
      </WbButton>

      <WbDivider spacing="sm" />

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
  padding: @space-7 @space-6 @space-5;
  text-align: center;
}

.login-logo {
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  margin: 0 auto @space-4;
  border-radius: @radius-md;

  background: var(--wb-gradient);
  color: var(--wb-color-on-primary);
  box-shadow: 0 10px 26px var(--wb-glow);
}

.login-title {
  font-size: @font-h1;
  font-weight: 800;
}

.login-sub {
  margin-top: 4px;
  font-size: 13px;
  color: var(--wb-color-text-3);
}

.field {
  display: block;
  margin-top: @space-5;
  text-align: left;
}

.field__label {
  display: block;
  margin-bottom: 6px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--wb-color-text-2);
}

.login-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: @space-4 0;
  font-size: 12.5px;
  color: var(--wb-color-text-2);
}

.login-row__remember {
  display: flex;
  align-items: center;
  gap: @space-2;
}

.login-error {
  margin-bottom: @space-3;
  font-size: 12.5px;
  color: var(--wb-color-danger);
}

.login-foot {
  font-size: 11.5px;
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
