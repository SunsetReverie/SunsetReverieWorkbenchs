<script setup lang="ts">
import { computed, ref } from 'vue';
import { WbIconButton, WbInput, WbPopover } from '@workbench/ui';

defineOptions({ name: 'EmojiPicker' });

const emit = defineEmits<{
  /** 选中表情，交由调用方插入到编辑器 */
  select: [emoji: string];
}>();

/** 最近使用的表情只存在本机，不进笔记正文之外的任何契约 */
const RECENT_KEY = 'wb-note-emoji-recent';
const RECENT_MAX = 16;

interface EmojiItem {
  char: string;
  name: string;
  /** 搜索词，中文与英文都放这里 */
  terms: string;
}

interface EmojiGroup {
  key: string;
  label: string;
  items: EmojiItem[];
}

/** 简写：让下面的表情表保持「字符 + 中文名 + 搜索词」一行一个 */
function e(char: string, name: string, terms = ''): EmojiItem {
  return { char, name, terms };
}

const EMOJI_GROUPS: EmojiGroup[] = [
  {
    key: 'faces',
    label: '表情',
    items: [
      e('😀', '开心', '笑  grin happy'),
      e('😃', '大笑', '笑 happy'),
      e('😄', '高兴', '笑 smile'),
      e('😁', '露齿笑', '笑 grin'),
      e('😆', '哈哈', '笑 laugh'),
      e('😅', '苦笑', '笑 汗 sweat'),
      e('😂', '笑哭', '笑 泪 joy'),
      e('🤣', '笑翻', '笑 打滚 rofl'),
      e('😊', '微笑', '笑 害羞 smile'),
      e('😇', '天使', '笑 光环 angel'),
      e('🙂', '微笑', '笑 slight'),
      e('🙃', '倒脸', '笑 upside'),
      e('😉', '眨眼', '笑 wink'),
      e('😌', '安心', '放松 relief'),
      e('😍', '花痴', '爱 心眼 heart eyes'),
      e('🥰', '被爱', '爱 爱心 smile'),
      e('😘', '飞吻', '爱 吻 kiss'),
      e('😋', '好吃', '笑 舌头 yummy'),
      e('😛', '吐舌', '笑 调皮 tongue'),
      e('😜', '调皮', '笑 wink tongue'),
      e('🤗', '拥抱', '抱 hug'),
      e('🤔', '思考', '想 thinking'),
      e('😐', '面无表情', 'neutral'),
      e('😑', '无语', '无表情 expressionless'),
      e('😶', '沉默', '无语 mute'),
      e('😏', '得意', 'smirk'),
      e('😬', '尴尬', ' grimace'),
      e('😮', '惊讶', '哇 surprise'),
      e('😱', '尖叫', '怕 scream'),
      e('😳', '脸红', '害羞 flushed'),
      e('🤩', '星星眼', '激动 star struck'),
      e('🥺', '可怜', '委屈 pleading'),
      e('😢', '流泪', '哭 cry'),
      e('😭', '大哭', '哭 sob'),
      e('😤', '傲娇', '生气 triumph'),
      e('😠', '生气', '恼 angry'),
      e('😡', '愤怒', '怒 rage'),
      e('🤯', '炸裂', '震惊 mind blown'),
      e('😴', '睡觉', '困 sleep'),
      e('🤒', '生病', '感冒 sick'),
      e('🤕', '受伤', '绷带 injured'),
    ],
  },
  {
    key: 'gestures',
    label: '手势',
    items: [
      e('👋', '挥手', '你好 再见 wave'),
      e('🤚', '抬手', '手 raised back'),
      e('✋', '举手', '手 stop'),
      e('🖖', '瓦肯举手', '手 礼 vulcan'),
      e('👌', '好的', '手 ok'),
      e('🤌', '捏手指', '手 pinch'),
      e('🤏', '一点点', '手 small'),
      e('✌️', '胜利', '手 耶 victory'),
      e('🤞', '祈好运', '手 交叉手指 fingers crossed'),
      e('🤟', '我爱你', '手 love'),
      e('🤘', '摇滚', '手 rock'),
      e('🤙', '打电话', '手 call me'),
      e('👈', '向左', '手 left'),
      e('👉', '向右', '手 right'),
      e('👆', '向上', '手 up'),
      e('👇', '向下', '手 down'),
      e('☝️', '指出', '手 point up'),
      e('👍', '点赞', '手 好 thumbs up'),
      e('👎', '点踩', '手 差 thumbs down'),
      e('✊', '握拳', '手 fist'),
      e('👊', '出拳', '手 punch'),
      e('🤝', '握手', '手 合作 handshake'),
      e('👏', '鼓掌', '手 拍手 clap'),
      e('🙌', '举手欢呼', '手 raise'),
      e('🙏', '合十', '手 谢谢 拜托 pray'),
      e('💪', '加油', '手 肌肉 strong'),
    ],
  },
  {
    key: 'nature',
    label: '自然',
    items: [
      e('🌸', '樱花', '花 blossom'),
      e('🌺', '扶桑花', '花 hibiscus'),
      e('🌻', '向日葵', '花 sunflower'),
      e('🌹', '玫瑰', '花 rose'),
      e('🌷', '郁金香', '花 tulip'),
      e('🍀', '四叶草', '草 幸运 clover'),
      e('🌿', '草药', '草 herb'),
      e('🍃', '落叶', '草 风 leaf'),
      e('🍁', '枫叶', '叶 maple'),
      e('🌙', '月亮', '夜 moon'),
      e('☀️', '太阳', '晴 sun'),
      e('⭐', '星星', 'star'),
      e('🌈', '彩虹', 'rainbow'),
      e('☁️', '云', 'cloud'),
      e('❄️', '雪花', '冬 snow'),
      e('🔥', '火', '火 fire'),
      e('💧', '水滴', '水 drop'),
      e('🌊', '海浪', '水 海 wave'),
      e('🌵', '仙人掌', 'cactus'),
      e('🌴', '棕榈树', '树 palm'),
    ],
  },
  {
    key: 'animals',
    label: '动物',
    items: [
      e('🐶', '狗', 'dog'),
      e('🐱', '猫', 'cat'),
      e('🐭', '老鼠', 'mouse'),
      e('🐹', '仓鼠', 'hamster'),
      e('🐰', '兔子', 'rabbit'),
      e('🦊', '狐狸', 'fox'),
      e('🐻', '熊', 'bear'),
      e('🐼', '熊猫', 'panda'),
      e('🐨', '考拉', 'koala'),
      e('🐯', '老虎', 'tiger'),
      e('🦁', '狮子', 'lion'),
      e('🐮', '牛', 'cow'),
      e('🐷', '猪', 'pig'),
      e('🐸', '青蛙', 'frog'),
      e('🐵', '猴子', 'monkey'),
      e('🐧', '企鹅', 'penguin'),
      e('🐦', '鸟', 'bird'),
      e('🦉', '猫头鹰', 'owl'),
      e('🐝', '蜜蜂', 'bee'),
      e('🦋', '蝴蝶', 'butterfly'),
      e('🐙', '章鱼', 'octopus'),
      e('🐟', '鱼', 'fish'),
      e('🐢', '乌龟', 'turtle'),
      e('🦄', '独角兽', 'unicorn'),
    ],
  },
  {
    key: 'food',
    label: '食物',
    items: [
      e('🍚', '米饭', 'rice'),
      e('🍜', '拉面', '面 noodle'),
      e('🍲', '火锅', '汤 pot'),
      e('🍔', '汉堡', 'burger'),
      e('🍟', '薯条', 'fries'),
      e('🍕', '披萨', 'pizza'),
      e('🌮', '塔可', 'taco'),
      e('🥗', '沙拉', 'salad'),
      e('🍣', '寿司', 'sushi'),
      e('🍱', '便当', 'bento'),
      e('🍰', '蛋糕', 'cake'),
      e('🍩', '甜甜圈', 'donut'),
      e('🍪', '饼干', 'cookie'),
      e('🍫', '巧克力', 'chocolate'),
      e('☕', '咖啡', 'coffee'),
      e('🍵', '茶', 'tea'),
      e('🧋', '奶茶', 'bubble tea'),
      e('🍺', '啤酒', 'beer'),
      e('🍷', '红酒', 'wine'),
      e('🍦', '冰淇淋', 'ice cream'),
      e('🥑', '牛油果', 'avocado'),
      e('🥕', '胡萝卜', 'carrot'),
      e('🌽', '玉米', 'corn'),
      e('🍞', '面包', 'bread'),
    ],
  },
  {
    key: 'activity',
    label: '活动',
    items: [
      e('⚽', '足球', 'soccer'),
      e('🏀', '篮球', 'basketball'),
      e('🎾', '网球', 'tennis'),
      e('🏓', '乒乓球', 'ping pong'),
      e('🎯', '目标', '靶 target'),
      e('🎲', '骰子', 'dice'),
      e('🎮', '游戏', 'game'),
      e('🎨', '画画', 'art'),
      e('🎬', '电影', 'movie'),
      e('🎤', '唱歌', '麦克风 mic'),
      e('🎧', '耳机', 'music'),
      e('🎹', '钢琴', 'piano'),
      e('🎸', '吉他', 'guitar'),
      e('🏃', '跑步', 'run'),
      e('🚴', '骑行', 'bike'),
      e('🏊', '游泳', 'swim'),
      e('🧘', '冥想', 'yoga'),
      e('🚀', '火箭', 'rocket'),
      e('✈️', '飞机', 'plane'),
      e('🚗', '汽车', 'car'),
    ],
  },
  {
    key: 'objects',
    label: '物品',
    items: [
      e('💻', '笔记本', '电脑 laptop'),
      e('🖥️', '台式机', '电脑 desktop'),
      e('⌨️', '键盘', 'keyboard'),
      e('📱', '手机', 'phone'),
      e('📷', '相机', 'camera'),
      e('📚', '书', 'books'),
      e('📝', '备忘', '笔记 memo'),
      e('✏️', '铅笔', 'pencil'),
      e('📌', '图钉', 'pin'),
      e('📎', '回形针', 'clip'),
      e('💡', '灯泡', '想法 idea'),
      e('🔦', '手电', 'flashlight'),
      e('🔒', '锁', 'lock'),
      e('🔑', '钥匙', 'key'),
      e('🔨', '锤子', 'hammer'),
      e('🛠️', '工具', 'tools'),
      e('🧭', '指南针', 'compass'),
      e('⏰', '闹钟', '时间 alarm'),
      e('⏳', '沙漏', '时间 hourglass'),
      e('📅', '日历', '日期 calendar'),
      e('📈', '上涨', 'chart'),
      e('📉', '下跌', 'chart'),
      e('💰', '钱袋', 'money'),
      e('📦', '包裹', 'package'),
      e('🎁', '礼物', 'gift'),
    ],
  },
  {
    key: 'symbols',
    label: '符号',
    items: [
      e('❤️', '红心', '爱 heart'),
      e('🧡', '橙心', '爱 heart'),
      e('💛', '黄心', '爱 heart'),
      e('💚', '绿心', '爱 heart'),
      e('💙', '蓝心', '爱 heart'),
      e('💜', '紫心', '爱 heart'),
      e('🤍', '白心', '爱 heart'),
      e('🖤', '黑心', '爱 heart'),
      e('💔', '心碎', '伤心 broken heart'),
      e('❣️', '强调心', '爱 heart'),
      e('💥', '爆炸', 'boom'),
      e('✨', '闪光', 'sparkles'),
      e('🎉', '庆祝', 'party'),
      e('🎊', '彩带', 'party'),
      e('✅', '完成', '对勾 check'),
      e('❌', '错误', '叉 cross'),
      e('⚠️', '警告', 'warning'),
      e('❓', '问号', 'question'),
      e('❗', '感叹号', 'exclamation'),
      e('💯', '满分', 'hundred'),
      e('🔔', '铃铛', 'bell'),
      e('♻️', '回收', 'recycle'),
      e('⚡', '闪电', 'bolt'),
      e('☑️', '勾选', 'check box'),
      e('➕', '加号', 'plus'),
      e('➖', '减号', 'minus'),
    ],
  },
];

const CATEGORY_TABS = [
  { key: 'all', label: '全部' },
  ...EMOJI_GROUPS.map(({ key, label }) => ({ key, label })),
];
const itemIndex = new Map<string, EmojiItem>(
  EMOJI_GROUPS.flatMap((group) => group.items).map((item) => [item.char, item] as const),
);

const query = ref('');
const activeCategory = ref('all');

/** 每次打开都清空搜索，避免上次输入把分类面板挡成空列表 */
function onOpen(): void {
  query.value = '';
}

/** 切换分类 */
function setCategory(key: string): void {
  activeCategory.value = key;
}

/** 读取最近使用；本机存储损坏时静默退回空列表 */
function loadRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((value): value is string => typeof value === 'string' && itemIndex.has(value))
      .slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

const recent = ref<string[]>(loadRecent());

const recentItems = computed<EmojiItem[]>(() =>
  recent.value
    .map((char) => itemIndex.get(char))
    .filter((item): item is EmojiItem => Boolean(item)),
);

const visibleGroups = computed<EmojiGroup[]>(() => {
  const q = query.value.trim().toLowerCase();
  const groups: EmojiGroup[] = [];

  // 只有「全部 + 无搜索」时才展示最近使用，避免和分类结果重复
  if (activeCategory.value === 'all' && !q && recentItems.value.length > 0) {
    groups.push({ key: 'recent', label: '最近使用', items: recentItems.value });
  }

  for (const group of EMOJI_GROUPS) {
    if (activeCategory.value !== 'all' && group.key !== activeCategory.value) continue;
    const items = q
      ? group.items.filter((item) =>
          `${item.name} ${item.terms} ${item.char}`.toLowerCase().includes(q),
        )
      : group.items;
    if (items.length > 0) groups.push({ ...group, items });
  }

  return groups;
});

/** 记住选择：同字符去重、最多 RECENT_MAX 个 */
function remember(char: string): void {
  const next = [char, ...recent.value.filter((item) => item !== char)].slice(0, RECENT_MAX);
  recent.value = next;
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // 隐私模式下 localStorage 可能不可写；不影响本次插入
  }
}

/** 选中表情：先通知调用方插入，再关闭浮层 */
function onSelect(char: string, close: () => void): void {
  emit('select', char);
  remember(char);
  close();
}
</script>

<template>
  <WbPopover trigger="click" placement="bottom-start" :width="320" @open="onOpen">
    <template #trigger="{ active }">
      <!-- WbPopover 已处理点击展开；这里只读取 active，不再绑 @click -->
      <WbIconButton icon="smile" label="插入表情" tooltip="插入表情" size="sm" :active="active" />
    </template>

    <template #default="{ close }">
      <div class="emoji-picker">
        <WbInput
          v-model="query"
          size="sm"
          clearable
          aria-label="搜索表情"
          placeholder="搜索表情，如 笑 / 心 / fire"
        />

        <div class="emoji-picker__tabs" role="tablist" aria-label="表情分类">
          <button
            v-for="tab in CATEGORY_TABS"
            :key="tab.key"
            class="emoji-picker__tab"
            :class="{ 'is-active': activeCategory === tab.key }"
            type="button"
            role="tab"
            :aria-selected="activeCategory === tab.key"
            @click="setCategory(tab.key)"
          >
            {{ tab.label }}
          </button>
        </div>

        <div class="emoji-picker__list">
          <p v-if="visibleGroups.length === 0" class="emoji-picker__empty">没有匹配的表情</p>

          <section v-for="group in visibleGroups" :key="group.key" class="emoji-picker__group">
            <h4 class="emoji-picker__label">{{ group.label }}</h4>
            <div class="emoji-picker__grid">
              <button
                v-for="item in group.items"
                :key="item.char"
                class="emoji-picker__item"
                type="button"
                :aria-label="`插入${item.name}`"
                @click="onSelect(item.char, close)"
              >
                {{ item.char }}
              </button>
            </div>
          </section>
        </div>
      </div>
    </template>
  </WbPopover>
</template>

<style scoped lang="less">
.emoji-picker {
  display: flex;
  flex-direction: column;
  gap: @space-2;
}

.emoji-picker__tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.emoji-picker__tab {
  height: 26px;
  padding: 0 8px;

  font-size: 12px;
  color: var(--wb-color-text-2);
  background: transparent;
  border: 1px solid transparent;
  border-radius: @radius-sm;
  cursor: pointer;

  &:hover {
    color: var(--wb-color-primary);
    background: color-mix(in srgb, var(--wb-color-primary) 10%, transparent);
  }

  &.is-active {
    color: var(--wb-color-on-primary);
    background: var(--wb-color-primary);
    border-color: transparent;
  }
}

.emoji-picker__list {
  max-height: 260px;
  overflow-y: auto;
  padding-right: 2px;
}

.emoji-picker__empty {
  padding: @space-3 0;
  font-size: 12px;
  text-align: center;
  color: var(--wb-color-text-3);
}

.emoji-picker__group + .emoji-picker__group {
  margin-top: @space-2;
}

.emoji-picker__label {
  margin: 0 0 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--wb-color-text-3);
}

.emoji-picker__grid {
  display: grid;
  grid-template-columns: repeat(8, minmax(0, 1fr));
  gap: 2px;
}

.emoji-picker__item {
  display: grid;
  place-items: center;

  height: 32px;
  padding: 0;
  font-size: 18px;
  line-height: 1;
  background: transparent;
  border: 0;
  border-radius: 8px;
  cursor: pointer;

  &:hover,
  &:focus-visible {
    background: color-mix(in srgb, var(--wb-color-primary) 14%, transparent);
    outline: none;
  }
}
</style>
