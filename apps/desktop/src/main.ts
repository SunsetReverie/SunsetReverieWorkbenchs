import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  app,
  dialog,
  ipcMain,
  nativeImage,
  net,
  protocol,
  safeStorage,
  utilityProcess,
} from 'electron';
import type { UtilityProcess } from 'electron';
import { resolveAssetPath } from './app-protocol';
import {
  LOCAL_CONFIG,
  loadConfig,
  normalizeApiOrigin,
  saveConfig,
  type DesktopConfig,
} from './config';

/**
 * 桌面端主进程 —— **远程模式**。
 *
 * 只做四件事：加载本地前端资源（自定义协议）、注入连接信息、
 * 保管会话 token、管理窗口。**不启动任何内置服务** ——
 * 数据与接口都在用户配置的远程后台后面（形态对比见 PLAN §3.6）。
 *
 * 为什么前端资源走自定义协议而不是 `file://`：后者的 Origin 是 `null`，
 * 既进不了 CORS 白名单，`localStorage` 等 Web API 也受限。
 * 用 `app://workbench` 则是一个正常 origin —— 服务端的 `CORS_ORIGINS`
 * 填它即可精确放行。
 */

/** 自定义协议名与主机名；二者共同构成前端资源的 origin */
const SCHEME = 'app';
const HOST = 'workbench';
const APP_ORIGIN = `${SCHEME}://${HOST}`;

/**
 * 应用名。
 *
 * 必须显式设置：包名是 `@workbench/desktop`，而 Electron 默认拿它当应用名 ——
 * 于是用户数据目录会变成 `…/Application Support/@workbench/desktop/`，
 * 一个带斜杠的嵌套路径。看起来能跑，但排查「配置存哪了」时会绕远路。
 */
app.setName('Workbench');

/** 主窗口（连远程后台） */
let mainWindow: BrowserWindow | null = null;
/** 连接配置窗口（首次启动或改地址时） */
let setupWindow: BrowserWindow | null = null;

/**
 * 当前生效的远程地址（协议 handler 注入 CSP 时要用）。
 *
 * 单独存一份而不是每个请求去读配置文件：CSP 在**每个响应**上都要写，
 * 读文件属于浪费；而且配置只在启动与保存时变化，缓存是安全的。
 */
let activeApiOrigin = '';

/**
 * 组出页面用的 CSP。
 *
 * 没有 CSP 时 Electron 会给出安全警告，但那不是重点 —— 重点是：
 * 渲染进程里跑着 Markdown 渲染与 AI 回复等一批处理外部文本的代码，
 * 而桌面端的渲染进程持有会话 token。不限制来源，一段混进来的脚本
 * 就能把 token 发出去。
 *
 * 两处 `unsafe-inline` 是现实约束而非疏忽：
 * - `script-src`：`index.html` 里有首屏防主题闪烁的内联脚本；
 * - `style-src`：Vue 的作用域样式与动态 style 属性都需要它。
 * 真正要紧的是 `default-src 'self'` 与 `connect-src` 只放行自己的后台。
 *
 * @returns CSP 字符串
 */
function buildCsp(): string {
  const directives = [
    `default-src 'self'`,
    `script-src 'self' 'unsafe-inline'`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data: blob:`,
    `font-src 'self' data:`,
    // 只允许连自己的后台：多一个来源就等于多一条外发通道
    `connect-src 'self'${activeApiOrigin === '' ? '' : ` ${activeApiOrigin}`}`,
    // 桌面端不需要 iframe / object / 远程表单提交
    `frame-src 'none'`,
    `object-src 'none'`,
    `base-uri 'self'`,
  ];
  return directives.join('; ');
}

/**
 * 注册自定义协议的权限。
 *
 * 必须在 app ready **之前**完成，之后再调用不生效（Electron 的硬性要求）。
 * `standard: true` 是关键：它让 `app://workbench` 成为真正的 origin，
 * 相对路径、`localStorage`、以及「可被服务端 CORS 白名单精确放行」都依赖它。
 */
protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

/**
 * 前端产物目录。
 *
 * @returns 开发期为仓库里的 `apps/web/dist`，打包后为 resources/renderer
 */
function rendererRoot(): string {
  if (app.isPackaged) {
    // 打包时由 electron-builder 的 extraResources 放到 resources/renderer
    return join(process.resourcesPath, 'renderer');
  }
  // 开发期直接用已构建的前端产物（pnpm --filter @workbench/web build）
  return join(__dirname, '..', '..', 'web', 'dist');
}

/** 连接配置文件路径 */
function configFile(): string {
  return join(app.getPath('userData'), 'config.json');
}

/** 会话 token 文件路径 */
function tokenFile(): string {
  return join(app.getPath('userData'), 'session.bin');
}

/**
 * 读取会话 token。
 *
 * 系统密钥环不可用时（部分 Linux 环境）退化为明文存储：这比「功能直接不可用」
 * 更合适，但**必须说清楚**，而不是静默降级 —— 静默会让人以为它一直是加密的。
 *
 * @returns token；未登录或读取失败时为 null
 */
function readToken(): string | null {
  const file = tokenFile();
  if (!existsSync(file)) return null;

  try {
    const raw = readFileSync(file);
    return safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(raw)
      : raw.toString('utf8');
  } catch {
    // 解密失败（换机器、密钥环重置）按未登录处理：让用户重新登录即可
    return null;
  }
}

/**
 * 保存会话 token（优先加密）。
 *
 * @param token 明文 token
 */
function writeToken(token: string): void {
  const file = tokenFile();
  if (safeStorage.isEncryptionAvailable()) {
    writeFileSync(file, safeStorage.encryptString(token));
    return;
  }
  console.warn('[workbench] 系统密钥环不可用，会话 token 将以明文保存在本机');
  writeFileSync(file, token, 'utf8');
}

/** 清除会话 token */
function clearTokenFile(): void {
  rmSync(tokenFile(), { force: true });
}

/**
 * 处理 `app://` 请求：把本地前端产物喂给渲染进程。
 *
 * 这条 handler 同时解释了「远程模式为什么不启服务」——
 * 页面来自本地协议，数据与接口全部发往远程地址。
 */
function registerProtocolHandler(): void {
  protocol.handle(SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.hostname !== HOST) return new Response('Not found', { status: 404 });

    const root = rendererRoot();
    let target = resolveAssetPath(root, url.pathname);

    // 越界（含路径穿越尝试）一律 403：不透露任何「这个文件存不存在」的信息
    if (target === null) return new Response('Forbidden', { status: 403 });

    /**
     * SPA fallback：前端是 history 路由，`app://workbench/notes/123`
     * 这类地址在磁盘上并不存在，要落回 index.html 交给前端路由。
     * 判据是「路径里没有扩展名」—— 资源请求都带扩展名，不会被这条吞掉。
     */
    if (!existsSync(target) && !/\.[a-z0-9]+$/i.test(url.pathname)) {
      target = join(root, 'index.html');
    }
    if (!existsSync(target)) return new Response('Not found', { status: 404 });

    const response = await net.fetch(pathToFileURL(target).toString());

    /**
     * 注入 CSP。
     *
     * 不能在 `index.html` 里写 `<meta http-equiv>`：那样 `connect-src`
     * 就得写成通配，等于把「只连自己的后台」这条约束丢掉。
     * 在这里加则可以按当前配置的远程地址精确放行。
     */
    const headers = new Headers(response.headers);
    headers.set('Content-Security-Policy', buildCsp());

    return new Response(response.body, { status: response.status, headers });
  });
}

/**
 * 创建主窗口。
 *
 * @param apiOrigin 远程后台地址（由 preload 注入给前端）
 * @returns 主窗口
 */
function createMainWindow(apiOrigin: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    // 与浅色主题背景近似，减少启动瞬间的白屏
    backgroundColor: '#eef1ff',
    show: false,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      // 渲染进程只加载本地资源，不需要任何 Node 能力
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // 基址必须在页面脚本执行前就绪，故走启动参数而不是 IPC
      additionalArguments: [`--wb-api-origin=${apiOrigin}`],
    },
  });

  win.once('ready-to-show', () => win.show());

  // 加载结果写日志：白屏类问题（协议没生效、资源 404、脚本报错）
  // 在界面上只能看出「一片空白」，日志是唯一的线索
  win.webContents.on('did-finish-load', () => console.log('[workbench] 页面加载完成'));
  win.webContents.on('did-fail-load', (_event, code, description, url) => {
    console.error(`[workbench] 页面加载失败：${code} ${description} ${url}`);
  });

  /**
   * 关窗口的语义分两种情形：
   *
   * - **有后台任务在跑**（番茄钟计时中）→ 收进托盘，不退出。
   *   Web 端「关标签即中止」是浏览器限制，桌面端靠托盘摆脱它（见 PLAN §4 番茄钟）；
   *   若这里直接退出，用户顺手关窗口就把计时丢了。
   * - **没有任务** → 正常退出。任务结束后必须回到这个语义，
   *   否则应用会悄悄滞留在托盘里，让人以为早就关了。
   */
  win.on('close', (event) => {
    // forceClosing 是「切换连接配置」这类主动关窗，必须放行
    if (forceClosing.has(win) || !keepAlive || isQuitting) return;

    event.preventDefault();
    win.hide();

    // 只提示一次：每次关闭都弹通知会让人烦，而「窗口不见了」这件事第一次最需要解释
    if (!trayHintShown && Notification.isSupported()) {
      trayHintShown = true;
      new Notification({
        title: '工作台仍在后台运行',
        body: '番茄钟计时中，点托盘图标可重新打开窗口',
        silent: true,
      }).show();
    }
  });

  void win.loadURL(`${APP_ORIGIN}/`);
  return win;
}

/**
 * 创建连接配置窗口（首次启动，或用户要改地址）。
 *
 * @returns 配置窗口
 */
function createSetupWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 600,
    height: 560,
    resizable: false,
    backgroundColor: '#eef1ff',
    show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => win.show());
  void win.loadFile(join(__dirname, '..', 'renderer', 'setup.html'));
  return win;
}

/** 托盘实例（应用存活期间常驻） */
let tray: Tray | null = null;

/** 是否正在退出（用来区分「用户关窗口」与「真的要退出」） */
let isQuitting = false;

/**
 * 是否有需要后台继续的任务（番茄钟计时中）。
 *
 * 由渲染进程经 `setKeepAlive` 上报 —— 页面里在跑什么，主进程无从得知。
 */
let keepAlive = false;

/** 托盘角标数字（用于提示文字与菜单文案） */
let trayBadge = 0;

/** 是否已经提示过「窗口收进托盘」（避免每次关闭都弹一次通知） */
let trayHintShown = false;

/**
 * 托盘图标路径。
 *
 * macOS 用**模板图**（纯黑 + alpha）：系统会按菜单栏深浅自动反色，
 * 彩色图标在深色菜单栏上会糊成一团；其余平台底色不可预知，用彩色图。
 *
 * @returns 图标绝对路径
 */
function trayIconPath(): string {
  const name = process.platform === 'darwin' ? 'trayTemplate.png' : 'tray.png';
  return join(__dirname, '..', 'assets', name);
}

/**
 * 设置托盘角标。
 *
 * 平台差异说明：macOS 支持在 dock 上显示数字角标；Windows 的托盘角标需要
 * 额外的 overlay 图标资源（另外生成一套 16px 图），这里先用**提示文字**
 * 承载同样的信息 —— 宁可少一个视觉角标，也不为它再引一套图标流程。
 *
 * @param count 角标数字，0 表示清除
 */
function applyTrayBadge(count: number): void {
  trayBadge = Math.max(0, Math.floor(count));

  if (process.platform === 'darwin') {
    app.dock?.setBadge(trayBadge > 0 ? String(trayBadge) : '');
  }

  tray?.setToolTip(trayBadge > 0 ? `Workbench · ${trayBadge} 项进行中` : 'Workbench');
}

/**
 * 收进托盘（窗口隐藏，进程与后台任务继续）。
 */
function hideToTray(): void {
  mainWindow?.hide();
}

/**
 * 需要强制关闭的窗口（用于绕过「计时中收进托盘」的拦截）。
 *
 * 用 WeakSet 而不是一个全局布尔：多窗口（主窗口 + 向导窗口）下布尔会误伤另一个。
 */
const forceClosing = new WeakSet<BrowserWindow>();

/**
 * 强制关掉窗口。
 *
 * 切换连接配置时必须真的关掉：`close()` 在番茄钟计时中会走「收进托盘」分支，
 * 结果是窗口只是被隐藏、引用却被清空 —— 既留下看不见的窗口，也会让
 * `openInitialWindow()` 再建一个，最后变成「两个窗口，其中一个永远看不到」。
 *
 * @param win 目标窗口（可为 null 或已销毁）
 */
function forceClose(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed()) return;
  forceClosing.add(win);
  win.close();
}

/**
 * 打开连接设置向导（从托盘菜单进入）。
 *
 * 先关主窗口再开向导：向导保存后会按新配置重新打开主窗口，
 * 因此这一步是**换数据源**的入口，而不是叠加一个设置页。
 */
function openConnectionSetup(): void {
  forceClose(mainWindow);
  mainWindow = null;

  if (setupWindow && !setupWindow.isDestroyed()) {
    setupWindow.show();
    setupWindow.focus();
    return;
  }
  setupWindow = createSetupWindow();
}

/**
 * 切换主窗口显隐（点击托盘图标的惯例行为）。
 *
 * 窗口可能已经被关掉（无窗口时）—— 那就重新走一次打开流程，
 * 而不是留着一个点了没反应的托盘图标。
 */
function toggleMainWindow(): void {
  if (!mainWindow) {
    void openInitialWindow();
    return;
  }

  if (mainWindow.isVisible()) {
    mainWindow.hide();
  } else {
    mainWindow.show();
    mainWindow.focus();
  }
}

/**
 * 设置窗口置顶并同步托盘菜单的勾选状态。
 *
 * 两处入口（应用内按钮、托盘菜单）改的是同一个状态，不重建菜单就会出现
 * 「菜单里显示没勾、窗口其实已经置顶」的错位。
 *
 * @param on 是否置顶
 */
function applyAlwaysOnTop(on: boolean): void {
  mainWindow?.setAlwaysOnTop(on);
  refreshTrayMenu(on);
}

/**
 * 重建托盘菜单（用于同步「窗口置顶」勾选态）。
 *
 * 菜单刻意保持精简（显示主界面 / 置顶 / 退出）：托盘菜单不是第二个导航栏，
 * 功能入口留在应用里更不容易迷路。
 *
 * @param alwaysOnTop 当前置顶状态
 */
function refreshTrayMenu(alwaysOnTop: boolean): void {
  if (!tray) return;

  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示主界面', click: toggleMainWindow },
      {
        label: '窗口置顶',
        type: 'checkbox',
        checked: alwaysOnTop,
        click: (item) => applyAlwaysOnTop(item.checked),
      },
      { type: 'separator' },
      {
        label: '连接设置…',
        click: () => openConnectionSetup(),
      },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]),
  );
}

/**
 * 创建托盘。
 *
 * 应用启动即常驻：番茄钟要在窗口收起来后继续跑，托盘是它唯一的可见入口。
 */
function createTray(): void {
  const icon = nativeImage.createFromPath(trayIconPath());
  // 模板图必须显式声明：否则 macOS 会把它当彩色图原样绘制，深色菜单栏下看不见
  if (process.platform === 'darwin') icon.setTemplateImage(true);

  tray = new Tray(icon);
  tray.on('click', toggleMainWindow);

  applyTrayBadge(0);
  refreshTrayMenu(false);

  // 托盘不可见时（图标缺失、菜单栏被隐藏）界面上没有任何提示，只能靠日志
  console.log(`[workbench] 托盘已创建（${trayIconPath()}）`);
}

/** 内置服务进程（仅本机形态） */
let serverProcess: UtilityProcess | null = null;

/**
 * 内置服务的迁移目录。
 *
 * 迁移是 `.sql` 文件，没法打进 bundle，只能随包携带：
 * 开发期指向仓库里的源码目录，打包后取 extraResources 里的那份。
 *
 * @returns 迁移目录绝对路径
 */
function migrationsDir(): string {
  if (app.isPackaged) return join(process.resourcesPath, 'migrations');
  return join(__dirname, '..', '..', 'server', 'migrations');
}

/**
 * 启动内置服务（本机形态），返回它的地址。
 *
 * 服务跑在**独立进程**里而不是主进程内：`node:sqlite` 是同步 API，
 * 一次大查询就会卡住窗口（见工程规范 §6.2）。
 *
 * 端口用 `0` 由系统分配，避免与用户机器上的其他进程（含另一个开发服务）冲突；
 * 实际端口靠服务启动后回传，而不是解析日志文本 —— 后者一改日志格式就断。
 *
 * @returns 内置服务的 origin，如 `http://127.0.0.1:51234`
 * @throws Error 启动失败或超时
 */
async function startLocalServer(): Promise<string> {
  const dataDir = join(app.getPath('userData'), 'workbench');
  mkdirSync(dataDir, { recursive: true });

  const child = utilityProcess.fork(join(__dirname, 'server.cjs'), [], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      // 只监听回环：内置服务不该被局域网里的其他设备访问到
      HOST: '127.0.0.1',
      PORT: '0',
      DATA_DIR: dataDir,
      MIGRATIONS_DIR: migrationsDir(),
      // 页面来自 app://workbench（自定义协议），对内置服务而言是跨源
      CORS_ORIGINS: APP_ORIGIN,
    },
    stdio: 'pipe',
  });

  serverProcess = child;
  // 把内置服务的日志带出来：出问题时用户和我们都需要看到它
  child.stdout?.on('data', (chunk: Buffer) => process.stdout.write(`[server] ${chunk.toString()}`));
  child.stderr?.on('data', (chunk: Buffer) => process.stderr.write(`[server] ${chunk.toString()}`));

  return await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('内置服务启动超时（20 秒）')), 20_000);

    child.on('message', (message: { type?: string; port?: number }) => {
      if (message.type !== 'listening' || typeof message.port !== 'number') return;
      clearTimeout(timer);
      resolve(`http://127.0.0.1:${message.port}`);
    });

    child.on('exit', (code) => {
      clearTimeout(timer);
      serverProcess = null;
      // 已经 resolve 过的 promise 会忽略这次 reject，这里不会误报
      reject(new Error(`内置服务意外退出（代码 ${code ?? '未知'}）`));
    });
  });
}

/**
 * 打开初始窗口：无配置先走向导，有配置则按形态准备好后端再开窗口。
 *
 * 本机形态必须先等内置服务起来拿到端口 —— 否则窗口会打开一个连不上的地址，
 * 用户看到的是白屏或「无法连接」，而真正的原因还在日志里。
 */
async function openInitialWindow(): Promise<void> {
  const config = loadConfig(configFile());
  if (config === null) {
    setupWindow = createSetupWindow();
    return;
  }

  try {
    if (config.mode === 'local') {
      console.log('[workbench] 本机形态：正在拉起内置服务…');
      activeApiOrigin = await startLocalServer();
      console.log(`[workbench] 内置服务已就绪：${activeApiOrigin}`);
    } else {
      if (!config.apiOrigin) throw new Error('远程形态的配置缺少地址');
      activeApiOrigin = config.apiOrigin;
      console.log(`[workbench] 远程形态：${activeApiOrigin}`);
    }
    mainWindow = createMainWindow(activeApiOrigin);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // 先落日志再弹窗：对话框是模态的、内容也贴不出堆栈，
    // 排查时真正有用的是这行输出
    console.error('[workbench] 启动失败：', message);
    dialog.showErrorBox('无法启动工作台', message);
    app.quit();
  }
}

/** 注册渲染进程可调用的 IPC */
function registerIpc(): void {
  ipcMain.handle('wb:token:get', () => readToken());

  ipcMain.handle('wb:token:set', (_event, token: unknown) => {
    if (typeof token === 'string' && token !== '') writeToken(token);
  });

  ipcMain.handle('wb:token:clear', () => clearTokenFile());

  // ---- 窗口与托盘 ----
  ipcMain.handle('wb:window:set-always-on-top', (_event, on: unknown) => {
    applyAlwaysOnTop(on === true);
  });

  ipcMain.handle('wb:window:minimize-to-tray', () => {
    hideToTray();
  });

  ipcMain.handle('wb:window:set-tray-badge', (_event, count: unknown) => {
    applyTrayBadge(typeof count === 'number' ? count : 0);
  });

  ipcMain.handle('wb:window:set-keep-alive', (_event, on: unknown) => {
    keepAlive = on === true;
  });

  // ---- 系统通知 ----
  ipcMain.handle('wb:notify', (_event, raw: unknown) => {
    const payload = (raw ?? {}) as { title?: unknown; body?: unknown; silent?: unknown };
    if (typeof payload.title !== 'string' || payload.title === '') return;
    if (!Notification.isSupported()) return;

    new Notification({
      title: payload.title,
      body: typeof payload.body === 'string' ? payload.body : '',
      silent: payload.silent === true,
    }).show();
  });

  /**
   * 保存连接配置（向导页调用）。
   *
   * 校验放在主进程：渲染进程传来的值一律不可信（哪怕是我们自己的页面）——
   * 这个地址会被拿去拼所有请求，放行一个非法值等于让应用去连未知主机。
   */
  ipcMain.handle('wb:config:save', async (_event, raw: unknown): Promise<string | null> => {
    const input = (raw ?? {}) as { mode?: unknown; apiOrigin?: unknown };

    let config: DesktopConfig;
    if (input.mode === 'local') {
      config = { ...LOCAL_CONFIG };
    } else if (input.mode === 'remote') {
      const origin =
        typeof input.apiOrigin === 'string' ? normalizeApiOrigin(input.apiOrigin) : null;
      if (origin === null) return '请填写以 http:// 或 https:// 开头的完整地址';
      config = { mode: 'remote', apiOrigin: origin };
    } else {
      return '请选择使用方式';
    }

    saveConfig(configFile(), config);

    // 换形态等于换数据源：先停掉当前的内置服务（若有），再按新配置开窗口
    serverProcess?.kill();
    serverProcess = null;

    // 用 forceClose 而不是 close：计时中普通关闭会走「收进托盘」分支，
    // 窗口留下来、引用却被清空，之后又会新建一个 —— 变成看不见的重复窗口
    forceClose(setupWindow);
    setupWindow = null;
    forceClose(mainWindow);
    mainWindow = null;

    await openInitialWindow();
    return null;
  });
}

/**
 * 单实例锁：重复启动时聚焦已有窗口，而不是再开一个。
 * 两个实例会共用同一份配置与 token 文件，互相覆盖的状态很难查。
 */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = mainWindow ?? setupWindow;
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  void app.whenReady().then(() => {
    registerProtocolHandler();
    registerIpc();
    // 托盘先于窗口创建：番茄钟需要在窗口收起来之后仍有可见入口
    createTray();
    void openInitialWindow();

    app.on('activate', () => {
      // macOS：点 dock 图标时若已无窗口则重开
      if (BrowserWindow.getAllWindows().length === 0) void openInitialWindow();
    });
  });
}

/**
 * 退出前先停掉内置服务。
 *
 * 留着它会让数据目录被另一个进程占着：下次启动一旦出问题，
 * 排查方向会被引到「数据库被锁」上，而真实原因只是上一次没退干净。
 */
app.on('will-quit', () => {
  serverProcess?.kill();
  serverProcess = null;
});

/**
 * 关掉窗口即结束使用（macOS 同样退出）。
 *
 * 刻意不跟随 macOS 的「关窗口但留在 dock」惯例：这是单窗口个人应用，
 * 留着一个什么也不做的进程，只会让人怀疑「是不是还在后台跑」。
 */
app.on('window-all-closed', () => {
  app.quit();
});

/**
 * 标记「正在退出」。
 *
 * 必须发生在窗口关闭**之前**：否则 `keepAlive` 会把 close 事件一直拦下来，
 * 表现为「点了退出但应用还赖在托盘里」。
 */
app.on('before-quit', () => {
  isQuitting = true;
});
