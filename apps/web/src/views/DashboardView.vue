<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { WbAvatar, WbButton, WbCard, WbIcon, WbTag } from '@workbench/ui';
import { useAuthStore } from '../stores/auth';

const auth = useAuthStore();

/** 当前时间（每秒刷新，用于时钟卡片） */
const now = ref(new Date());

/** 每秒更新一次时钟；组件卸载时必须清掉，否则热更新会累积定时器 */
const timer = window.setInterval(() => (now.value = new Date()), 1000);
onBeforeUnmount(() => window.clearInterval(timer));

/** 按时段的问候语 */
const greeting = computed(() => {
  const hour = now.value.getHours();
  if (hour < 6) return '凌晨好';
  if (hour < 12) return '早上好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
});

/** 时钟展示 HH:mm */
const clockTime = computed(() =>
  now.value.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }),
);

/** 日期展示「9月15日 星期一」 */
const clockDate = computed(() =>
  now.value.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }),
);
</script>

<template>
  <div class="page-head">
    <div>
      <div class="page-title">仪表盘</div>
      <div class="page-sub">Phase 0 骨架 · 数据卡片将在后续阶段接入</div>
    </div>
    <WbButton variant="glass">
      <template #icon><WbIcon name="palette" :size="16" /></template>
      <RouterLink to="/dev/ui">组件与配色矩阵</RouterLink>
    </WbButton>
  </div>

  <div class="grid">
    <!-- Hero -->
    <WbCard class="hero">
      <div class="hero__inner">
        <WbAvatar :text="auth.user?.avatarText || 'X'" size="lg" />
        <div>
          <div class="hero__greet">{{ greeting }}，{{ auth.user?.displayName || '本地用户' }}</div>
          <div class="hero__sub">Phase 0 正在搭建设计系统与组件库 · 尚未接入业务数据</div>
        </div>
      </div>
    </WbCard>

    <!-- 时钟 -->
    <WbCard class="clock">
      <div class="clock__time">{{ clockTime }}</div>
      <div class="clock__date">{{ clockDate }}</div>
    </WbCard>

    <!-- 环境信息 -->
    <WbCard>
      <template #header>
        <div class="card-title">当前完成情况</div>
      </template>
      <ul class="checklist">
        <li><WbIcon name="check" :size="15" /> monorepo 与工具链</li>
        <li><WbIcon name="check" :size="15" /> 三层 token（L1/L2/L3）</li>
        <li><WbIcon name="check" :size="15" /> 9 套配色 × 4 档玻璃浓度</li>
        <li><WbIcon name="check" :size="15" /> 批 1 基础组件（12 个）</li>
        <li><WbIcon name="check" :size="15" /> useBreakpoint / useTheme / useScrollLock</li>
        <li><WbIcon name="check" :size="15" /> 首屏防闪烁内联脚本</li>
      </ul>
      <template #footer>
        <WbTag tone="orange">待办</WbTag>
        <WbTag tone="blue">笔记</WbTag>
        <WbTag tone="green">工具箱</WbTag>
        <WbTag tone="pink">番茄钟</WbTag>
      </template>
    </WbCard>

    <!-- 玻璃层级说明 -->
    <WbCard>
      <template #header>
        <div class="card-title">玻璃的两个层级</div>
      </template>
      <p class="note">
        <b>材质档位</b>由元素自身语义决定（本卡片为 standard），<b>不可切换</b>；
        <b>全局浓度</b>由顶栏切换，只缩放每档的基础模糊半径。 两者不是一回事 —— 这也是设计稿里
        30/24/14 与 26/15/36 两组数字并存的原因。
      </p>
      <template #footer>
        <WbButton variant="ghost" size="sm">
          <RouterLink to="/dev/ui">打开验收页</RouterLink>
        </WbButton>
      </template>
    </WbCard>
  </div>
</template>

<style scoped lang="less">
.page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: @space-4;
  flex-wrap: wrap;
  padding: @space-4 0 @space-5;
}

.page-title {
  font-size: @font-h1;
  font-weight: 800;
}

.page-sub {
  margin-top: 2px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.grid {
  display: grid;
  gap: var(--content-gap);
  grid-template-columns: 1fr;

  .bp-md({
    grid-template-columns: repeat(6, 1fr);
  });
  .bp-xl({
    grid-template-columns: repeat(12, 1fr);
  });
}

.hero {
  .bp-md({
    grid-column: span 6;
  });
  .bp-xl({
    grid-column: span 8;
  });
}

.hero__inner {
  display: flex;
  align-items: center;
  gap: @space-4;
}

.hero__greet {
  font-size: 18px;
  font-weight: 800;
}

.hero__sub {
  margin-top: 2px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.clock {
  text-align: center;

  .bp-md({
    grid-column: span 6;
  });
  .bp-xl({
    grid-column: span 4;
  });
}

.clock__time {
  font-size: 30px;
  font-weight: 800;
  letter-spacing: 1px;
}

.clock__date {
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.card-title {
  font-size: 14px;
  font-weight: 700;
}

.checklist {
  display: flex;
  flex-direction: column;
  gap: 9px;
  font-size: 13px;
  color: var(--wb-color-text-2);

  li {
    display: flex;
    align-items: center;
    gap: @space-2;
  }

  svg {
    color: var(--wb-color-success);
  }
}

.note {
  font-size: 13px;
  line-height: 1.7;
  color: var(--wb-color-text-2);

  b {
    color: var(--wb-color-text-1);
  }
}
</style>
