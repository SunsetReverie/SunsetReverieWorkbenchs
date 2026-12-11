import type { AppFastify } from '../app';
import { aiRoutes } from './ai.route';
import { authRoutes } from './auth.route';
import { bookmarkRoutes } from './bookmark.route';
import { fileRoutes } from './file.route';
import { noteRoutes } from './note.route';
import { notificationRoutes } from './notification.route';
import { moodRoutes } from './mood.route';
import { scheduleRoutes } from './schedule.route';
import { passwordRoutes } from './password.route';
import { pomodoroRoutes } from './pomodoro.route';
import { searchRoutes } from './search.route';
import { systemRoutes } from './system.route';
import { settingsRoutes } from './settings.route';
import { statsRoutes } from './stats.route';
import { tagRoutes } from './tag.route';
import { todoRoutes } from './todo.route';

/**
 * 路由总入口。
 *
 * 统一在 `buildApp` 里以 `/api/v1` 前缀注册，路由文件内部只写相对路径 ——
 * 这样改前缀只需要动一处。
 *
 * @param app Fastify 实例
 */
export async function registerRoutes(app: AppFastify): Promise<void> {
  await app.register(authRoutes);
  await app.register(aiRoutes);
  await app.register(settingsRoutes);
  await app.register(tagRoutes);
  await app.register(todoRoutes);
  await app.register(noteRoutes);
  await app.register(bookmarkRoutes);
  await app.register(fileRoutes);
  await app.register(pomodoroRoutes);
  await app.register(moodRoutes);
  await app.register(scheduleRoutes);
  await app.register(passwordRoutes);
  await app.register(notificationRoutes);
  await app.register(statsRoutes);
  await app.register(searchRoutes);
  await app.register(systemRoutes);
}
