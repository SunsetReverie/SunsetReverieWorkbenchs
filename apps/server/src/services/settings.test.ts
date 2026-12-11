import {
  DEFAULT_FONT,
  DEFAULT_OFFWORK_TIME,
  ERROR_CODES,
  QUICK_ENTRY_KEYS,
  type Settings,
} from '@workbench/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, dataOf, request, type TestContext } from '../test/harness';

/**
 * 设置接口的集成测试。
 *
 * `patchSettings` 完全由 SettingsSchema 驱动（逐项校验、未知键拒绝），
 * 因此这里测的其实是「schema 本身写对了没有」。
 *
 * 最要紧的是 `dashboard.quickEntries` 上的 **refine（禁止重复）**：
 * 重复 key 若被放过去，界面上会出现两个一模一样的格子，
 * 而接口与类型看起来都毫无异常 —— 这类「静默失效」只能靠用例兜住。
 */

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
});

afterAll(async () => {
  await ctx.cleanup();
});

/** 读一次完整设置 */
async function readSettings(): Promise<Settings> {
  return dataOf<Settings>(await request(ctx, { method: 'GET', url: '/settings' }));
}

/** 写设置（返回原始响应，便于断言错误码） */
async function patch(entries: Record<string, unknown>) {
  return request(ctx, { method: 'PATCH', url: '/settings', payload: entries });
}

describe('★ 设置 · 快捷入口偏好', () => {
  /*
   * ⚠️ 本用例断言的是「库里没有这一行时的默认值」，因此必须**最先执行** ——
   * 后面的用例会写入偏好。同文件内的用例按声明顺序串行执行，可以依赖这一点。
   */
  it('从未设置过时返回全量入口（老用户无需迁移）', async () => {
    const settings = await readSettings();
    expect(settings['dashboard.quickEntries']).toEqual([...QUICK_ENTRY_KEYS]);
    expect(settings['appearance.fontFamily']).toBe(DEFAULT_FONT);
  });

  it('首次升级补入新模块入口，之后仍可手动隐藏', async () => {
    const migrated = await readSettings();
    expect(migrated['dashboard.quickEntries']).toContain('almanac');
    expect(migrated['sidebar.navs']).toContain('almanac');
    expect(migrated['dashboard.quickEntries']).toContain('password');
    expect(migrated['sidebar.navs']).toContain('password');

    const saved = dataOf<Settings>(
      await patch({
        'dashboard.quickEntries': ['notes'],
        'sidebar.navs': ['dashboard', 'settings'],
      }),
    );
    expect(saved['dashboard.quickEntries']).toEqual(['notes']);
    expect(saved['sidebar.navs']).toEqual(['dashboard', 'settings']);

    // 迁移只做一次：隐藏后的选择必须原样保留
    expect((await readSettings())['dashboard.quickEntries']).toEqual(['notes']);
  });

  it('保存「子集 + 顺序」后能原样读回', async () => {
    const preferred = ['pomodoro', 'notes', 'tools'];

    const saved = dataOf<Settings>(await patch({ 'dashboard.quickEntries': preferred }));
    expect(saved['dashboard.quickEntries']).toEqual(preferred);

    // 再走一次 GET：PATCH 的返回与 GET 若不一致，说明其中一条路径没走同一套合并逻辑
    expect((await readSettings())['dashboard.quickEntries']).toEqual(preferred);
  });

  it('接受空数组（全部隐藏是合法状态，界面显示空态）', async () => {
    const saved = dataOf<Settings>(await patch({ 'dashboard.quickEntries': [] }));
    expect(saved['dashboard.quickEntries']).toEqual([]);
  });

  it('拒绝契约之外的 key', async () => {
    const response = await patch({ 'dashboard.quickEntries': ['notes', 'not-an-entry'] });
    expect(response.json().code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('★ 拒绝重复的 key', async () => {
    const response = await patch({ 'dashboard.quickEntries': ['notes', 'notes'] });
    expect(response.json().code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('拒绝未知设置项（而不是静默写进去）', async () => {
    const response = await patch({ 'dashboard.notARealSetting': true });
    expect(response.json().code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });
});

describe('★ 设置 · 下班倒计时', () => {
  it('未设置时默认 18:00', async () => {
    const settings = await readSettings();
    expect(settings['dashboard.offworkTime']).toBe(DEFAULT_OFFWORK_TIME);
  });

  it('保存本地 HH:mm 后原样读回', async () => {
    const saved = dataOf<Settings>(await patch({ 'dashboard.offworkTime': '19:30' }));
    expect(saved['dashboard.offworkTime']).toBe('19:30');
    expect((await readSettings())['dashboard.offworkTime']).toBe('19:30');
  });

  it.each(['24:00', '18:60', '9:00', '18:00:00'])('拒绝非法下班时间 %s', async (value) => {
    const response = await patch({ 'dashboard.offworkTime': value });
    expect(response.json().code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });
});

describe('★ 设置 · 界面字体', () => {
  it('保存后能原样读回', async () => {
    const saved = dataOf<Settings>(await patch({ 'appearance.fontFamily': 'harmony' }));
    expect(saved['appearance.fontFamily']).toBe('harmony');
    expect((await readSettings())['appearance.fontFamily']).toBe('harmony');
  });

  it('拒绝契约之外的字体', async () => {
    const response = await patch({ 'appearance.fontFamily': 'comic-sans' });
    expect(response.json().code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });
});
