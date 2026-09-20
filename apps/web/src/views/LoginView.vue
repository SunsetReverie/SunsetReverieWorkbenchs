<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { WbButton, WbCheckbox, WbIcon, WbInput } from '@workbench/ui';
import AuthStage from '../components/AuthStage.vue';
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
  <!-- 装饰与顶部工具见 AuthStage（与初始化页共用同一套外壳） -->
  <AuthStage title="欢迎回来" sub="登录你的个人工作台">
    <form @submit.prevent="handleSubmit">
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
  </AuthStage>
</template>

<style scoped lang="less">
/* 舞台、漂浮球、玻璃卡与顶部工具的样式都在 AuthStage 里（两页共用） */

.login-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: @space-1 0 22px;
  font-size: 13px;
  color: var(--wb-color-text-2);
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
