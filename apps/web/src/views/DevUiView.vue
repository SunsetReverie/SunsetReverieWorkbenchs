<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  ACCENT_DESCRIPTORS,
  GLASS_DESCRIPTORS,
  type AccentKey,
  type GlassLevel,
} from '@workbench/shared';
import {
  ICON_NAMES,
  WbAvatar,
  WbBadge,
  WbButton,
  WbCard,
  WbCheckbox,
  WbContextMenu,
  WbDivider,
  WbDrawer,
  WbDropdown,
  WbEmpty,
  WbIcon,
  WbIconButton,
  WbInput,
  WbDateInput,
  WbDatePicker,
  WbKbd,
  WbLoading,
  WbModal,
  WbNav,
  WbPill,
  WbPopover,
  WbRing,
  WbSegmented,
  WbSkeleton,
  WbSwitch,
  WbTag,
  WbTextarea,
  WbTooltip,
  confirmDialog,
  message,
  notification,
  toast,
  useBreakpoint,
  useThemeStore,
  type MenuItem,
  type NavItem,
  type Tone,
} from '@workbench/ui';

/**
 * 组件与配色矩阵 —— 设计系统的**验收页**。
 *
 * 它的存在意义：把「亮暗 × 9 套配色 × 4 档玻璃」的变化集中在**一屏之内**，
 * 这样「某个配色下某块不跟着变」这类只有肉眼在特定配色下才能发现的问题
 * 才可能被及时发现。每批组件完成后都要在这里逐格切一遍再算通过。
 *
 * 技巧：`data-accent` / `data-theme` / `data-glass` 都写在**属性选择器**上，
 * 因此可以嵌在任意元素上就地重设 CSS 变量 —— 所以 9 套配色能在同一屏并排展示，
 * 而不需要真的切换整个页面。
 */

const theme = useThemeStore();
const { bp } = useBreakpoint();

/** 当前玻璃浓度的双向绑定 */
const glassLevel = computed({
  get: () => theme.glass,
  set: (value: string) => theme.setGlass(value as GlassLevel),
});

/** 当前主题模式的双向绑定 */
const themeMode = computed({
  get: () => theme.mode,
  set: (value: string) => theme.setTheme(value as typeof theme.mode),
});

const THEME_OPTIONS = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'auto', label: '跟随系统' },
];

const GLASS_OPTIONS = GLASS_DESCRIPTORS.map((item) => ({ value: item.key, label: item.label }));

/** 标签的 7 种语义色 */
const TONES: Tone[] = ['default', 'blue', 'purple', 'pink', 'green', 'orange', 'red'];

/** 输入框演示值 */
const inputValue = ref('可清空的输入框');
/** 多行输入框演示值 */
const textareaValue = ref('多行文本：根节点是 div，聚焦要用组件暴露的 focus()。');
/** 开关演示值 */
const switchValue = ref(true);
/** 分段控件演示值 */
const segmentedValue = ref('month');
const SEGMENTED_OPTIONS = [
  { value: 'week', label: '本周' },
  { value: 'month', label: '本月' },
  { value: 'year', label: '本年' },
];

/* ---- 新增组件的演示状态 ---- */

/** 复选框演示值 */
const checkboxValue = ref(true);
/** 半选态演示值 */
const checkboxIndeterminate = ref(true);

/** 弹窗 / 抽屉的展开状态 */
const modalOpen = ref(false);
const drawerOpen = ref(false);

/** 导航项演示（刻意使用非业务词汇，验证组件不认识业务语义） */
const demoNavItems: NavItem[] = [
  { key: 'alpha', label: '第一项', icon: 'dashboard', badge: '3' },
  { key: 'beta', label: '第二项', icon: 'note', badge: '12', badgeTone: 'danger' },
  { key: 'gamma', label: '第三项', icon: 'tools', href: '#gamma' },
  { key: 'delta', label: '已禁用', icon: 'settings', disabled: true },
];
/** 导航激活项（用带子路径的值验证前缀匹配） */
const navActive = ref('beta/123');

/** 下拉菜单项演示 */
const demoMenuItems: MenuItem[] = [
  { key: 'edit', label: '编辑', icon: 'edit' },
  { key: 'copy', label: '创建副本', icon: 'plus' },
  { key: 'export', label: '导出', icon: 'download', dividerBefore: true },
  // 子菜单演示：hover（或点击 / →）在右侧展开
  {
    key: 'priority',
    label: '优先级',
    icon: 'star',
    children: [
      { key: 'priority:high', label: '高优先级', icon: 'check' },
      { key: 'priority:mid', label: '中优先级' },
      { key: 'priority:low', label: '低优先级' },
    ],
  },
  { key: 'delete', label: '删除', icon: 'trash', danger: true, dividerBefore: true },
  { key: 'locked', label: '不可用项', icon: 'close', disabled: true },
];

/** 下拉选中结果，用来证明事件回传正常 */
const lastPicked = ref('（还没选过）');

/** 胶囊筛选演示值 */
const pillValue = ref('today');
/** 胶囊选项（文案里带计数，验证它只是文本、不参与逻辑） */
const PILL_OPTIONS = [
  { value: 'all', label: '全部 12' },
  { value: 'today', label: '今天 3' },
  { value: 'overdue', label: '逾期 1' },
  { value: 'disabled', label: '禁用项', disabled: true },
];

/** 日期演示值：默认给今天，便于观察本地时区的解析是否正确 */
const dateValue = ref<number | null>(new Date(new Date().toDateString()).getTime());
const dateTimeValue = ref<number | null>(Date.now());
/** 自绘选择器演示值（含时刻） */
const pickerValue = ref<number | null>(Date.now());

/**
 * 下拉选中。
 * @param key 菜单项 key
 */
function onMenuSelect(key: string): void {
  lastPicked.value = key;
  message.success(`选中了：${key}`, 'devui-menu');
}

/** 演示用右键菜单实例 */
const demoContextMenuRef = ref<InstanceType<typeof WbContextMenu> | null>(null);

/**
 * 在演示区右键打开菜单（原生菜单由模板的 `.prevent` 拦掉）。
 * @param event 右键事件
 */
function onDemoContextMenu(event: MouseEvent): void {
  void demoContextMenuRef.value?.open(event.clientX, event.clientY);
}

/** 依次触达四件套，用于人工核对层级与停留时长 */
function demoTipSet(): void {
  toast.success('这是一条 toast');
  message.keyed('devui-repeat', { message: '连点我会原地更新，不会堆叠', type: 'info' });
  notification.info({
    title: '这是一条通知',
    description: '带描述与操作按钮的通知默认常驻，需要用户处理完再关。',
    duration: 0,
    actions: [{ label: '知道了', primary: true, handler: () => toast.info('通知上的操作已执行') }],
  });
}

/** 演示常驻 loading：3 秒后自动关闭（验证 id 可被手动 dismiss） */
function demoLoading(): void {
  const id = toast.loading('正在导出…（3 秒后自动结束）');
  window.setTimeout(() => toast.dismiss(id), 3000);
}

/** 演示确认框的 Promise 结果回传 */
async function demoConfirm(): Promise<void> {
  const ok = await confirmDialog({
    title: '删除这条记录？',
    description: '删除后无法恢复。这里用它是为了验证 Promise 能正确返回 true / false。',
    confirmText: '删除',
    danger: true,
  });
  toast.info(ok ? '确认框返回 true' : '确认框返回 false');
}

/** 当前配色的中文名 */
const currentAccentLabel = computed(
  () => ACCENT_DESCRIPTORS.find((item) => item.key === theme.accent)?.label ?? '',
);

/**
 * 切换配色（矩阵页保留完整列表，点击即全局生效）。
 * @param key 配色 key
 */
function pickAccent(key: AccentKey): void {
  theme.setAccent(key);
}

/**
 * 「9 配色 × 亮暗」完整矩阵：18 格扁平列表（同配色的亮暗两格相邻）。
 *
 * 每格同时自带 data-accent + data-theme，theme-var.less 的变量块都是
 * 纯属性选择器（[data-accent='x'] / [data-theme='dark']），会直接命中
 * 格子就地重设全部变量 —— 命中逻辑与 html 上完全一致，所以每格都是
 * 该组合的**真实渲染**，不需要真的切换页面主题。
 */
const ACCENT_THEME_MATRIX = ACCENT_DESCRIPTORS.flatMap((accent) =>
  (['light', 'dark'] as const).map((mode) => ({ accent, mode })),
);
</script>

<template>
  <div class="devui">
    <header class="devui-head">
      <div>
        <div class="page-title">组件与配色矩阵</div>
        <div class="page-sub">
          设计系统的验收页 · 当前：{{ currentAccentLabel }} · 断点 {{ bp }} ·
          {{ theme.isDark ? '深色' : '浅色' }}
        </div>
      </div>
    </header>

    <!-- ================= 控制台 ================= -->
    <WbCard class="console">
      <template #header>
        <div class="sec-title">控制台</div>
      </template>
      <div class="console__rows">
        <div class="console__row">
          <span class="console__label">主题模式</span>
          <WbSegmented v-model="themeMode" :options="THEME_OPTIONS" aria-label="主题模式" />
        </div>
        <div class="console__row">
          <span class="console__label">玻璃浓度</span>
          <WbSegmented v-model="glassLevel" :options="GLASS_OPTIONS" aria-label="玻璃浓度" />
        </div>
        <div class="console__row">
          <span class="console__label">配色方案</span>
          <div class="accent-row">
            <button
              v-for="item in ACCENT_DESCRIPTORS"
              :key="item.key"
              class="accent-chip"
              :class="{ 'is-active': item.key === theme.accent }"
              type="button"
              @click="pickAccent(item.key)"
            >
              <i class="accent-chip__dot" :data-accent="item.key" />
              {{ item.label }}
            </button>
          </div>
        </div>
      </div>
    </WbCard>

    <!-- ================= 9 套配色矩阵 ================= -->
    <section class="sec">
      <div class="sec-head">
        <div class="sec-title">9 套配色 × 玻璃透出效果</div>
        <div class="sec-desc">
          每格内嵌自己的背景层，用于验证「玻璃透出彩色光斑」是否成立 ——
          光斑不渲染时卡片会退化成灰白，而这个问题不会报错
        </div>
      </div>

      <div class="matrix">
        <div
          v-for="item in ACCENT_DESCRIPTORS"
          :key="item.key"
          class="tile"
          :data-accent="item.key"
        >
          <div class="wb-bg" aria-hidden="true">
            <div class="wb-blob wb-blob--1" />
            <div class="wb-blob wb-blob--2" />
            <div class="wb-blob wb-blob--3" />
            <div class="wb-blob wb-blob--4" />
          </div>

          <div class="tile__inner">
            <div class="tile__name">{{ item.label }}</div>
            <div class="tile__glass wb-glass">
              <div class="tile__glass-title">玻璃卡片</div>
              <div class="tile__glass-sub">{{ item.kind }} · aurora {{ item.aurora }}</div>
            </div>
            <WbButton size="sm">主按钮</WbButton>
          </div>
        </div>
      </div>
    </section>

    <!-- ================= 9 配色 × 亮暗 完整矩阵 ================= -->
    <section class="sec">
      <div class="sec-head">
        <div class="sec-title">9 套配色 × 亮暗（完整矩阵）</div>
        <div class="sec-desc">
          18 格 = 9 配色 × 亮暗，每格自带 data-accent + data-theme 就地重设变量， 是该组合的真实渲染
          —— 同配色的亮暗两格相邻，方便对比
        </div>
      </div>
      <div class="contrast contrast--full">
        <div
          v-for="cell in ACCENT_THEME_MATRIX"
          :key="`${cell.accent.key}-${cell.mode}`"
          class="tile"
          :data-accent="cell.accent.key"
          :data-theme="cell.mode"
        >
          <div class="wb-bg" aria-hidden="true">
            <div class="wb-blob wb-blob--1" />
            <div class="wb-blob wb-blob--3" />
          </div>
          <div class="tile__inner">
            <div class="tile__name">
              {{ cell.accent.label }} · {{ cell.mode === 'light' ? '浅色' : '深色' }}
            </div>
            <div class="tile__glass wb-glass">
              <div class="tile__glass-title">标题文字</div>
              <div class="tile__glass-sub">辅助说明文字 · 12px</div>
            </div>
            <div class="tile__row">
              <WbTag tone="blue">设计</WbTag>
              <WbTag tone="green">已完成</WbTag>
              <WbBadge dot>进行中</WbBadge>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- ================= 组件状态矩阵 ================= -->
    <section class="sec">
      <div class="sec-head">
        <div class="sec-title">组件状态矩阵</div>
        <div class="sec-desc">
          每个组件都必须能看到禁用 / 加载 / 空等边界态 ——
          这些缺口在视觉上完全看不出来，只能靠强制列出状态来保证
        </div>
      </div>

      <div class="grid-2">
        <WbCard>
          <template #header><div class="sec-title">WbButton</div></template>
          <div class="stack">
            <div class="row">
              <WbButton>主要</WbButton>
              <WbButton variant="glass">玻璃</WbButton>
              <WbButton variant="ghost">幽灵</WbButton>
              <WbButton variant="danger">危险</WbButton>
            </div>
            <div class="row">
              <WbButton size="sm">小</WbButton>
              <WbButton size="md">中</WbButton>
              <WbButton size="lg">大</WbButton>
            </div>
            <div class="row">
              <WbButton loading>加载中</WbButton>
              <WbButton disabled>已禁用</WbButton>
              <WbButton variant="glass" loading>加载</WbButton>
            </div>
          </div>
        </WbCard>

        <WbCard>
          <template #header><div class="sec-title">WbIconButton</div></template>
          <div class="stack">
            <div class="row">
              <WbIconButton icon="search" label="搜索" />
              <WbIconButton icon="palette" label="配色" active />
              <WbIconButton icon="bell" label="通知" />
              <WbIconButton icon="settings" label="设置" size="sm" />
              <WbIconButton icon="close" label="关闭" disabled />
            </div>
            <WbDivider spacing="sm" />
            <div class="row row--tight">
              <span class="hint">带 active / disabled 态</span>
            </div>
          </div>
        </WbCard>

        <WbCard>
          <template #header><div class="sec-title">WbInput</div></template>
          <div class="stack">
            <WbInput v-model="inputValue" placeholder="默认" clearable />
            <WbInput model-value="" icon="search" placeholder="带图标" />
            <WbInput model-value="只读内容" readonly />
            <WbInput model-value="校验失败" invalid />
            <WbInput model-value="禁用" disabled />
          </div>
        </WbCard>

        <WbCard>
          <template #header><div class="sec-title">WbTextarea</div></template>
          <div class="stack">
            <WbTextarea v-model="textareaValue" placeholder="多行文本，可纵向拖拽调整高度" />
            <WbTextarea model-value="固定高度：resizable=false" :resizable="false" />
            <span class="hint">外观与 WbInput 同一套玻璃语言，表单里单双行并排不会像两个体系</span>
          </div>
        </WbCard>

        <WbCard>
          <template #header><div class="sec-title">控件</div></template>
          <div class="stack">
            <div class="row">
              <span class="hint">WbSwitch</span>
              <WbSwitch v-model="switchValue" label="演示开关" />
              <WbSwitch :model-value="false" label="关闭态" />
              <WbSwitch :model-value="true" disabled label="禁用态" />
              <WbSwitch :model-value="true" size="sm" label="小尺寸" />
            </div>
            <WbDivider spacing="sm" />
            <div class="row">
              <span class="hint">WbSegmented</span>
              <WbSegmented
                v-model="segmentedValue"
                :options="SEGMENTED_OPTIONS"
                size="sm"
                aria-label="区间"
              />
            </div>
            <WbDivider spacing="sm" />
            <div class="row">
              <span class="hint">WbKbd</span>
              <WbKbd :keys="['⌘', 'K']" />
              <WbKbd :keys="['Esc']" />
            </div>
            <WbDivider spacing="sm" />
            <div class="row">
              <span class="hint">WbAvatar</span>
              <WbAvatar text="X" size="sm" />
              <WbAvatar text="A" size="md" />
              <WbAvatar text="B" size="lg" />
            </div>
          </div>
        </WbCard>

        <WbCard>
          <template #header><div class="sec-title">WbTag / WbBadge（7 种语义色）</div></template>
          <div class="stack">
            <div class="row row--wrap">
              <WbTag v-for="tone in TONES" :key="tone" :tone="tone">{{ tone }}</WbTag>
            </div>
            <div class="row row--wrap">
              <WbTag tone="blue" closable>可关闭</WbTag>
              <WbTag tone="pink" size="sm">小尺寸</WbTag>
              <WbBadge dot>● 进行中</WbBadge>
              <WbBadge tone="red">逾期</WbBadge>
              <WbBadge tone="green">已完成</WbBadge>
            </div>
          </div>
        </WbCard>

        <WbCard>
          <template #header><div class="sec-title">WbCheckbox / WbSkeleton</div></template>
          <div class="stack">
            <div class="row row--wrap">
              <WbCheckbox v-model="checkboxValue" label="已勾选" />
              <WbCheckbox :model-value="false" label="未勾选" />
              <WbCheckbox :model-value="checkboxIndeterminate" :indeterminate="true" label="半选" />
              <WbCheckbox :model-value="true" disabled label="禁用" />
              <WbCheckbox :model-value="true" size="sm" label="小尺寸" />
            </div>
            <WbDivider spacing="sm" />
            <span class="hint">WbSkeleton：加载占位（文本多行 / 矩形 / 圆形）</span>
            <WbSkeleton variant="text" :lines="3" />
            <div class="row">
              <WbSkeleton variant="circle" :width="36" :height="36" />
              <WbSkeleton variant="rect" :width="120" :height="36" />
              <WbSkeleton variant="rect" width="100%" :height="72" />
            </div>
          </div>
        </WbCard>

        <WbCard>
          <template #header><div class="sec-title">WbEmpty / WbLoading</div></template>
          <div class="stack">
            <WbEmpty
              icon="note"
              title="还没有任何笔记"
              description="按 ⌘K 打开命令面板，或点击下方按钮创建第一篇。"
              size="sm"
            >
              <WbButton size="sm">
                <template #icon><WbIcon name="plus" :size="15" /></template>
                新建笔记
              </WbButton>
            </WbEmpty>
            <WbDivider spacing="sm" />
            <div class="row">
              <WbLoading size="sm" label="小" />
              <WbLoading size="md" label="中" />
              <WbLoading size="lg" label="大" />
              <WbLoading label="无尺寸限制" />
            </div>
          </div>
        </WbCard>

        <WbCard>
          <template #header><div class="sec-title">WbNav（含收起态与禁用项）</div></template>
          <div class="stack">
            <span class="hint">
              激活项用 「beta/123」 验证前缀匹配 —— 进入子页面后父项应当保持高亮
            </span>
            <div class="nav-demo">
              <WbNav :items="demoNavItems" :active-key="navActive" aria-label="演示导航" />
            </div>
            <div class="nav-demo nav-demo--collapsed">
              <WbNav
                :items="demoNavItems"
                :active-key="navActive"
                collapsed
                aria-label="演示导航（收起）"
              />
            </div>
          </div>
        </WbCard>

        <WbCard>
          <template #header>
            <div class="sec-title">WbPill / WbDateInput / WbDatePicker / WbRing</div>
          </template>
          <div class="stack">
            <span class="hint">WbPill：单选筛选胶囊，第二个默认选中</span>
            <WbPill v-model="pillValue" :options="PILL_OPTIONS" aria-label="演示筛选" />

            <WbDivider spacing="sm" />
            <span class="hint">
              WbDateInput：基于原生 input（自带键盘输入、日历弹层与移动端选择器）；
              有值时出现清除按钮
            </span>
            <div class="row row--wrap">
              <WbDateInput v-model="dateValue" aria-label="日期演示" />
              <WbDateInput v-model="dateTimeValue" include-time aria-label="日期时间演示" />
              <WbDateInput :model-value="null" disabled aria-label="禁用演示" />
            </div>

            <WbDivider spacing="sm" />
            <span class="hint">
              WbDatePicker：自绘面板（视觉取自设计稿 .cal），可勾选「指定时刻」；
              键盘支持方向键选日、PageUp/PageDown 换月、Esc 关闭并归还焦点
            </span>
            <div class="row row--wrap">
              <WbDatePicker v-model="pickerValue" include-time aria-label="日期时间演示" />
              <WbDatePicker :model-value="null" aria-label="空态演示" />
              <WbDatePicker :model-value="null" disabled aria-label="禁用演示" />
            </div>

            <WbDivider spacing="sm" />
            <span class="hint">
              WbRing：数据驱动（只吃 percent + 两行文案，不认识任何业务字段）；
              换配色时浏览器直接重算 conic-gradient，零 JS 参与
            </span>
            <div class="row row--wrap">
              <WbRing
                :percent="0"
                :size="88"
                :thickness="7"
                center-label="0%"
                center-sub-label="未开始"
              />
              <WbRing
                :percent="35"
                :size="88"
                :thickness="7"
                center-label="35%"
                center-sub-label="6 / 17"
              />
              <WbRing
                :percent="68"
                :size="88"
                :thickness="7"
                center-label="68%"
                center-sub-label="13 / 19"
              />
              <WbRing
                :percent="100"
                :size="88"
                :thickness="7"
                center-label="100%"
                center-sub-label="全部完成"
              />
              <WbRing
                :percent="130"
                :size="88"
                :thickness="7"
                center-label="越界"
                center-sub-label="夹紧到 100"
              />
            </div>
          </div>
        </WbCard>

        <WbCard>
          <template #header><div class="sec-title">WbCard · 三档材质</div></template>
          <div class="stack">
            <div class="glass-demo wb-glass" style="--demo-material: strong">strong 材质</div>
            <div class="glass-demo wb-glass">standard 材质（默认）</div>
            <div class="glass-demo wb-glass glass-demo--light">light 材质</div>
            <div class="row">
              <span class="hint">切换顶栏「玻璃浓度」可观察四档（含 off 纯色降级）</span>
            </div>
          </div>
        </WbCard>
      </div>
    </section>

    <!-- ================= 浮层与命令式反馈 ================= -->
    <section class="sec">
      <div class="sec-head">
        <div class="sec-title">浮层与命令式反馈</div>
        <div class="sec-desc">
          这些是「不看就会漏」的交互：焦点陷阱、Esc 关闭、滚动锁、点击外部关闭、
          同键不叠加。请逐项用键盘走一遍 —— 它们全都无法靠肉眼看出问题
        </div>
      </div>

      <div class="grid-2">
        <WbCard>
          <template #header><div class="sec-title">WbTooltip / WbPopover</div></template>
          <div class="stack">
            <div class="row">
              <WbTooltip content="悬停或键盘聚焦都会显示">
                <WbIconButton icon="info" label="提示演示" />
              </WbTooltip>
              <WbTooltip content="下方位置" placement="bottom">
                <WbButton variant="glass" size="sm">底部提示</WbButton>
              </WbTooltip>
            </div>
            <WbDivider spacing="sm" />
            <div class="row">
              <WbPopover placement="bottom-start" :width="220">
                <template #trigger="{ toggle, active }">
                  <WbButton variant="glass" size="sm" @click="toggle">
                    {{ active ? '收起' : '打开' }}浮层
                  </WbButton>
                </template>
                <div class="popover-demo">
                  <p>点击外部或按 Esc 都会关闭。</p>
                  <p>触发按钮被视为「内部」，点它不会闪烁。</p>
                </div>
              </WbPopover>

              <WbPopover trigger="hover" placement="top" :width="180">
                <template #trigger>
                  <WbButton variant="ghost" size="sm">悬停触发</WbButton>
                </template>
                <div class="popover-demo">
                  <p>悬停展开，移出后延迟关闭 —— 留出鼠标移进面板的时间。</p>
                </div>
              </WbPopover>
            </div>
          </div>
        </WbCard>

        <WbCard>
          <template #header><div class="sec-title">WbDropdown</div></template>
          <div class="stack">
            <div class="row">
              <WbDropdown :items="demoMenuItems" label="更多操作" @select="onMenuSelect" />
              <WbDropdown
                :items="demoMenuItems"
                default-icon="chevron-down"
                label="下拉"
                placement="bottom-start"
                @select="onMenuSelect"
              >
                <!--
                  自定义触发器**不要**自己调 toggle：`WbPopover` 的触发包裹层
                  已经处理了点击，再调一次会切换两次、菜单打不开。
                  插槽只给 `active`（用于显示展开状态）。
                -->
                <template #trigger="{ active }">
                  <!-- 图标走 `#icon` 插槽：放进默认插槽会被包进 `.wb-button__label`，
                       而全局 `svg { display: block }` 会让它独占一行（清单 §8.9） -->
                  <WbButton variant="glass" size="sm">
                    <template #icon>
                      <WbIcon :name="active ? 'chevron-down' : 'chevron-right'" :size="15" />
                    </template>
                    自定义触发器
                  </WbButton>
                </template>
              </WbDropdown>
            </div>
            <WbDivider spacing="sm" />
            <span class="hint">最近选中：{{ lastPicked }}</span>
            <span class="hint">危险项用警示色，禁用项不触发事件</span>
          </div>
        </WbCard>

        <WbCard>
          <template #header><div class="sec-title">WbContextMenu</div></template>
          <div class="stack">
            <div class="row">
              <div class="context-demo" @contextmenu.prevent="onDemoContextMenu">
                在这块区域上右键
              </div>
            </div>
            <WbContextMenu ref="demoContextMenuRef" :items="demoMenuItems" @select="onMenuSelect" />
            <span class="hint">坐标自动夹取到视口内；Esc 只关自己不关底层浮层；滚动即关</span>
          </div>
        </WbCard>

        <WbCard>
          <template #header><div class="sec-title">WbModal / WbDrawer</div></template>
          <div class="stack">
            <div class="row">
              <WbButton size="sm" @click="modalOpen = true">打开弹窗</WbButton>
              <WbButton variant="glass" size="sm" @click="drawerOpen = true">
                打开抽屉（左）
              </WbButton>
            </div>
            <span class="hint">
              两者都带焦点陷阱、滚动锁与 Esc 关闭；手机档下弹窗自动变成底部弹层
            </span>
          </div>
        </WbCard>

        <WbCard>
          <template #header>
            <div class="sec-title">toast / message / notification / confirmDialog</div>
          </template>
          <div class="stack">
            <div class="row row--wrap">
              <WbButton size="sm" variant="glass" @click="toast.success('已保存')">
                toast（自动消失）
              </WbButton>
              <WbButton size="sm" variant="glass" @click="toast.error('这是一条错误提示')">
                toast.error（停留更久）
              </WbButton>
              <WbButton
                size="sm"
                variant="glass"
                @click="message.keyed('devui-repeat', { message: '同键原地更新', type: 'info' })"
              >
                message.keyed（连点试试）
              </WbButton>
              <WbButton size="sm" variant="glass" @click="demoTipSet">通知（带操作按钮）</WbButton>
              <WbButton size="sm" variant="danger" @click="demoConfirm">确认框</WbButton>
            </div>
            <WbDivider spacing="sm" />
            <span class="hint">
              连续点「message.keyed」应当**原地更新**而不是堆成一列 —— 这是它与 toast 的唯一实质差别
            </span>
          </div>
        </WbCard>

        <WbCard>
          <template #header><div class="sec-title">WbLoading 全屏遮罩</div></template>
          <div class="stack">
            <div class="row">
              <WbButton size="sm" variant="glass" @click="demoLoading">
                常驻 loading 提示
              </WbButton>
            </div>
            <span class="hint">
              通过 <code>toast.loading()</code> 拿到 id，处理完成后手动 dismiss；
              常驻提示会带关闭按钮
            </span>
          </div>
        </WbCard>
      </div>

      <!-- 弹窗与抽屉实例（Teleport 到 body，放在这里只是为了就近维护） -->
      <WbModal v-model="modalOpen" title="示例弹窗" size="md">
        <p>按 Tab 试试：焦点会在弹窗内部循环，不会跑到背后的页面上。</p>
        <p>关闭后焦点会归还给「打开弹窗」那个按钮。</p>
        <template #footer="{ close }">
          <WbButton variant="ghost" size="sm" @click="close">取消</WbButton>
          <WbButton
            size="sm"
            @click="
              () => {
                toast.success('已确定');
                modalOpen = false;
              }
            "
          >
            确定
          </WbButton>
        </template>
      </WbModal>

      <WbDrawer v-model="drawerOpen" title="示例抽屉" side="left" :width="300">
        <p>手机档下侧栏就是用它实现的：从左侧滑出、遮罩层锁滚动、Esc 关闭。</p>
        <p>拖动窗口到 360px 宽可以看它在窄屏下的表现。</p>
      </WbDrawer>
    </section>

    <!-- ================= 图标总览 ================= -->
    <section class="sec">
      <div class="sec-head">
        <div class="sec-title">图标集（{{ ICON_NAMES.length }} 个）</div>
        <div class="sec-desc">自绘内联 SVG，不引图标字体：可跟随 currentColor 与主题，无 FOUC</div>
      </div>
      <WbCard>
        <div class="icons">
          <div v-for="name in ICON_NAMES" :key="name" class="icons__item">
            <WbIcon :name="name" :size="20" />
            <span>{{ name }}</span>
          </div>
        </div>
      </WbCard>
    </section>
  </div>
</template>

<style scoped lang="less">
.devui {
  display: flex;
  flex-direction: column;
  gap: var(--wb-content-gap);
  padding-top: @space-4;
}

.devui-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: @space-4;
  flex-wrap: wrap;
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

.sec-title {
  font-size: 14px;
  font-weight: 700;
}

.sec-desc {
  margin-top: 3px;
  font-size: 12px;
  color: var(--wb-color-text-3);
  max-width: 720px;
}

.sec {
  display: flex;
  flex-direction: column;
  gap: @space-3;
}

.sec-head {
  padding-left: 2px;
}

.console__rows {
  display: flex;
  flex-direction: column;
  gap: @space-3;
}

.console__row {
  display: flex;
  align-items: center;
  gap: @space-4;
  flex-wrap: wrap;
}

.console__label {
  width: 76px;
  flex: none;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--wb-color-text-2);
}

.accent-row {
  display: flex;
  gap: @space-2;
  flex-wrap: wrap;
}

.accent-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;

  height: 32px;
  padding: 0 12px;
  border-radius: @radius-pill;

  font-size: 12px;
  color: var(--wb-color-text-2);
  background: transparent;
  border: 1px solid var(--wb-glass-border-soft);

  transition:
    color @dur-fast @ease-out,
    border-color @dur-fast @ease-out;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }
}

.accent-chip.is-active {
  color: var(--wb-color-text-1);
  font-weight: 600;
  border-color: color-mix(in srgb, var(--wb-color-primary) 55%, transparent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--wb-color-primary) 18%, transparent);
}

.accent-chip__dot {
  width: 14px;
  height: 14px;
  flex: none;
  border-radius: 50%;
  background: var(--wb-accent-dot);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 35%);
}

/* ---------- 配色矩阵 ---------- */
.matrix {
  display: grid;
  gap: @space-3;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
}

.contrast {
  display: grid;
  gap: @space-3;
  /* minmax(0, 1fr) 而非 1fr：1fr 的隐含最小宽度是 min-content，
     列里有长文本（如玻璃配方说明）时会被撑破，表现为「宽度不均匀」 */
  grid-template-columns: minmax(0, 1fr);

  .bp-sm({
    grid-template-columns: repeat(2, minmax(0, 1fr));
  });
}

/* 完整矩阵（18 格）：自适应列数，同配色的亮暗两格按顺序天然相邻 */
.contrast--full {
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
}

.tile {
  position: relative;
  overflow: hidden;
  isolation: isolate;

  min-height: 200px;
  padding: @space-4;
  border-radius: var(--wb-radius-lg);
  border: 1px solid var(--wb-glass-border-soft);
}

/* 矩阵内的背景层必须是 absolute：.wb-bg 默认是 fixed，会逃出格子铺满整屏 */
.tile :deep(.wb-bg) {
  position: absolute;
  inset: 0;
}

.tile__inner {
  position: relative;
  z-index: @z-base;

  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: @space-3;
}

.tile__name {
  font-size: 12px;
  font-weight: 700;
  color: var(--wb-color-text-1);
  padding: 2px 8px;
  border-radius: @radius-pill;
  background: color-mix(in srgb, var(--wb-color-surface-solid) 55%, transparent);
}

.tile__glass {
  width: 100%;
  padding: @space-3;
  border-radius: var(--wb-radius-md);
}

.tile__glass-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.tile__glass-sub {
  font-size: 11px;
  color: var(--wb-color-text-3);
}

.tile__row {
  display: flex;
  gap: @space-2;
  flex-wrap: wrap;
  align-items: center;
}

/* ---------- 组件矩阵 ---------- */
.grid-2 {
  display: grid;
  gap: var(--wb-content-gap);
  grid-template-columns: minmax(0, 1fr);

  .bp-lg({
    grid-template-columns: repeat(2, minmax(0, 1fr));
  });
}

.stack {
  display: flex;
  flex-direction: column;
  gap: @space-3;
}

.row {
  display: flex;
  align-items: center;
  gap: @space-2;
  flex-wrap: wrap;
}

.row--wrap {
  flex-wrap: wrap;
}

.hint {
  font-size: 11.5px;
  color: var(--wb-color-text-3);
  line-height: 1.6;
}

/* ---- 组件演示容器（只是给组件一个背景，好看出玻璃层次） ---- */
.nav-demo {
  width: 240px;
  padding: @space-2;
  border-radius: var(--wb-radius-lg);
  background: color-mix(in srgb, var(--wb-color-surface-solid) 42%, transparent);
  border: 1px solid var(--wb-glass-border-soft);
}

.nav-demo--collapsed {
  width: 76px;
}

.popover-demo {
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--wb-color-text-2);

  p + p {
    margin-top: 6px;
  }
}

/* 右键菜单演示的靶区：撑满一行，虚线框提示「可交互区域」 */
.context-demo {
  display: grid;
  place-items: center;
  flex: 1;
  min-height: 88px;
  border: 1px dashed var(--wb-glass-border-soft);
  border-radius: var(--wb-radius-md);
  font-size: 12.5px;
  color: var(--wb-color-text-2);
  user-select: none;
}

.glass-demo {
  padding: @space-3;
  border-radius: var(--wb-radius-md);
  font-size: 12.5px;
  text-align: center;
}

.glass-demo--light {
  background: linear-gradient(135deg, var(--wb-glass-hi-light), var(--wb-glass-lo-light));
  border-color: var(--wb-glass-border-soft);
  box-shadow: var(--wb-shadow-sm);
}

/* ---------- 图标 ---------- */
.icons {
  display: grid;
  gap: @space-2;
  grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
}

.icons__item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;

  padding: @space-3 4px;
  border-radius: @radius-sm;
  background: color-mix(in srgb, var(--wb-color-text-3) 8%, transparent);

  font-size: 10.5px;
  color: var(--wb-color-text-3);
  text-align: center;
}
</style>
