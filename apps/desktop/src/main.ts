import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { get as httpGet } from 'node:http';
import { connect as netConnect, createServer } from 'node:net';
import { dirname, join } from 'node:path';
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
  session,
  shell,
} from 'electron';
import type { MenuItemConstructorOptions } from 'electron';
import { resolveAssetPath } from './app-protocol';
import {
  LOCAL_CONFIG,
  loadConfig,
  normalizeApiOrigin,
  saveConfig,
  type DesktopConfig,
} from './config';

/**
 * 桌面端主进程。
 *
 * 职责：加载本地前端资源（自定义协议）、注入连接信息、保管会话 token、
 * 管理窗口；**本机形态**下还要拉起并看护内置服务（远程形态则直连用户配置的
 * 后台，数据与接口都在远端 —— 形态对比见 PLAN §3.6）。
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
app.setName('SunsetReverieWorkbenchs');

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
 * 把窗口最大化状态转发给渲染进程，自绘按钮据此切换「最大化 / 还原」图标。
 *
 * @param win 需要上报状态的窗口
 */
function forwardMaximizeState(win: BrowserWindow): void {
  win.on('maximize', () => win.webContents.send('wb:window:maximized-change', true));
  win.on('unmaximize', () => win.webContents.send('wb:window:maximized-change', false));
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
    // Windows 隐藏系统标题栏但保留窗口边框（拖边缩放仍可用），三个窗口按钮由页面自绘；
    // macOS 沿用交通灯避让的 hiddenInset，其他平台维持系统默认。
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const }
      : process.platform === 'win32'
        ? { titleBarStyle: 'hidden' as const, titleBarOverlay: false }
        : {}),
    // Windows/Linux 默认隐藏应用菜单栏（按 Alt 可呼出）：应用没有任何菜单功能，
    // 一排 File/Edit/View 挂在标题栏下面只会显得像没写完
    autoHideMenuBar: true,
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

  // 自绘标题栏的最大化按钮要随窗口状态切换图标
  forwardMaximizeState(win);

  // 加载结果写日志：白屏类问题（协议没生效、资源 404、脚本报错）
  // 在界面上只能看出「一片空白」，日志是唯一的线索
  win.webContents.on('did-finish-load', () => console.log('[workbench] 页面加载完成'));
  win.webContents.on('did-fail-load', (_event, code, description, url) => {
    console.error(`[workbench] 页面加载失败：${code} ${description} ${url}`);
  });

  /**
   * 页面里的外链（例如「关于 → 下载更新」指向 GitHub Releases）走系统浏览器。
   * 只允许 http(s)，避免把用户数据里的异常协议交给 shell.openExternal；
   * 拒绝新建 Electron 窗口，保证点击后跳到浏览器而不是应用内空白窗。
   */
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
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
    backgroundColor: '#eef1ff',
    show: false,
    // 与主窗口一致：Windows 下隐藏系统标题栏，三个按钮由 setup.html 自绘。
    ...(process.platform === 'win32'
      ? { titleBarStyle: 'hidden' as const, titleBarOverlay: false }
      : {}),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => win.show());
  forwardMaximizeState(win);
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

  tray?.setToolTip(
    trayBadge > 0 ? `SunsetReverieWorkbenchs · ${trayBadge} 项进行中` : 'SunsetReverieWorkbenchs',
  );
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
 * 让回环地址永远直连（不走系统代理）。
 *
 * Windows 上一种典型的「连不上本机服务」：系统代理或 Proxifier 这类强制代理
 * 软件，把页面发往 `127.0.0.1` 的请求也交给了代理 —— 服务是好的，坏的是这条路
 * （表现为服务日志一切正常，但主进程探活与页面请求双双失败）。
 * 这里显式声明回环地址绕过代理。
 *
 * 只影响回环：远程形态的服务器地址该走代理还是走代理。
 */
function configureLoopbackBypass(): void {
  void session.defaultSession
    .setProxy({ proxyBypassRules: '127.0.0.1,localhost,[::1]' })
    .catch((error: unknown) => {
      logMain(`设置回环直连失败：${error instanceof Error ? error.message : String(error)}`);
    });
}

/**
 * 安装中文应用菜单。
 *
 * 默认菜单是 Electron 内置的英文模板（File / Edit / View / Window），
 * 与界面语言不一致，因此启动时整体替换成中文模板。
 *
 * 菜单项一律用 `role` 而不是手写 `click`：role 会把标准快捷键一并绑好 ——
 * macOS 的 ⌘C/⌘V/⌘Q 完全依赖菜单角色，删掉菜单等于删掉快捷键。
 *
 * 关于**样式**：Windows/Linux 的菜单栏是系统原生控件，颜色、字体、圆角
 * 全由操作系统绘制，无法套用应用自己的玻璃拟态皮肤（这是平台限制，
 * 不是没写样式）。窗口开了 `autoHideMenuBar`，日常看不到它，按 `Alt` 才呼出；
 * 若哪天要它常驻且视觉统一，只能走「隐藏原生菜单 + 自绘标题栏」这条路。
 */
function installAppMenu(): void {
  const isMac = process.platform === 'darwin';
  const appName = app.name;

  /** macOS 专属：应用菜单（Windows/Linux 上不建，否则多一个空菜单项） */
  const appMenu: MenuItemConstructorOptions = {
    label: appName,
    submenu: [
      { role: 'about', label: `关于 ${appName}` },
      { type: 'separator' },
      { role: 'services', label: '服务' },
      { type: 'separator' },
      { role: 'hide', label: `隐藏 ${appName}` },
      { role: 'hideOthers', label: '隐藏其他' },
      { role: 'unhide', label: '全部显示' },
      { type: 'separator' },
      { role: 'quit', label: `退出 ${appName}` },
    ],
  };

  const editMenu: MenuItemConstructorOptions = {
    label: '编辑',
    submenu: [
      { role: 'undo', label: '撤销' },
      { role: 'redo', label: '重做' },
      { type: 'separator' },
      { role: 'cut', label: '剪切' },
      { role: 'copy', label: '复制' },
      { role: 'paste', label: '粘贴' },
      { role: 'selectAll', label: '全选' },
    ],
  };

  const viewMenu: MenuItemConstructorOptions = {
    label: '视图',
    submenu: [
      { role: 'reload', label: '重新加载' },
      { role: 'forceReload', label: '强制重新加载' },
      { role: 'toggleDevTools', label: '开发者工具' },
      { type: 'separator' },
      { role: 'resetZoom', label: '实际大小' },
      { role: 'zoomIn', label: '放大' },
      { role: 'zoomOut', label: '缩小' },
      { type: 'separator' },
      { role: 'togglefullscreen', label: '全屏' },
    ],
  };

  const windowMenu: MenuItemConstructorOptions = {
    label: '窗口',
    submenu: isMac
      ? [
          { role: 'minimize', label: '最小化' },
          { role: 'zoom', label: '缩放' },
          { type: 'separator' },
          { role: 'front', label: '前置全部窗口' },
        ]
      : [
          { role: 'minimize', label: '最小化' },
          { role: 'close', label: '关闭' },
        ],
  };

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([...(isMac ? [appMenu] : []), editMenu, viewMenu, windowMenu]),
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
let serverProcess: ChildProcess | null = null;

/**
 * 「正在切换使用形态」标记（见 `wb:config:save`）。
 *
 * 换形态时有一段无窗口的中间态：旧窗口已经关掉、新窗口还在等内置服务起来。
 * 这段间隙里 `window-all-closed` 会触发，但该事件的含义是「用户关掉了应用」——
 * 若照常 quit，`will-quit` 会顺手 kill 掉刚 fork 的内置服务，服务以 SIGTERM
 * 优雅退出（退出码 0），`startLocalServer` 的等待随即被 reject，用户看到的是
 * 「内置服务意外退出（代码 0）」——一件本不该发生的弹窗。
 */
let isSwitchingMode = false;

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
 * 内置服务脚本（esbuild 打好的单文件）。
 *
 * 打包后必须指向 resources 下的**真实文件**：它以普通 Node 进程运行
 * （`child_process.fork`），asar 内的路径对它不是可执行文件。
 * 对应 electron-builder.yml 中 `extraResources` 的 `dist/server.cjs → server.cjs`。
 *
 * @returns server.cjs 的绝对路径
 */
function serverScriptPath(): string {
  if (app.isPackaged) return join(process.resourcesPath, 'server.cjs');
  return join(__dirname, 'server.cjs');
}

/** 内置服务日志文件路径（放在用户数据目录，文件管理器里能直接找到） */
function serverLogFile(): string {
  return join(app.getPath('userData'), 'logs', 'server.log');
}

/**
 * 日志超过 5MB 时清空重来。
 *
 * 这是诊断日志而不是审计日志：保留历史的价值抵不过「无限膨胀」的代价，
 * 每次启动内置服务前判断一次就够了。
 */
function rotateServerLog(): void {
  try {
    if (statSync(serverLogFile()).size > 5 * 1024 * 1024) {
      rmSync(serverLogFile(), { force: true });
    }
  } catch {
    // 文件还不存在属于首次运行，不是错误
  }
}

/**
 * 把内置服务的输出写入日志文件，并尽力带到开发期控制台。
 *
 * Windows 打包版是 GUI 子系统、没有 stdout —— 文件是**唯一**可靠的出口；
 * 不落盘的话，「内置服务为什么起不来」在用户的机器上就成了无头案。
 *
 * @param chunk 服务进程输出的一段字节（stdout 与 stderr 共用此入口）
 */
function captureServerOutput(chunk: Buffer): void {
  const text = chunk.toString();
  try {
    mkdirSync(dirname(serverLogFile()), { recursive: true });
    appendFileSync(serverLogFile(), text);
  } catch {
    // 日志写失败（磁盘满、权限）不影响主流程：它只是诊断手段
  }
  try {
    process.stdout?.write(text);
  } catch {
    // 打包版没有控制台，写入失败直接忽略
  }
}

/**
 * 往内置服务日志里追加一行主进程侧的事件。
 *
 * 与服务的输出写进同一个文件，排查时能直接对照时间线
 * （例如「探活失败」紧跟在「Server listening」后面说明服务起来了但连不上）。
 *
 * @param message 事件描述（自动补 `[workbench]` 前缀与换行）
 */
function logMain(message: string): void {
  captureServerOutput(Buffer.from(`[workbench] ${message}\n`));
}

/**
 * 单次 TCP 连通性探测（**纯 Node**，不经 Chromium 网络栈）。
 *
 * 为什么不用 fetch 探活：Electron 主进程的 `fetch` 走 Chromium 网络栈，
 * 会继承系统代理设置 —— 用户机器上开着代理（尤其 Proxifier 这类强制代理
 * 软件）时，连 `127.0.0.1` 也会被塞给代理，探活必然失败，而服务其实好端端
 * 地听着。`node:net` 不经代理，能反映「服务到底可不可达」这个事实。
 *
 * 超时用自己兜的定时器而不是 `socket.setTimeout`：后者管的是**连接建立之后**
 * 的空闲，SYN 石沉大海时它不会触发（会一直等到系统 TCP 超时，约 21 秒）。
 *
 * @param host 目标地址（`127.0.0.1` 或 `::1`）
 * @param port 目标端口
 * @returns `ok` 表示连接建立；否则返回错误码（如 `ECONNREFUSED`、`ETIMEDOUT`）
 */
function probeTcp(host: string, port: number): Promise<string> {
  return new Promise((resolve) => {
    const socket = netConnect({ host, port });
    let settled = false;
    let hardTimer: NodeJS.Timeout | null = null;

    const finish = (result: string): void => {
      if (settled) return;
      settled = true;
      if (hardTimer) clearTimeout(hardTimer);
      socket.destroy();
      resolve(result);
    };

    hardTimer = setTimeout(() => finish('ETIMEDOUT'), 1200);
    socket.once('connect', () => finish('ok'));
    socket.once('error', (error: Error) =>
      finish((error as NodeJS.ErrnoException).code ?? '未知错误'),
    );
  });
}

/**
 * 单次 HTTP 健康检查（**纯 Node**，不经 Chromium 网络栈）。
 *
 * @param origin 内置服务地址
 * @returns `HTTP 200` 表示就绪；否则返回状态码或错误码
 */
function probeHttp(origin: string): Promise<string> {
  return new Promise((resolve) => {
    const request = httpGet(`${origin}/api/v1/system/health`, { timeout: 1500 }, (response) => {
      response.resume();
      resolve(`HTTP ${response.statusCode ?? '未知'}`);
    });
    request.once('timeout', () => {
      request.destroy();
      resolve('HTTP 超时');
    });
    request.once('error', (error: Error) =>
      resolve(`HTTP ${(error as NodeJS.ErrnoException).code ?? error.message}`),
    );
  });
}

/**
 * 本机回环自检：主进程自己监听一个临时端口，再自己连上去。
 *
 * 用来把「连不上」分成两类 —— 这是排查时最容易走弯路的地方：
 * - 自检**也**超时：这台机器的回环通信本身有问题（安全软件的网络过滤驱动、
 *   回环接口异常），与内置服务、与进程模型都无关；
 * - 自检正常：回环是通的，问题出在「服务进程的监听对外不可达」。
 *
 * @returns `ok` 表示自检通过；否则是失败原因
 */
function probeLoopbackSelf(): Promise<string> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', (error: Error) =>
      resolve(`无法监听（${(error as NodeJS.ErrnoException).code ?? error.message}）`),
    );
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      void probeTcp('127.0.0.1', port).then((result) => {
        server.close();
        resolve(result);
      });
    });
  });
}

/**
 * 等待内置服务真正可访问（TCP 连通 + HTTP 健康检查都通过）。
 *
 * 失败时的错误信息**必须带上 TCP 与 HTTP 两次探测的结果**：
 * 「端口回传了但连不上」有几种截然不同的原因 —— 服务自身没起来（TCP 被拒）、
 * 监听对外不可达（TCP 超时）、或服务正常但应用层异常（TCP 通、HTTP 非 200）。
 * 不区分的话，用户只能反复试，而我们在远端永远看不出是哪一种。
 *
 * @param origin 内置服务地址（如 `http://127.0.0.1:51234`）
 * @param timeoutMs 等待上限（首次绑定给足时间，回退尝试可以短一些）
 * @returns 就绪时 resolve
 * @throws Error 超时仍不可访问（错误信息带探测结果与日志路径）
 */
async function waitForServerReady(origin: string, timeoutMs: number): Promise<void> {
  const url = new URL(origin);
  // URL 里 IPv6 主机带方括号（http://[::1]:8080），连它时要摘掉
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const port = Number(url.port);
  const deadline = Date.now() + timeoutMs;
  let tcpResult = '未探测';
  let httpResult = '未探测';

  while (Date.now() < deadline) {
    tcpResult = await probeTcp(host, port);
    if (tcpResult === 'ok') {
      httpResult = await probeHttp(origin);
      if (httpResult === 'HTTP 200') {
        logMain(`内置服务探活通过（${origin}）`);
        return;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  logMain(`内置服务探活失败：origin=${origin} TCP=${tcpResult} HTTP=${httpResult}`);
  throw new Error(`端口已回传（${origin}）但连不上：TCP=${tcpResult}，HTTP=${httpResult}`);
}

/** 停掉当前登记的内置服务进程（主动停止，不触发「意外退出」告警） */
function stopServerProcess(): void {
  const child = serverProcess;
  // 先解除登记再 kill：exit 事件是异步的，靠「是否仍是当前进程」来区分
  // 主动停止与意外崩溃（见 launchServerOnce 里的 exit 监听）
  serverProcess = null;
  child?.kill();
}

/**
 * 内置服务的候选绑定方式（按优先级）。
 *
 * 正常情况第一条就够（只监听回环，局域网里的其他设备碰不到）。
 * 后面两条是**兜底自愈**：Windows 上出现过「服务 bind 成功、迁移跑完、
 * 日志一切正常，但从外面连它一律超时」的情况（某些安全软件的网络过滤驱动
 * 只拦其中一条绑定路径），换一条路径往往就通了 —— 与其让用户对着
 * 「起不来」束手无策，不如自己把几条路都试完再报错。
 */
const LOOPBACK_BINDINGS: ReadonlyArray<{
  /** 注入服务的 `HOST` */
  host: string;
  /** 主进程与页面访问用的 origin（绑定地址与访问地址不必相同） */
  origin: (port: number) => string;
}> = [
  { host: '127.0.0.1', origin: (port) => `http://127.0.0.1:${port}` },
  // IPv6 回环：IPv4 回环被拦而 IPv6 通的情况真实存在
  { host: '::1', origin: (port) => `http://[::1]:${port}` },
  // 全部接口：前两种都不通时的最后一搏（服务仍有鉴权，且仅本机形态启用）
  { host: '0.0.0.0', origin: (port) => `http://127.0.0.1:${port}` },
];

/**
 * 以内置服务方式启动一次，等它报出端口并探活通过。
 *
 * 服务跑在**独立进程**里而不是主进程内：`node:sqlite` 是同步 API，
 * 一次大查询就会卡住窗口（见工程规范 §6.2）。端口用 `0` 由系统分配，
 * 避免与用户机器上的其他进程冲突；真实端口靠服务回传，而不是解析日志文本。
 *
 * @param dataDir 数据目录（注入 `DATA_DIR`）
 * @param binding 本次使用的绑定方式
 * @param probeMs 探活等待上限（毫秒）
 * @returns 可访问的 origin，如 `http://127.0.0.1:51234`
 * @throws Error 启动失败、超时或探活未通过（错误信息带原因，不含日志路径）
 */
async function launchServerOnce(
  dataDir: string,
  binding: (typeof LOOPBACK_BINDINGS)[number],
  probeMs: number,
): Promise<string> {
  /*
   * 用 `child_process.fork` 起一个**普通 Node 进程**，而不是 Electron 的
   * `utilityProcess`：后者在 Windows 上运行于受限的应用容器中，它监听的回环
   * 端口会被系统网络隔离静默丢弃（服务日志一切正常却谁都连不上）。
   * `ELECTRON_RUN_AS_NODE` 让 Electron 二进制以纯 Node 模式运行；
   * `execArgv: []` 是必要的，否则 Electron 自己的启动参数会漏给子进程。
   */
  const child = fork(serverScriptPath(), [], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      HOST: binding.host,
      PORT: '0',
      DATA_DIR: dataDir,
      MIGRATIONS_DIR: migrationsDir(),
      // 页面来自 app://workbench（自定义协议），对内置服务而言是跨源
      CORS_ORIGINS: APP_ORIGIN,
    },
    execArgv: [],
    // 第 4 条 'ipc' 是 fork 的默认值，显式写出来是为了标明端口回传走这条通道
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });

  serverProcess = child;
  // 把内置服务的日志带出来：出问题时用户和我们都需要看到它
  child.stdout?.on('data', (chunk: Buffer) => captureServerOutput(chunk));
  child.stderr?.on('data', (chunk: Buffer) => captureServerOutput(chunk));

  const origin = await new Promise<string>((resolve, reject) => {
    // Windows 上首次启动要过杀毒软件的实时扫描，冷启动明显慢于 macOS，
    // 20 秒在低端机上贴着失败线，放宽到 30 秒
    const timer = setTimeout(() => reject(new Error(`服务启动超时（30 秒）`)), 30_000);

    let settled = false;
    child.on('message', (raw) => {
      const message = raw as { type?: string; port?: number };
      if (message.type !== 'listening' || typeof message.port !== 'number') return;
      settled = true;
      clearTimeout(timer);
      resolve(binding.origin(message.port));
    });

    child.on('exit', (code) => {
      clearTimeout(timer);
      // 已 resolve 过的 promise 会忽略这次 reject；进程登记与告警统一交给下面的监听器
      if (!settled) {
        reject(new Error(`服务意外退出（代码 ${code ?? '未知'}）`));
      }
    });
  });

  await waitForServerReady(origin, probeMs);

  /*
   * 就绪后继续盯着进程：内置服务若在运行中崩溃，页面只会笼统地报
   * 「无法连接后端」，主进程是唯一知道真相的一方 —— 明确告知并给出
   * 日志位置，而不是让用户对着一句网络错误猜。
   */
  child.on('exit', (code) => {
    // 主动停止（切换形态 / 退出应用 / 换绑定方式重试）会先把 serverProcess 置空 ——
    // 那种退出不是故障。判据用「是否仍是当前登记的服务进程」，而不是
    // isSwitchingMode 这类瞬时标志：被 kill 的进程，exit 事件完全可能晚于
    // 标志复位（macOS 上「切到远程服务器」后弹出的误报就是这么来的）。
    if (serverProcess !== child) return;
    serverProcess = null;
    if (isQuitting) return;
    dialog.showErrorBox(
      '内置服务已停止',
      `后台服务意外退出（代码 ${code ?? '未知'}），页面将暂时无法读写数据。\n` +
        `请重启应用；反复出现请把日志发给维护者：\n${serverLogFile()}`,
    );
  });

  return origin;
}

/**
 * 启动内置服务（本机形态），返回它的地址。
 *
 * 依次尝试 `LOOPBACK_BINDINGS` 里的绑定方式，第一个能访问的胜出 ——
 * 这样「只有某一条回环路径被系统或安全软件拦住」的机器能自己恢复，
 * 不需要用户先理解发生了什么。
 *
 * 全部失败时再做一次**主进程回环自检**，把结论写进错误信息：
 * 自检不通说明是这台机器的系统级问题（别再去折腾应用），
 * 自检通过则说明是服务进程的监听被拦。少了这一步，
 * 「连不上」永远只能靠猜。
 *
 * @returns 内置服务的 origin，如 `http://127.0.0.1:51234`
 * @throws Error 所有绑定方式都不可访问（错误信息带每种方式的结果与自检结论）
 */
async function startLocalServer(): Promise<string> {
  const dataDir = join(app.getPath('userData'), 'workbench');
  mkdirSync(dataDir, { recursive: true });
  rotateServerLog();

  const failures: string[] = [];

  for (const binding of LOOPBACK_BINDINGS) {
    // 停掉上一次尝试留下的进程。清理放在**循环开头**而不是失败分支里：
    // 全部失败时要留住最后一个进程，好让用户能在错误框还开着时用浏览器验证它
    stopServerProcess();
    try {
      // 首次绑定给足时间（杀毒软件冷扫描），回退尝试可以短一些
      const origin = await launchServerOnce(
        dataDir,
        binding,
        failures.length === 0 ? 15_000 : 8_000,
      );
      if (failures.length > 0) {
        logMain(`内置服务已改用 ${binding.host} 绑定（前 ${failures.length} 种方式不可达）`);
      }
      return origin;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      failures.push(`${binding.host}：${detail}`);
      logMain(`内置服务以 ${binding.host} 绑定失败：${detail}`);
    }
  }

  const selfCheck = await probeLoopbackSelf();
  logMain(`内置服务全部绑定方式均不可达；主进程回环自检：${selfCheck}`);

  throw new Error(
    `内置服务无法访问（已尝试 ${LOOPBACK_BINDINGS.length} 种绑定方式）：\n` +
      failures.map((item) => `· ${item}`).join('\n') +
      `\n主进程回环自检：${selfCheck}\n` +
      (selfCheck === 'ok'
        ? '（回环正常，说明是服务进程的监听被拦 —— 请检查安全软件的网络防护）\n'
        : '（回环本身不通，属于这台机器的系统级问题 —— 请检查安全软件 / 网络驱动）\n') +
      '诊断用：最后一个服务进程仍保持运行。可在浏览器打开上面出现过的\n' +
      '127.0.0.1 地址（路径加 /api/v1/system/health）—— 能打开说明服务可达、\n' +
      '问题在应用侧；打不开说明这台机器的回环连接被阻断。\n' +
      `日志：${serverLogFile()}`,
  );
}

/**
 * 以救援模式跑一次内置服务（备份 + 清空数据库），等它退出。
 *
 * 复用同一个 `server.cjs` 而不是在主进程里直接删库：数据目录的布局、
 * WAL 的三个文件、迁移链都归服务侧管，主进程多知道一份就等于多一份会过期的知识。
 *
 * @returns 救援进程正常结束时 resolve；非 0 退出时 reject
 */
function runRescueProcess(): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = fork(serverScriptPath(), [], {
      env: {
        ...process.env,
        // 与内置服务同样的启动方式（普通 Node 进程），见 startLocalServer 的说明
        ELECTRON_RUN_AS_NODE: '1',
        NODE_ENV: 'production',
        DATA_DIR: join(app.getPath('userData'), 'workbench'),
        MIGRATIONS_DIR: migrationsDir(),
        RESCUE_RESET: 'true',
      },
      execArgv: [],
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });

    child.stdout?.on('data', (chunk: Buffer) => captureServerOutput(chunk));
    child.stderr?.on('data', (chunk: Buffer) => captureServerOutput(chunk));

    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`救援进程异常退出（代码 ${code ?? '未知'}）`));
    });
  });
}

/**
 * 本机重置账户（桌面端兜底救援，登录页入口）。
 *
 * 二次确认走**系统对话框**：它不依赖页面状态，也无法被页面脚本绕过 ——
 * 这是把破坏性操作的确认权收敛在主进程的原因。
 *
 * 流程：确认 → 停服务 → 救援进程（备份 + 清库）→ 重启服务 → 重载窗口
 * （前端重新探测到「未初始化」，自动进入创建账户流程）。
 *
 * @returns 是否执行了重置；用户取消或非本机形态时返回 false
 */
async function resetLocalAccount(): Promise<boolean> {
  const config = loadConfig(configFile());
  // 远程形态的数据在服务器上，本机没有可重置的账户
  if (config?.mode !== 'local') {
    dialog.showErrorBox('无法重置', '当前使用的是远程服务，本机没有可重置的账户。');
    return false;
  }

  const { response } = await dialog.showMessageBox({
    type: 'warning',
    buttons: ['取消', '重置账户'],
    defaultId: 0,
    cancelId: 0,
    title: '本机重置账户',
    message: '将清空本地账户与全部数据',
    detail:
      '重置后会回到初始化向导，需要重新创建账户。\n' +
      '执行前会自动备份一次，备份保留在数据目录的 backups/ 里。\n\n' +
      '如果还留有用设置页生成的恢复码，请改用「忘记密码」——那条路不会丢数据。',
  });
  if (response !== 1) return false;

  // 救援进程要独占数据目录，先停掉正在跑的内置服务
  stopServerProcess();

  await runRescueProcess();

  // 库已清空：连同主进程里保存的旧 token 一起清掉（它指向的会话已不存在）
  clearTokenFile();

  activeApiOrigin = await startLocalServer();
  mainWindow?.webContents.reload();
  return true;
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
    /*
     * 应用正在退出时（用户关窗、换形态重启），服务被 will-quit 里的 kill
     * 带走属于正常路径 —— 此时弹「意外退出」只会让人以为出了故障。
     */
    if (isQuitting) {
      console.log('[workbench] 退出流程中，忽略服务启动中断');
      return;
    }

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

  /**
   * 本机重置账户（登录页的兜底入口）。
   *
   * 实际动作全部在主进程完成 —— 渲染进程只拿到「成功 / 取消」，
   * 因此页面被注入脚本也伪造不出一次重置。
   */
  ipcMain.handle('wb:account:reset-local', async (): Promise<boolean> => {
    try {
      return await resetLocalAccount();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[workbench] 本机重置失败：', message);
      dialog.showErrorBox('重置失败', message);
      return false;
    }
  });

  // ---- 窗口与托盘 ----
  ipcMain.handle('wb:window:set-always-on-top', (_event, on: unknown) => {
    applyAlwaysOnTop(on === true);
  });

  ipcMain.handle('wb:window:minimize-to-tray', () => {
    hideToTray();
  });

  // 自绘标题栏的三个标准窗口按钮。
  // 按事件来源窗口操作：主窗口与首启配置窗口会共用这套 IPC，不能写死主窗口。
  ipcMain.handle('wb:window:minimize', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize();
  });

  ipcMain.handle('wb:window:toggle-maximize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return false;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });

  ipcMain.handle(
    'wb:window:is-maximized',
    (event) => BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false,
  );

  ipcMain.handle('wb:window:close', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close();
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
    stopServerProcess();

    /*
     * 先置位再关窗：关掉旧窗口到新窗口挂上之间是无窗口状态，
     * window-all-closed 会在那里触发 —— 没有这个标记，app 会当场退出，
     * 连带 kill 掉正在启动的内置服务（见标志声明的注释）。
     */
    isSwitchingMode = true;

    // 用 forceClose 而不是 close：计时中普通关闭会走「收进托盘」分支，
    // 窗口留下来、引用却被清空，之后又会新建一个 —— 变成看不见的重复窗口
    forceClose(setupWindow);
    setupWindow = null;
    forceClose(mainWindow);
    mainWindow = null;

    try {
      await openInitialWindow();
    } finally {
      // 无论成功还是走了错误弹窗，都要复位：留着会让之后「关窗即退出」失效
      isSwitchingMode = false;
    }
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
    // 回环直连必须早于任何页面加载：它改的是默认会话的代理行为
    configureLoopbackBypass();
    // 菜单在窗口之前装好：Windows 上菜单栏是窗口的一部分，后设会闪一下
    installAppMenu();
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
  stopServerProcess();
});

/**
 * 关掉窗口即结束使用（macOS 同样退出）。
 *
 * 刻意不跟随 macOS 的「关窗口但留在 dock」惯例：这是单窗口个人应用，
 * 留着一个什么也不做的进程，只会让人怀疑「是不是还在后台跑」。
 */
app.on('window-all-closed', () => {
  // 换形态的空档（旧窗已关、新窗未起）不是「用户关闭了应用」，放行
  if (isSwitchingMode) return;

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
