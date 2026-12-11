import type * as Tyme4Ts from 'tyme4ts';

/**
 * 万年历数据层。
 *
 * tyme4ts 的体积不小，而且只有进入本模块才会用到，所以这里只做**动态加载**；
 * 上方是纯类型导入，构建后不会把整个历法库塞进首屏入口。
 */
type TymeModule = typeof Tyme4Ts;

let tymeModuleLoad: Promise<TymeModule> | null = null;

export function loadTyme(): Promise<TymeModule> {
  tymeModuleLoad ??= import('tyme4ts');
  return tymeModuleLoad;
}

/** 本地日期键 `YYYY-MM-DD`，与 WbCalendar 的口径一致 */
export interface DateParts {
  year: number;
  month: number;
  day: number;
}

/** 十二时辰的固定时间范围；tyme4ts 的 getHours() 从子时（23:00）开始 */
const HOUR_RANGES = [
  '23:00–01:00',
  '01:00–03:00',
  '03:00–05:00',
  '05:00–07:00',
  '07:00–09:00',
  '09:00–11:00',
  '11:00–13:00',
  '13:00–15:00',
  '15:00–17:00',
  '17:00–19:00',
  '19:00–21:00',
  '21:00–23:00',
] as const;

const WEEK_LABELS = ['日', '一', '二', '三', '四', '五', '六'] as const;

export interface AlmanacHour {
  /** 干支时辰，如「戊午时」 */
  name: string;
  /** 地支，如「午」 */
  branch: string;
  timeRange: string;
  recommends: string[];
  avoids: string[];
  twelveStar: string;
  ecliptic: string;
  luck: '吉' | '凶';
  nineStar: string;
  isAuspicious: boolean;
}

export interface AlmanacDay {
  dateKey: string;
  solarLabel: string;
  lunarLabel: string;
  lunar: {
    year: string;
    month: string;
    day: string;
    isLeap: boolean;
    zodiac: string;
    festival: string | null;
  };
  ganzhi: {
    year: string;
    month: string;
    day: string;
    pillars: string;
    naYin: string;
    pengZu: string;
  };
  term: {
    name: string;
    isTermDay: boolean;
    dayLabel: string;
  };
  recommends: string[];
  avoids: string[];
  chongSha: string;
  duty: string;
  twelveStar: {
    name: string;
    ecliptic: string;
    luck: string;
  };
  twentyEightStar: {
    name: string;
    animal: string;
    sevenStar: string;
    zone: string;
    luck: string;
  };
  gods: {
    auspicious: string[];
    inauspicious: string[];
  };
  directions: {
    joy: string;
    wealth: string;
    mascot: string;
    yang: string;
    yin: string;
  };
  extras: {
    sixStar: string;
    phase: string;
    fetus: string;
    nineStar: string;
    jupiter: string;
  };
  hours: AlmanacHour[];
  /** 黄道时辰数，用作页面的概览数字 */
  goodHourCount: number;
}

export interface AlmanacMark {
  date: string;
  /** 日历格上优先展示节气，其次展示农历日 */
  label: string;
  lunar: string;
  isTermDay: boolean;
  color: string;
}

/** 生成本地日期键；刻意不用 toISOString（UTC 会让东八区凌晨差一天） */
export function toDateKey(date: Date): string {
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** 解析本地日期键；非法值返回 null，避免 new Date('YYYY-MM-DD') 的 UTC 解析坑 */
export function parseDateKey(value: string): DateParts | null {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!matched) return null;

  const year = Number(matched[1]);
  const month = Number(matched[2]);
  const day = Number(matched[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  return { year, month, day };
}

function names<T extends { getName(): string }>(items: T[]): string[] {
  return items.map((item) => item.getName());
}

/**
 * 计算某一天的黄历详情。
 *
 * 调用方需先 `await loadTyme()`；这样 tyme4ts 只在万年历页面被打开时才下载。
 */
export function getAlmanacDay(tyme: TymeModule, date: Date): AlmanacDay {
  const solar = tyme.SolarDay.fromYmd(date.getFullYear(), date.getMonth() + 1, date.getDate());
  const lunar = solar.getLunarDay();
  const day = solar.getSixtyCycleDay();

  const lunarMonth = lunar.getLunarMonth();
  const dayGanzhi = day.getSixtyCycle();
  const dayStem = dayGanzhi.getHeavenStem();
  const dayBranch = dayGanzhi.getEarthBranch();

  const term = solar.getTerm();
  const termStart = term.getSolarDay();
  const isTermDay =
    termStart.getYear() === solar.getYear() &&
    termStart.getMonth() === solar.getMonth() &&
    termStart.getDay() === solar.getDay();

  const twelveStar = lunar.getTwelveStar();
  const ecliptic = twelveStar.getEcliptic();
  const twentyEightStar = lunar.getTwentyEightStar();
  const gods = lunar.getGods();

  const hours: AlmanacHour[] = day.getHours().map((hour, index) => {
    const hourStar = hour.getTwelveStar();
    const hourEcliptic = hourStar.getEcliptic();
    const luck = hourEcliptic.getLuck().getName() === '吉' ? '吉' : '凶';
    return {
      name: hour.getName(),
      branch: hour.getSixtyCycle().getEarthBranch().getName(),
      timeRange: HOUR_RANGES[index] ?? '',
      recommends: names(hour.getRecommends()),
      avoids: names(hour.getAvoids()),
      twelveStar: hourStar.getName(),
      ecliptic: hourEcliptic.getName(),
      luck,
      nineStar: hour.getNineStar().getName(),
      isAuspicious: luck === '吉',
    };
  });

  return {
    dateKey: toDateKey(date),
    solarLabel: `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 星期${
      WEEK_LABELS[date.getDay()]
    }`,
    lunarLabel: `${lunarMonth.getLunarYear().getName()}${lunarMonth.getName()}${lunar.getName()}`,
    lunar: {
      year: lunarMonth.getLunarYear().getName(),
      month: lunarMonth.getName(),
      day: lunar.getName(),
      isLeap: lunarMonth.isLeap(),
      zodiac: lunar.getYearSixtyCycle().getEarthBranch().getZodiac().getName(),
      festival: lunar.getFestival()?.getName() ?? solar.getFestival()?.getName() ?? null,
    },
    ganzhi: {
      year: lunar.getYearSixtyCycle().getName(),
      month: lunar.getMonthSixtyCycle().getName(),
      day: dayGanzhi.getName(),
      pillars: day.getThreePillars().getName(),
      naYin: dayGanzhi.getSound().getName(),
      pengZu: dayGanzhi.getPengZu().getName(),
    },
    term: {
      name: term.getName(),
      isTermDay,
      dayLabel: solar.getTermDay().toString(),
    },
    recommends: names(lunar.getRecommends()),
    avoids: names(lunar.getAvoids()),
    // tyme4ts 没有冲煞专用 API：冲支/生肖与煞方分别取自日支的相反支与方位
    chongSha: `冲${dayBranch.getOpposite().getZodiac().getName()}煞${dayBranch
      .getOminous()
      .getName()}`,
    duty: lunar.getDuty().getName(),
    twelveStar: {
      name: twelveStar.getName(),
      ecliptic: ecliptic.getName(),
      luck: ecliptic.getLuck().getName(),
    },
    twentyEightStar: {
      name: twentyEightStar.getName(),
      animal: twentyEightStar.getAnimal().getName(),
      sevenStar: twentyEightStar.getSevenStar().getName(),
      zone: twentyEightStar.getZone().getName(),
      luck: twentyEightStar.getLuck().getName(),
    },
    gods: {
      auspicious: gods
        .filter((god) => god.getLuck().getName() === '吉')
        .map((god) => god.getName()),
      inauspicious: gods
        .filter((god) => god.getLuck().getName() === '凶')
        .map((god) => god.getName()),
    },
    directions: {
      joy: dayStem.getJoyDirection().getName(),
      wealth: dayStem.getWealthDirection().getName(),
      mascot: dayStem.getMascotDirection().getName(),
      yang: dayStem.getYangDirection().getName(),
      yin: dayStem.getYinDirection().getName(),
    },
    extras: {
      sixStar: lunar.getSixStar().getName(),
      phase: lunar.getPhase().getName(),
      fetus: lunar.getFetusDay().getName(),
      nineStar: lunar.getNineStar().getName(),
      jupiter: lunar.getJupiterDirection().getName(),
    },
    hours,
    goodHourCount: hours.filter((hour) => hour.isAuspicious).length,
  };
}

/**
 * 生成 WbCalendar 所需的 6×7 月标记。
 *
 * 只取农历日、节气和宜忌数量，避免为了画日历格计算整份黄历详情。
 */
export function getMonthMarks(tyme: TymeModule, viewDate: Date): AlmanacMark[] {
  const first = new Date(viewDate.getFullYear(), viewDate.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset);

  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);

    const solar = tyme.SolarDay.fromYmd(date.getFullYear(), date.getMonth() + 1, date.getDate());
    const lunar = solar.getLunarDay();
    const term = solar.getTerm();
    const termStart = term.getSolarDay();
    const isTermDay =
      termStart.getYear() === solar.getYear() &&
      termStart.getMonth() === solar.getMonth() &&
      termStart.getDay() === solar.getDay();
    const recommends = lunar.getRecommends().length;
    const avoids = lunar.getAvoids().length;

    return {
      date: toDateKey(date),
      label: isTermDay ? term.getName() : lunar.getName(),
      lunar: `${lunar.getLunarMonth().getName()}${lunar.getName()}`,
      isTermDay,
      color: isTermDay
        ? 'var(--wb-tone-purple)'
        : recommends > avoids
          ? 'var(--wb-tone-green)'
          : 'var(--wb-tone-orange)',
    };
  });
}
