<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { WbButton, WbIcon, WbModal, WbSelect, toast } from '@workbench/ui';
import type { ImportBookmarkItem } from '@workbench/shared';
import { useBookmarksStore } from '../stores/bookmarks';

/**
 * 收藏批量导入弹层。
 *
 * 解析**在前端**完成：浏览器书签 HTML（Netscape 格式）用现成的
 * DOMParser 就能拆，后端不必为此引 HTML 解析器；解析结果先给用户
 * 预览（多少条、多少文件夹、多少无效），确认后才提交批量创建。
 *
 * 层级约定：浏览器导出文件的**最外层文件夹**（书签栏 / 其他书签等）
 * 是浏览器自带的容器，不算分类；第二层起的文件夹才作为分类候选。
 */
const props = defineProps<{
  /** 弹层可见性（v-model） */
  modelValue: boolean;
}>();

const emit = defineEmits<{
  /** 同步弹层可见性 */
  (event: 'update:modelValue', visible: boolean): void;
}>();

const model = computed({
  get: () => props.modelValue,
  set: (visible: boolean) => emit('update:modelValue', visible),
});

const store = useBookmarksStore();

/** 选中的文件 */
const file = ref<File | null>(null);
/** 解析出的待导入条目 */
const items = ref<ImportBookmarkItem[]>([]);
/** 无效条数（非 http/https 或空地址，导入时会被跳过） */
const invalidCount = ref(0);
/** 检测到的文件夹名（按文件夹归类时将创建/复用为分类） */
const folders = ref<string[]>([]);
/** 解析错误（文件读不出来或不是书签 HTML） */
const parseError = ref<string | null>(null);
/** 是否正在提交导入 */
const importing = ref(false);

/** 导入目标分类；'' 表示未分类 */
const targetCategoryId = ref('');
/** 是否按来源文件夹自动归类（同名分类不存在则创建） */
const folderAsCategory = ref(true);

/** 目标分类下拉选项（与新建表单同源） */
const categoryOptions = computed(() => [
  { value: '', label: '未分类' },
  ...store.categories.map((item) => ({ value: item.id, label: item.name })),
]);

/** 每次打开都重置：上一次的解析结果不应残留到下一次 */
watch(model, (visible) => {
  if (visible) {
    file.value = null;
    items.value = [];
    invalidCount.value = 0;
    folders.value = [];
    parseError.value = null;
    targetCategoryId.value = '';
    folderAsCategory.value = true;
  }
});

/**
 * 找元素的下一个兄弟 DL。
 *
 * 浏览器解析书签 HTML 时，`<DT><H3>名</H3><DL>…` 里的 DL 会被提到
 * DT 的**外面**（DL 不是 dt 的合法子元素），因此文件夹的子级列表
 * 可能在 DT 内，也可能是 DT 的后续兄弟，两种都要认。
 *
 * @param element 起始元素
 * @returns 后续第一个 DL 元素；没有则为 null
 */
function nextSiblingDl(element: Element): Element | null {
  let node = element.nextElementSibling;
  while (node) {
    if (node.tagName === 'DL') return node;
    node = node.nextElementSibling;
  }
  return null;
}

/**
 * 解析浏览器书签 HTML（Netscape 格式）。
 *
 * @param html 文件全文
 * @returns 待导入条目、无效条数与文件夹名集合
 */
function parseBookmarksHtml(html: string): {
  items: ImportBookmarkItem[];
  invalid: number;
  folderSet: Set<string>;
} {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const result: ImportBookmarkItem[] = [];
  let invalid = 0;
  const folderSet = new Set<string>();
  /** 已递归过的 DL：防止「H3 关联的 DL」在外层循环里被再走一遍导致重复导入 */
  const visited = new WeakSet<Element>();

  /**
   * 递归遍历书签树。
   *
   * @param container 当前容器（DL）
   * @param folder 当前所在文件夹名；最外层容器不算文件夹，为 null
   * @param depth 当前深度（0 = 浏览器顶层容器层）
   */
  const walk = (container: Element, folder: string | null, depth: number): void => {
    for (const child of Array.from(container.children)) {
      if (child.tagName === 'DL') {
        // 浏览器解析产物：DL 可能直接嵌在 DL 里
        if (!visited.has(child)) walk(child, folder, depth);
      } else if (child.tagName === 'DT' || child.tagName === 'DD') {
        for (const node of Array.from(child.children)) {
          if (node.tagName === 'DL') {
            if (!visited.has(node)) walk(node, folder, depth);
          } else if (node.tagName === 'H3') {
            const name = (node.textContent ?? '').trim().slice(0, 50);
            const subDl = child.querySelector(':scope > DL') ?? nextSiblingDl(child);
            if (subDl) {
              visited.add(subDl);
              // 最外层（depth 0）的文件夹是浏览器自带容器（书签栏等），不作为分类
              const nextFolder = depth === 0 ? folder : name || folder;
              if (depth > 0 && name) folderSet.add(name);
              walk(subDl, nextFolder, depth + 1);
            }
          } else if (node.tagName === 'A') {
            const href = node.getAttribute('href')?.trim() ?? '';
            // 只收 http/https：javascript: 书签、占位文件夹等一律算无效
            if (!href || !/^https?:\/\//i.test(href)) {
              invalid++;
              continue;
            }
            const title = (node.textContent ?? '').trim().slice(0, 300);
            result.push({
              url: href.slice(0, 2000),
              ...(title ? { title } : {}),
              ...(folder ? { folder } : {}),
            });
          }
        }
      }
    }
  };

  const rootDl = doc.querySelector('dl');
  if (rootDl) walk(rootDl, null, 0);

  return { items: result, invalid, folderSet };
}

/**
 * 选择文件并立即解析出预览。
 *
 * @param event 文件选择事件
 */
async function onPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const picked = input.files?.[0] ?? null;
  input.value = '';
  if (!picked) return;

  parseError.value = null;
  try {
    const html = await picked.text();
    const parsed = parseBookmarksHtml(html);
    if (parsed.items.length === 0) {
      parseError.value = '没有解析出可导入的书签（请确认这是浏览器导出的书签 HTML 文件）';
      items.value = [];
      folders.value = [];
      invalidCount.value = 0;
      return;
    }
    items.value = parsed.items;
    invalidCount.value = parsed.invalid;
    folders.value = [...parsed.folderSet];
    file.value = picked;
  } catch {
    parseError.value = '文件读取失败，请重试';
    file.value = null;
  }
}

/**
 * 提交批量导入。
 *
 * 结果按「成功 / 跳过」分开展示：跳过不是错误，
 * 是批量导入的正常组成部分（重复收藏在所难免）。
 */
async function submitImport(): Promise<void> {
  if (items.value.length === 0 || importing.value) return;

  importing.value = true;
  try {
    const result = await store.importBookmarks({
      items: items.value,
      categoryId: targetCategoryId.value || null,
      folderAsCategory: folderAsCategory.value,
    });

    if (result.imported === 0) {
      toast.error('没有导入任何书签：全部都是重复或无效地址');
    } else {
      const parts = [`成功导入 ${result.imported} 条`];
      const skipped = result.duplicates + result.invalid;
      if (skipped > 0)
        parts.push(`跳过 ${skipped} 条（重复 ${result.duplicates}、无效 ${result.invalid}）`);
      if (result.categoriesCreated > 0) parts.push(`新建 ${result.categoriesCreated} 个分类`);
      toast.success(parts.join('，'));
    }

    model.value = false;
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '导入失败');
  } finally {
    importing.value = false;
  }
}
</script>

<template>
  <WbModal v-model="model" title="批量导入" size="md">
    <!-- 未选文件：选择入口 -->
    <div v-if="!file" class="pick">
      <label class="pick__area">
        <WbIcon name="upload" :size="22" />
        <span class="pick__title">选择书签 HTML 文件</span>
        <span class="pick__hint">
          从浏览器书签管理器导出（Chrome：书签管理器 → ⋮ → 导出书签）
        </span>
        <input class="pick__input" type="file" accept=".html,.htm" @change="onPicked" />
      </label>
      <p v-if="parseError" class="pick__error">{{ parseError }}</p>
    </div>

    <!-- 已解析：预览 + 选项 -->
    <div v-else class="preview">
      <div class="preview__stats">
        <span class="preview__file">{{ file.name }}</span>
        <span class="preview__count">
          解析出 <strong>{{ items.length }}</strong> 条书签
          <template v-if="folders.length > 0"> · {{ folders.length }} 个文件夹</template>
          <template v-if="invalidCount > 0"> · {{ invalidCount }} 条无效将跳过</template>
        </span>
      </div>

      <WbSelect
        v-model="targetCategoryId"
        :options="categoryOptions"
        aria-label="导入到分类"
        style="width: 100%"
      />

      <label class="preview__option">
        <input v-model="folderAsCategory" type="checkbox" />
        <span>按来源文件夹归类为分类（同名分类已存在时直接复用）</span>
      </label>
      <p class="preview__note">
        导入不会抓取网页信息，标题使用书签里自带的文字；之后可对单条收藏「刷新」补全。
      </p>
    </div>

    <template #footer="{ close }">
      <WbButton variant="ghost" size="sm" @click="close">取消</WbButton>
      <WbButton
        v-if="file"
        size="sm"
        :loading="importing"
        :disabled="items.length === 0"
        @click="submitImport"
      >
        导入 {{ items.length }} 条
      </WbButton>
    </template>
  </WbModal>
</template>

<style scoped lang="less">
.pick__area {
  position: relative;

  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;

  padding: 28px 16px;
  border: 1px dashed var(--wb-glass-border-soft);
  border-radius: var(--wb-radius-md, 12px);
  cursor: pointer;
  color: var(--wb-color-text-2);
  transition:
    border-color 0.15s ease,
    color 0.15s ease;

  &:hover {
    border-color: var(--wb-color-primary);
    color: var(--wb-color-text-1);
  }
}

/* 隐藏原生控件但保留可点击与键盘可达性 */
.pick__input {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
}

.pick__title {
  font-size: 13px;
  font-weight: 600;
}

.pick__hint {
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.pick__error {
  margin-top: 10px;
  font-size: 12px;
  color: var(--wb-color-danger, #e5484d);
}

.preview {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.preview__stats {
  display: flex;
  flex-direction: column;
  gap: 3px;

  padding: 10px 12px;
  border-radius: var(--wb-radius-md, 12px);
  background: color-mix(in srgb, var(--wb-color-text-3) 8%, transparent);
}

.preview__file {
  font-size: 12px;
  font-weight: 600;
  color: var(--wb-color-text-1);
  word-break: break-all;
}

.preview__count {
  font-size: 11.5px;
  color: var(--wb-color-text-3);

  strong {
    color: var(--wb-color-primary);
  }
}

.preview__option {
  display: flex;
  align-items: center;
  gap: 8px;

  font-size: 12.5px;
  color: var(--wb-color-text-2);
  cursor: pointer;

  input {
    accent-color: var(--wb-color-primary);
  }
}

.preview__note {
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--wb-color-text-3);
}
</style>
