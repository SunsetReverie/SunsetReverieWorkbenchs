<script setup lang="ts">
import { computed } from 'vue';

defineOptions({ name: 'WbRing' });

/**
 * 环形进度。
 *
 * **数据驱动，不绑定业务语义**（见 docs/设计系统与组件库.md §4.3）：
 * 组件只认识 `percent` 与两行文案，不知道「待办完成率」这种东西 ——
 * 将来做自定义图表时同一批渲染组件可以继续用，不必重写。
 *
 * 实现上用 **CSS conic-gradient + mask**，而不是 SVG 的 `stroke-dasharray`：
 * - 不需要 `<defs>` 里那套渐变 id，也就绕开了设计稿里
 *   「全局 querySelectorAll 改 stop-color」的反模式（见 §5.1）；
 * - 换配色时浏览器直接重算渐变，零 JS 参与；
 * - 轨道与进度层都是纯 CSS，缩放不糊。
 */
interface Props {
  /** 进度百分比（0~100，超出会被夹紧） */
  percent: number;
  /** 直径（px） */
  size?: number;
  /** 环宽（px） */
  thickness?: number;
  /** 中心主文案（如「65%」） */
  centerLabel?: string;
  /** 中心副文案（如「13 / 20」） */
  centerSubLabel?: string;
  /**
   * 无障碍描述。
   * 环本身是图形，读屏用户拿不到任何信息，必须给一句完整的话
   * （如「今日进度 65%，13 项中已完成 8 项」）。
   */
  ariaLabel?: string;
}

const props = withDefaults(defineProps<Props>(), {
  size: 120,
  thickness: 8,
  centerLabel: '',
  centerSubLabel: '',
  ariaLabel: '',
});

/** 夹紧到 0~100，避免传入 -5 或 130 时渐变计算出古怪的结果 */
const clamped = computed(() => Math.min(100, Math.max(0, props.percent)));

/** 尺寸与环宽通过 CSS 变量下发，样式里不必再算 Less 表达式 */
const rootStyle = computed(() => ({
  '--wb-ring-size': `${props.size}px`,
  '--wb-ring-thickness': `${props.thickness}px`,
  '--wb-ring-percent': `${clamped.value}`,
}));
</script>

<template>
  <div class="wb-ring" :style="rootStyle" role="img" :aria-label="ariaLabel || `${clamped}%`">
    <div class="wb-ring__track" />
    <div class="wb-ring__value" />

    <div v-if="centerLabel || centerSubLabel || $slots.default" class="wb-ring__center">
      <span v-if="centerLabel" class="wb-ring__num">{{ centerLabel }}</span>
      <span v-if="centerSubLabel" class="wb-ring__sub">{{ centerSubLabel }}</span>
      <slot />
    </div>
  </div>
</template>

<style scoped lang="less">
.wb-ring {
  position: relative;
  flex: none;
  width: var(--wb-ring-size);
  height: var(--wb-ring-size);
}

.wb-ring__track,
.wb-ring__value {
  position: absolute;
  inset: 0;
  border-radius: 50%;
}

/* 轨道：中性色，避免与进度色混淆 */
.wb-ring__track {
  background: color-mix(in srgb, var(--wb-color-text-3) 20%, transparent);
  mask: radial-gradient(
    farthest-side,
    transparent calc(100% - var(--wb-ring-thickness)),
    #000 calc(100% - var(--wb-ring-thickness))
  );
}

/**
 * 进度环：conic-gradient 沿环铺色，再用同样的 mask 挖成圆环。
 * `from -90deg` 让起点落在 12 点方向（默认在 3 点，不符合进度环的直觉）。
 *
 * 三色取品牌渐变 token（primary → primary-2 → primary-3，与 --wb-gradient
 * 同源同序）：设计稿的 .ring .val 就是这条渐变。三个色标压缩在 0 ~ percent
 * 区间内 —— 任何进度下弧上都呈现完整的三色渐变，其余部分透明露出轨道；
 * percent 为 0 时整环透明，不会出现「0% 却画满一圈」的怪态
 * （透明段必须跟着 percent 走：conic 的 100% 就是起点，写死在终点等于没有）。
 */
.wb-ring__value {
  background: conic-gradient(
    from -90deg,
    var(--wb-color-primary) 0%,
    var(--wb-color-primary-2) calc(var(--wb-ring-percent) * 0.55%),
    var(--wb-color-primary-3) calc(var(--wb-ring-percent) * 1%),
    transparent calc(var(--wb-ring-percent) * 1%)
  );
  mask: radial-gradient(
    farthest-side,
    transparent calc(100% - var(--wb-ring-thickness)),
    #000 calc(100% - var(--wb-ring-thickness))
  );
  transition: background @dur-slow @ease-out;
}

.wb-ring__center {
  position: absolute;
  inset: 0;

  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
}

.wb-ring__num {
  /* 设计稿 .ring-num：20px / 800 */
  font-size: 20px;
  font-weight: 800;
  line-height: 1.1;
  color: var(--wb-color-text-1);
}

.wb-ring__sub {
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

@media (prefers-reduced-motion: reduce) {
  .wb-ring__value {
    transition: none;
  }
}
</style>
