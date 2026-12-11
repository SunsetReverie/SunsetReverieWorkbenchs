/**
 * 平台能力抽象层。
 *
 * Web 与桌面端的差异**不在数据层，而在系统能力**（通知、文件对话框、剪贴板、窗口/托盘）。
 * 数据始终走 HTTP → 后端 `/api/v1`，保持单一数据源；这里只收敛系统能力。
 *
 * 为什么要在 Phase 0 就定义好：设计稿里已经出现依赖平台能力的场景
 * （番茄钟结束提醒、待办到期通知、文件上传、导出笔记、设置页的通知开关），
 * 等到开发那些模块时再抽接口，调用点会散落到各处、难以回收。
 */

/** 用户通过文件选择器选中的文件 */
export interface PickedFile {
  /** 文件名（含扩展名） */
  name: string;
  /** 文件内容 */
  file: File;
  /**
   * 真实磁盘路径。
   * 仅桌面端能拿到；Web 端受浏览器沙箱限制，恒为 undefined。
   */
  path?: string;
}

/** 平台能力适配器：Web 端走浏览器 API，桌面端走 Electron IPC */
export interface PlatformAdapter {
  /** 运行环境标识 */
  readonly kind: 'web' | 'desktop';

  /**
   * 发送系统通知（番茄钟结束、待办到期）。
   * @param payload 通知标题与正文
   */
  notify(payload: { title: string; body: string; silent?: boolean }): Promise<void>;

  /**
   * 申请/查询通知权限；桌面端恒为 granted。
   * @returns 当前权限状态
   */
  requestNotifyPermission(): Promise<'granted' | 'denied' | 'default'>;

  /**
   * 选择文件。
   * @param options 多选与扩展名过滤
   * @returns 选中的文件列表（用户取消时为空数组）
   */
  pickFile(options?: { multiple?: boolean; accept?: string }): Promise<PickedFile[]>;

  /**
   * 保存文件到本地（导出笔记、下载备份包）。
   * @param options 文件名与内容
   * @returns 是否被取消，以及桌面端可拿到真实路径
   */
  saveFile(options: {
    name: string;
    data: Blob | string;
  }): Promise<{ canceled: boolean; path?: string }>;

  /** 剪贴板读写 */
  clipboard: {
    /** 读取剪贴板文本 */
    read(): Promise<string>;
    /** 写入剪贴板文本 */
    write(text: string): Promise<void>;
  };

  /** 窗口控制：桌面端生效，Web 端为 no-op */
  window: {
    /** 当前环境是否支持窗口控制 */
    available: boolean;
    /**
     * 设置窗口置顶（专注模式）。
     * @param on 是否置顶
     */
    setAlwaysOnTop(on: boolean): Promise<void>;
    /** 最小化到托盘（番茄钟需要后台继续运行） */
    minimizeToTray(): Promise<void>;
    /** 最小化到任务栏（标准窗口按钮，不收进托盘） */
    minimize(): Promise<void>;
    /** 最大化 / 还原，返回切换后是否处于最大化 */
    toggleMaximize(): Promise<boolean>;
    /** 查询当前是否最大化 */
    isMaximized(): Promise<boolean>;
    /** 订阅最大化状态变化，返回取消订阅函数 */
    onMaximizedChange(callback: (maximized: boolean) => void): () => void;
    /** 关闭窗口（仍走主进程的托盘保留规则） */
    close(): Promise<void>;
    /**
     * 设置托盘角标（待办未完成数 / 番茄钟剩余）。
     * @param count 角标数字，0 表示清除
     */
    setTrayBadge(count: number): Promise<void>;
    /**
     * 标记「有后台任务在跑」：此后关闭窗口改为收进托盘，而不是退出。
     *
     * 番茄钟计时期间**必须**置 true —— 否则用户顺手关窗口就把计时丢了。
     * Web 端没有这个概念（关标签页即中止，浏览器限制），故为可选。
     *
     * @param on 是否有需要后台继续的任务
     */
    setKeepAlive?(on: boolean): Promise<void>;
  };

  /**
   * 开机自启（仅桌面端）。
   * @param enabled 是否开启
   */
  setAutoLaunch?(enabled: boolean): Promise<void>;

  /**
   * 本地日志落盘（桌面端写到 userData/logs，便于打包后排查）。
   * @param entry 日志条目
   */
  writeLog?(entry: { level: string; message: string; meta?: unknown }): Promise<void>;
}
