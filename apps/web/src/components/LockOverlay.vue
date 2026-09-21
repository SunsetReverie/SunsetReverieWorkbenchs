<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { WbAvatar, WbButton, WbIcon, WbInput, useFocusTrap, useScrollLock } from '@workbench/ui';

defineOptions({ name: 'LockOverlay' });

interface Props {
  /** 显示的用户名（锁屏要让用户知道「这是谁的会话」） */
  username?: string;
  /**
   * 头像地址（useAuthedImage 解析后的 object URL）。
   * 未设置或解析失败时为 null —— 回退到字符头像。
   */
  avatarSrc?: string | null;
  /** 正在校验密码 */
  pending?: boolean;
  /** 解锁失败原因 */
  errorMessage?: string | null;
  /** 会话已失效（此时应引导重新登录，而不是继续输密码） */
  sessionExpired?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  username: '',
  avatarSrc: null,
  pending: false,
  errorMessage: null,
  sessionExpired: false,
});

const emit = defineEmits<{
  /** 用户提交解锁 */
  unlock: [password: string];
  /** 放弃解锁，退出登录 */
  signout: [];
}>();

const cardRef = ref<HTMLElement | null>(null);
const password = ref('');

/**
 * 激活状态。
 *
 * 锁屏一旦渲染就处于激活态（父组件用 `v-if` 控制挂载），
 * 且**没有 Esc 关闭** —— 一个能被 Esc 绕过的锁等于没锁。
 */
const active = ref(true);

// 锁屏是遮罩，必须锁滚动；焦点陷阱保证 Tab 不会跑到背后的页面
useScrollLock(active);
useFocusTrap(cardRef, active);

onMounted(() => {
  // 自动聚焦密码框：锁屏的唯一任务就是输密码，别让用户再点一下
  cardRef.value?.querySelector<HTMLInputElement>('input')?.focus();
});

/** 提交解锁 */
function submit(): void {
  if (props.pending) return;
  emit('unlock', password.value);
}
</script>

<template>
  <div class="lock" role="alertdialog" aria-modal="true" aria-label="工作台已锁定">
    <div class="lock__mask" />

    <div ref="cardRef" class="lock__card wb-glass">
      <WbAvatar
        :src="avatarSrc ?? undefined"
        :text="username.slice(0, 1) || '我'"
        size="lg"
        :label="username || '当前用户'"
      />

      <h1 class="lock__title">已锁定</h1>
      <p class="lock__sub">
        {{ username ? `欢迎回来，${username}` : '长时间未操作，为保护你的数据已锁定' }}
      </p>

      <form v-if="!sessionExpired" class="lock__form" @submit.prevent="submit">
        <WbInput
          v-model="password"
          type="password"
          autocomplete="current-password"
          aria-label="密码"
          placeholder="输入密码解锁"
          icon="lock"
          :invalid="Boolean(errorMessage)"
          :disabled="pending"
        />
        <p v-if="errorMessage" class="lock__error" role="alert">{{ errorMessage }}</p>

        <WbButton type="submit" block :loading="pending">
          {{ pending ? '正在解锁…' : '解锁' }}
        </WbButton>
      </form>

      <div v-else class="lock__expired">
        <p class="lock__error" role="alert">{{ errorMessage }}</p>
        <WbButton block @click="emit('signout')">
          <template #icon><WbIcon name="logout" :size="15" /></template>
          重新登录
        </WbButton>
      </div>

      <!-- 忘记密码时的逃生口：单用户本地应用，唯一的出路是回登录页重置 -->
      <button v-if="!sessionExpired" class="lock__signout" type="button" @click="emit('signout')">
        忘记密码？退出登录
      </button>
    </div>
  </div>
</template>

<style scoped lang="less">
.lock {
  position: fixed;
  inset: 0;
  z-index: @z-lock;

  display: grid;
  place-items: center;
  padding: @space-4;
}

.lock__mask {
  position: absolute;
  inset: 0;
  background: color-mix(in srgb, var(--wb-color-text-1) 40%, transparent);
  backdrop-filter: blur(6px);
}

.lock__card {
  /* 锁屏用「强玻璃」：这是全应用最需要保证可读性的界面 */
  .glass(strong);

  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: @space-2;

  width: 100%;
  max-width: 320px;
  padding: @space-7 @space-5;
  border-radius: var(--wb-radius-xl);
}

.lock__title {
  margin-top: @space-2;
  font-size: 19px;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.lock__sub {
  margin-bottom: @space-3;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
  text-align: center;
}

.lock__form,
.lock__expired {
  display: flex;
  flex-direction: column;
  gap: @space-2;
  width: 100%;
}

.lock__error {
  margin: 0;
  font-size: 12px;
  color: var(--wb-color-danger);
}

.lock__signout {
  margin-top: @space-4;
  padding: @space-1 @space-2;
  border-radius: @radius-sm;

  font-size: 12px;
  color: var(--wb-color-text-3);

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }
}
</style>
