<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { WbButton, WbCheckbox, WbIcon, WbInput, toast } from '@workbench/ui';
import { api } from '../api/client';
import AuthStage from '../components/AuthStage.vue';
import { isDesktop } from '../lib/desktop-bridge';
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

/* ==================== 忘记密码 ==================== */

/** 是否展开「恢复码重置」表单（与登录表单互斥，同一张卡片里切换） */
const recoveryMode = ref(false);
const recoveryCode = ref('');
const recoveryPassword = ref('');
const recoveryConfirm = ref('');
const recoveryPending = ref(false);
const recoveryError = ref<string | null>(null);

/** 表单是否填齐（禁用到提交按钮，减少一次必然失败的往返） */
const recoveryReady = computed(
  () =>
    recoveryCode.value.trim() !== '' &&
    recoveryPassword.value !== '' &&
    recoveryConfirm.value !== '',
);

/** 是否桌面端：本机救援入口只在桌面端有意义（它要动本机数据与服务进程） */
const desktop = isDesktop();

/** 展开恢复码表单（清掉上一次的残留错误） */
function openRecovery(): void {
  recoveryError.value = null;
  recoveryMode.value = true;
}

/** 退回登录表单 */
function closeRecovery(): void {
  recoveryMode.value = false;
  recoveryError.value = null;
}

/**
 * 凭恢复码重置密码。
 *
 * 成功后服务端已作废该恢复码并销毁全部会话，这里清空表单、退回登录 ——
 * 让用户用新密码重新登录，而不是直接塞一个会话（他也说不清刚才改成功没有）。
 */
async function submitRecovery(): Promise<void> {
  recoveryError.value = null;

  if (recoveryPassword.value !== recoveryConfirm.value) {
    recoveryError.value = '两次输入的新密码不一致';
    return;
  }
  // 客户端只挡最明显的一类错误：完整强度规则由服务端判定（PASSWORD_RULE_HINT）
  if (recoveryPassword.value.length < 8) {
    recoveryError.value = '新密码至少 8 位，且需同时包含字母与数字';
    return;
  }

  recoveryPending.value = true;
  try {
    await api.post('/auth/reset-with-recovery', {
      recoveryCode: recoveryCode.value,
      newPassword: recoveryPassword.value,
    });

    recoveryCode.value = '';
    recoveryPassword.value = '';
    recoveryConfirm.value = '';
    recoveryMode.value = false;
    toast.success('密码已重置，请用新密码登录');
  } catch (err) {
    recoveryError.value = err instanceof Error ? err.message : '重置失败';
  } finally {
    recoveryPending.value = false;
  }
}

/**
 * 本机重置账户（桌面端兜底路径）。
 *
 * 与恢复码的区别：这条**会清空本地数据**（主进程执行前自动备份）——
 * 它对应的是「凭据与恢复码都丢了，从零开始」。
 */
async function resetLocalAccount(): Promise<void> {
  const bridge = window.__WORKBENCH_DESKTOP__;
  if (!bridge?.account) return;

  try {
    const done = await bridge.account.resetLocal();
    if (done) toast.success('账户已重置，请创建新的本地账户');
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '本机重置失败');
  }
}
</script>

<template>
  <!-- 装饰与顶部工具见 AuthStage（与初始化页共用同一套外壳） -->
  <AuthStage
    title="欢迎回来"
    :sub="recoveryMode ? '用恢复码重置密码，笔记与待办完整保留' : '登录你的个人工作台'"
  >
    <!-- ==================== 忘记密码：恢复码重置 ==================== -->
    <form v-if="recoveryMode" @submit.prevent="submitRecovery">
      <label class="field">
        <span class="field__label">恢复码</span>
        <WbInput
          v-model="recoveryCode"
          placeholder="XXXXX-XXXXX-XXXXX-XXXXX"
          autocomplete="off"
          aria-label="恢复码"
          :invalid="Boolean(recoveryError)"
        />
      </label>

      <label class="field">
        <span class="field__label">新密码</span>
        <WbInput
          v-model="recoveryPassword"
          type="password"
          placeholder="至少 8 位，需含字母与数字"
          autocomplete="new-password"
          aria-label="新密码"
        />
      </label>

      <label class="field">
        <span class="field__label">确认新密码</span>
        <WbInput
          v-model="recoveryConfirm"
          type="password"
          placeholder="再次输入新密码"
          autocomplete="new-password"
          aria-label="确认新密码"
        />
      </label>

      <p v-if="recoveryError" class="login-error">{{ recoveryError }}</p>

      <WbButton type="submit" size="lg" block :loading="recoveryPending" :disabled="!recoveryReady">
        重置密码
      </WbButton>

      <button class="recovery-back" type="button" @click="closeRecovery">← 返回登录</button>
    </form>

    <!-- ==================== 登录 ==================== -->
    <form v-else @submit.prevent="handleSubmit">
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
        <button class="login-forgot" type="button" @click="openRecovery">忘记密码？</button>
      </div>

      <!--
        服务不可达横幅：初始化探测连不上后端时会被静默降级到登录页，
        必须把真实原因说在明面上 —— 否则用户会对着登录框猜密码，
        而真正的问题是内置服务没起来（桌面端重启应用通常即可解决）。
      -->
      <div v-if="auth.backendUnreachable" class="backend-alert" role="alert">
        无法连接后端服务，请确认服务已启动；桌面端可尝试重启应用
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

      <!--
        桌面端兜底：恢复码也没了时的唯一自救入口。
        它会清空本地数据（主进程确认框讲明后果，且执行前自动备份），
        因此只在桌面端显示 —— 浏览器形态下这个动作由 pnpm reset-password 承担。
      -->
      <button v-if="desktop" class="login-local-reset" type="button" @click="resetLocalAccount">
        没有恢复码？本机重置账户
      </button>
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

/* 服务不可达横幅：与错误文案同色系但带底色，视觉上比一行小字更醒目 */
.backend-alert {
  margin-bottom: @space-3;
  padding: 9px 12px;
  border: 1px solid color-mix(in srgb, var(--wb-color-danger) 35%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--wb-color-danger) 8%, transparent);
  font-size: 12.5px;
  line-height: 1.6;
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

/* 「忘记密码？」与「记住我」同排：右对齐，弱化为链接而不是按钮 */
.login-forgot,
.recovery-back,
.login-local-reset {
  padding: 0;
  font-size: 12.5px;
  color: var(--wb-color-text-3);

  .focus-ring();

  &:hover {
    color: var(--wb-color-primary);
  }
}

/* 兜底入口常驻卡片底部，但只占一行、不与主按钮抢注意力 */
.login-local-reset {
  display: block;
  margin: @space-2 auto 0;
  font-size: 11.5px;
}

.recovery-back {
  display: block;
  margin: @space-4 auto 0;
}
</style>
