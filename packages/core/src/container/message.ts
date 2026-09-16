/**
 * 「管理容器」（收藏分类 / 文件文件夹）的文案。
 *
 * ## 为什么值得单独一个函数
 *
 * 删除分类或文件夹时，里面的东西**不会被删掉** —— 外键是
 * `onDelete: 'set null'`，它们只是变成「未分类」或「未归档」。
 *
 * 这是一条**反直觉**的规则：多数人看到「删除文件夹」会以为里面的文件
 * 一起没了。因此确认文案必须把这件事说清楚，而含糊的文案有两种坏结果：
 *
 * - 说得像「连同内容一起删除」→ 用户不敢删，或者删完才发现东西还在，
 *   于是不再相信这个按钮
 * - 说得像「什么都不影响」→ 用户以为分类/归属会保留
 *
 * 而且**空容器不该显示警告**：里面什么都没有，还弹一句
 * 「其中的 0 个收藏将移入未分类」既啰嗦又像是模板漏填。
 */

/** 生成文案所需的上下文 */
export interface ContainerDeleteTextInput {
  /** 容器内的条目数 */
  count: number;
  /** 容器本身的名字（「分类」/「文件夹」） */
  container: string;
  /** 容器内条目的名字（「收藏」/「文件」） */
  noun: string;
  /** 删除后条目的去处（「未分类」/「未归档」） */
  orphanLabel: string;
}

/** 一条确认文案及其严重程度 */
export interface ContainerDeleteText {
  /** 展示给用户的说明文字 */
  message: string;
  /** 容器内是否有内容（调用方据此决定强调程度） */
  hasContent: boolean;
}

/**
 * 生成删除容器的确认文案。
 *
 * 刻意不接收容器**名**（那个由调用方放在标题里）：这里只负责
 * 「里面的东西会怎样」这一句，避免同一个名字在标题与正文里出现两次。
 *
 * @param input 文案上下文
 * @returns 文案与是否非空
 */
export function containerDeleteText(input: ContainerDeleteTextInput): ContainerDeleteText {
  const { container, noun, orphanLabel } = input;

  // 负数只可能来自调用方算错，按 0 处理 —— 不显示「-1 个收藏」
  const count = Math.max(0, Math.floor(input.count));

  if (count === 0) {
    return {
      message: `这个${container}是空的，删除后列表不会变化。`,
      hasContent: false,
    };
  }

  return {
    message: `其中的 ${count} 个${noun}将移入「${orphanLabel}」，${noun}本身不会被删除。`,
    hasContent: true,
  };
}
