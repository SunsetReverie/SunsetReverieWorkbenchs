<script setup lang="ts">
import { ref, watch } from 'vue';
import { formatBytes, formatRelativeTime } from '@workbench/core';
import type { TrashedFile } from '@workbench/shared';
import {
  WbButton,
  WbEmpty,
  WbModal,
  WbSkeleton,
  WbTooltip,
  confirmDialog,
  toast,
} from '@workbench/ui';
import { useFilesStore } from '../stores/files';

/**
 * 文件回收站弹层。
 *
 * 列出软删文件，支持单个恢复 / 彻底删除与一键清空。
 * 数据与动作直接走 files store —— 它是文件模块的专属弹层，
 * 不做成通用组件（与 ContainerManager 的通用定位不同）。
 */

/** 双向绑定的显示状态 */
const model = defineModel<boolean>({ required: true });

const store = useFilesStore();

/** 清空操作进行中（防止重复点击） */
const emptying = ref(false);

// 每次打开都重新拉取：弹层虽常驻内存，但回收站内容会随删除、gc 变化
watch(model, (visible) => {
  if (visible) void store.fetchTrash();
});

/**
 * 恢复单个文件到原位置。
 *
 * @param file 回收站文件
 */
async function onRestore(file: TrashedFile): Promise<void> {
  try {
    await store.restoreFromTrash(file.id);
    toast.success(`已恢复「${file.name}」`);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '恢复失败');
  }
}

/**
 * 彻底删除单个文件（二次确认，不可恢复）。
 *
 * @param file 回收站文件
 */
async function onPurge(file: TrashedFile): Promise<void> {
  const confirmed = await confirmDialog({
    title: '彻底删除',
    description: `「${file.name}」将被永久删除，无法恢复。`,
    confirmText: '彻底删除',
    danger: true,
  });
  if (!confirmed) return;

  try {
    await store.purgeFromTrash(file.id);
    toast.success(`已彻底删除「${file.name}」`);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '删除失败');
  }
}

/**
 * 清空回收站（二次确认，不可恢复）。
 */
async function onEmpty(): Promise<void> {
  const confirmed = await confirmDialog({
    title: '清空回收站',
    description: `回收站里的 ${store.trash.length} 个文件将被永久删除，无法恢复。`,
    confirmText: '全部删除',
    danger: true,
  });
  if (!confirmed) return;

  emptying.value = true;
  try {
    const result = await store.emptyTrash();
    toast.success(`已删除 ${result.removed} 个文件，释放 ${formatBytes(result.freedBytes)}`);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '清空失败');
  } finally {
    emptying.value = false;
  }
}
</script>

<template>
  <WbModal v-model="model" title="回收站" size="lg" cancel-text="关闭">
    <div class="trash-body">
      <WbSkeleton v-if="store.trashLoading" variant="text" :lines="6" />

      <WbEmpty
        v-else-if="store.trash.length === 0"
        icon="trash"
        title="回收站是空的"
        description="删除的文件会在这里保留 7 天，之后自动清理"
      />

      <template v-else>
        <p v-if="store.trashTotal > store.trash.length" class="trash-note">
          仅显示最近删除的 {{ store.trash.length }} 个（共 {{ store.trashTotal }} 个），
          其余将在保留期结束后自动清理
        </p>

        <ul class="trash-list">
          <li v-for="file in store.trash" :key="file.id" class="trash-row">
            <span class="trash-tile" aria-hidden="true">{{
              file.name.charAt(0).toUpperCase()
            }}</span>
            <div class="trash-info">
              <WbTooltip :content="file.name">
                <p class="trash-name">{{ file.name }}</p>
              </WbTooltip>
              <p class="trash-meta">
                {{ formatBytes(file.size) }} · 删除于 {{ formatRelativeTime(file.deletedAt) }}
              </p>
            </div>
            <div class="trash-actions">
              <WbButton size="sm" variant="ghost" @click="onRestore(file)">恢复</WbButton>
              <WbButton size="sm" variant="ghost" danger @click="onPurge(file)">彻底删除</WbButton>
            </div>
          </li>
        </ul>
      </template>
    </div>

    <template #footer="{ close }">
      <WbButton
        v-if="store.trash.length > 0"
        variant="ghost"
        danger
        :loading="emptying"
        @click="onEmpty"
      >
        清空回收站
      </WbButton>
      <WbButton variant="glass" @click="close">关闭</WbButton>
    </template>
  </WbModal>
</template>

<style scoped lang="less">
.trash-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 220px;
}

.trash-note {
  padding: 8px 12px;
  border-radius: 8px;
  font-size: 12px;
  color: var(--wb-color-text-3);
  background: color-mix(in srgb, var(--wb-color-text-3) 8%, transparent);
}

.trash-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.trash-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 10px;
  border-radius: 10px;

  &:hover {
    background: color-mix(in srgb, var(--wb-color-text-3) 8%, transparent);
  }
}

.trash-tile {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  font-size: 15px;
  font-weight: 600;
  color: var(--wb-color-on-primary);
  background: var(--wb-gradient);
}

.trash-info {
  flex: 1;
  min-width: 0;
}

.trash-name {
  overflow: hidden;
  margin: 0;
  font-size: 13px;
  font-weight: 500;
  color: var(--wb-color-text-1);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.trash-meta {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.trash-actions {
  display: flex;
  flex-shrink: 0;
  gap: 4px;
}
</style>
