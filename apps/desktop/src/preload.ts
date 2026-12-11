import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

/**
 * 渲染进程与主进程的桥接。
 *
 * 只暴露**必需的几件事**（最小暴露面）：API 基址、token 读写、窗口控制与连接配置。
 * 渲染进程拿不到任何 Node 能力 —— `contextIsolation: true` + `sandbox: true`
 * 下这里能做的仅限于此，这正是不把整个 `ipcRenderer` 丢出去的原因。
 */

/** 主进程通过 `additionalArguments` 传入基址时使用的参数名 */
const ORIGIN_FLAG = '--wb-api-origin=';

/**
 * 从启动参数里取 API 基址。
 *
 * 用启动参数而不是 IPC：基址必须在**页面脚本执行之前**就绪
 * （前端首个请求就要带上它），而 IPC 是异步的，赶不上那个时机 ——
 * 结果会是「打开应用先闪一下登录页，然后才正常」。
 */
const apiOrigin =
  process.argv.find((arg) => arg.startsWith(ORIGIN_FLAG))?.slice(ORIGIN_FLAG.length) ?? '';

/**
 * 运行平台标识（`darwin` / `win32` / `linux`）。
 *
 * 有两件事**只能由页面处理**，主进程做不了：
 * - 拖动窗口：主窗口无系统标题栏（macOS `hiddenInset` / Windows `hidden`），
 *   拖动要靠 CSS `-webkit-app-region: drag`；
 * - 避让窗口按钮：macOS 的红黄绿三个点浮在内容上，顶栏得给它留位置。
 *
 * 走桥接暴露而不是在这里直接写 DOM：preload 只做「传信息」，怎么用属于
 * 页面的事（而 desktop 的 tsconfig 也没有 DOM 类型 —— 主进程侧本就不该碰 DOM）。
 */
contextBridge.exposeInMainWorld('__WORKBENCH_PLATFORM__', process.platform);

contextBridge.exposeInMainWorld('__WORKBENCH_API_ORIGIN__', apiOrigin);

contextBridge.exposeInMainWorld('__WORKBENCH_DESKTOP__', {
  /**
   * 读取会话 token。
   * @returns token；未登录或首次运行时为 null
   */
  getToken: (): Promise<string | null> => ipcRenderer.invoke('wb:token:get'),

  /**
   * 保存会话 token（由主进程用 safeStorage 加密落盘）。
   * @param token 明文 token
   */
  setToken: (token: string): Promise<void> => ipcRenderer.invoke('wb:token:set', token),

  /** 清除会话 token（登出或凭据失效时） */
  clearToken: (): Promise<void> => ipcRenderer.invoke('wb:token:clear'),

  /** 窗口控制（托盘、置顶、角标） */
  window: {
    /**
     * 设置窗口置顶（专注模式）。
     * @param on 是否置顶
     */
    setAlwaysOnTop: (on: boolean): Promise<void> =>
      ipcRenderer.invoke('wb:window:set-always-on-top', on),

    /** 收进托盘：窗口隐藏，进程与后台任务继续 */
    minimizeToTray: (): Promise<void> => ipcRenderer.invoke('wb:window:minimize-to-tray'),

    /** 最小化到任务栏（标准窗口按钮，不收进托盘） */
    minimize: (): Promise<void> => ipcRenderer.invoke('wb:window:minimize'),

    /** 最大化 / 还原，返回切换后是否最大化 */
    toggleMaximize: (): Promise<boolean> => ipcRenderer.invoke('wb:window:toggle-maximize'),

    /** 查询当前是否最大化 */
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke('wb:window:is-maximized'),

    /**
     * 订阅最大化状态变化。
     * @returns 取消订阅函数
     */
    onMaximizedChange: (callback: (maximized: boolean) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, maximized: unknown): void =>
        callback(maximized === true);
      ipcRenderer.on('wb:window:maximized-change', listener);
      return () => ipcRenderer.removeListener('wb:window:maximized-change', listener);
    },

    /** 关闭窗口（仍由主进程决定是否收进托盘） */
    close: (): Promise<void> => ipcRenderer.invoke('wb:window:close'),

    /**
     * 设置托盘角标。
     * @param count 角标数字，0 表示清除
     */
    setTrayBadge: (count: number): Promise<void> =>
      ipcRenderer.invoke('wb:window:set-tray-badge', count),

    /**
     * 标记「有后台任务在跑」：关窗口改为收进托盘，而不是退出。
     * @param on 是否有需要后台继续的任务（番茄钟计时中）
     */
    setKeepAlive: (on: boolean): Promise<void> =>
      ipcRenderer.invoke('wb:window:set-keep-alive', on),
  },

  /**
   * 发送系统通知（由主进程发出，无需页面权限）。
   * @param payload 标题与正文
   */
  notify: (payload: { title: string; body: string; silent?: boolean }): Promise<void> =>
    ipcRenderer.invoke('wb:notify', payload),

  /** 账户救援（忘记密码且没有恢复码时的兜底） */
  account: {
    /**
     * 清空本地账户与数据，退回初始化向导。
     *
     * 二次确认由主进程弹**系统**对话框完成 —— 页面里的任何状态都绕不过它。
     * 重置前主进程会先自动备份一次，数据目录里的 backups/ 仍是可回退的。
     *
     * @returns 是否执行了重置（用户取消时为 false）
     */
    resetLocal: (): Promise<boolean> => ipcRenderer.invoke('wb:account:reset-local'),
  },
});

contextBridge.exposeInMainWorld('__WORKBENCH_SETUP__', {
  /**
   * 保存使用方式与地址（仅向导页使用）。
   *
   * @param input 形态；远程形态时带上地址
   * @returns 校验失败时返回错误文案；成功则主进程会切到主窗口，返回 null
   */
  save: (input: { mode: 'local' | 'remote'; apiOrigin?: string }): Promise<string | null> =>
    ipcRenderer.invoke('wb:config:save', input),
});
