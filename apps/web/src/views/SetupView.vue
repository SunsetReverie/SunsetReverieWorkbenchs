<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { DEFAULT_APPEARANCE, PASSWORD_RULE_HINT, passwordRuleError } from '@workbench/shared';
import { WbButton, WbIcon, WbInput, useThemeStore } from '@workbench/ui';
import AuthStage from '../components/AuthStage.vue';
import { useAuthStore } from '../stores/auth';
import { useSettingsStore } from '../stores/settings';

/**
 * 首次使用引导：创建本地账户。
 *
 * 存在的意义：命令行 `pnpm init-user` 对「拿到压缩包直接用」的人是一道门槛 ——
 * 忘了执行就只会在登录页反复试密码。这里把同一步搬到页面上，
 * 并由路由守卫在**未初始化时强制进入**，没有绕过的可能。
 *
 * 与 CLI 完全等价：同样是「显示名称 + 密码 → 写 users 表 → 建立会话」，
 * 两条路径产生的库结构一致，不存在只走某一条才对的隐藏状态。
 */

const router = useRouter();
const auth = useAuthStore();
const theme = useThemeStore();
const settings = useSettingsStore();

/**
 * 首次初始化时还没有服务端设置可同步，首屏只能读 localStorage。
 * 旧版本或旧项目可能留下非默认配色（比如海洋纯色），导致初始化页与
 * 进入后的服务端默认外观（极光渐变）不一致。这里显式回到默认配色，
 * 用户在页面上主动选择的配色仍会覆盖它，并在提交时写回服务端。
 */
onMounted(() => {
  theme.setAccent(DEFAULT_APPEARANCE.accent);
});

/** 显示名称（界面上的名字，非登录凭据） */
const displayName = ref('');
/** 密码 */
const password = ref('');
/** 确认密码 */
const confirm = ref('');
/** 本地校验错误（与后端错误合并展示） */
const localError = ref<string | null>(null);

/** 当前要展示的错误：本地校验优先，其次是后端返回 */
const message = computed(() => localError.value ?? auth.error);

/**
 * 提交初始化。
 *
 * 本地先做一次校验只是为了「不用等一个来回」，
 * 真正的规则以后端为准（同一份 PasswordRule）。
 */
async function handleSubmit(): Promise<void> {
  localError.value = null;

  const passwordProblem = passwordRuleError(password.value);
  if (passwordProblem) {
    localError.value = passwordProblem;
    return;
  }
  if (password.value !== confirm.value) {
    localError.value = '两次输入的密码不一致';
    return;
  }

  const created = await auth.setup({
    displayName: displayName.value.trim(),
    password: password.value,
  });
  if (!created) return;

  // 会话已建立：把初始化页上看到的外观写回服务端，
  // 否则路由守卫加载设置时会用默认值覆盖用户在引导页选的配色。
  // 保存失败不阻断进入主界面，本地外观仍然生效。
  await settings.persistAppearance();
  void router.push('/dashboard');
}
</script>

<template>
  <AuthStage title="初始化你的工作台" sub="首次使用 · 创建本地账户，数据只保存在这台电脑">
    <form @submit.prevent="handleSubmit">
      <label class="field">
        <span class="field__label">显示名称</span>
        <WbInput
          v-model="displayName"
          placeholder="本地用户"
          :maxlength="20"
          autocomplete="nickname"
          aria-label="显示名称"
        />
      </label>

      <label class="field">
        <span class="field__label">密码</span>
        <WbInput
          v-model="password"
          type="password"
          placeholder="请设置登录密码"
          autocomplete="new-password"
          aria-label="密码"
          :invalid="Boolean(message)"
        />
        <span class="setup-hint">{{ PASSWORD_RULE_HINT }}</span>
      </label>

      <label class="field">
        <span class="field__label">确认密码</span>
        <WbInput
          v-model="confirm"
          type="password"
          placeholder="再次输入密码"
          autocomplete="new-password"
          aria-label="确认密码"
          :invalid="Boolean(message)"
        />
      </label>

      <p v-if="message" class="setup-error">{{ message }}</p>

      <WbButton
        type="submit"
        size="lg"
        block
        class="setup-submit"
        :loading="auth.setupPending"
        :disabled="!password || !confirm"
      >
        创建并进入
        <WbIcon class="setup-submit__arrow" name="chevron-right" :size="17" />
      </WbButton>

      <p class="setup-foot">登录只校验密码 · 之后可在设置里修改名称与密码</p>
    </form>
  </AuthStage>
</template>

<style scoped lang="less">
/* 舞台、漂浮球、玻璃卡、顶部工具与 .field 的样式都在 AuthStage 里（两页共用） */

.setup-hint {
  display: block;
  margin-top: 6px;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
  text-align: left;
}

.setup-error {
  margin-bottom: @space-3;
  font-size: 12.5px;
  color: var(--wb-color-danger);
}

/* 尾随箭头：与登录页同款处理（原因见 LoginView 的注释） */
.setup-submit :deep(.wb-icon) {
  display: inline-block;
  margin-left: @space-2;
  vertical-align: -3px;
}

.setup-foot {
  margin-top: @space-6;
  font-size: 12px;
  color: var(--wb-color-text-3);
}
</style>
