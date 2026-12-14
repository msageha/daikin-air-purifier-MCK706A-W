import type { AirStatus } from "@/api/generated";

/** 本体が値を返さなかった項目の表示。 */
const MISSING = "—";

const MAX_LEVEL = 5;

/** 汚れのレベル (0〜5) ごとのメーターの色。0 がきれいで、数字が大きいほど汚れている。 */
const LEVEL_COLORS = [
  "bg-emerald-500",
  "bg-lime-500",
  "bg-yellow-400",
  "bg-amber-500",
  "bg-orange-500",
  "bg-red-500",
];

const NORMAL_ERROR_CODE = "00-00";

function Reading({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="rounded-2xl bg-white px-3 py-4 shadow-sm sm:p-4 dark:bg-slate-900">
      <dt className="text-base text-slate-600 dark:text-slate-300">{label}</dt>
      <dd className="mt-1 font-semibold text-4xl tabular-nums">
        {value}
        {value !== MISSING && <span className="ml-1 font-normal text-lg">{unit}</span>}
      </dd>
    </div>
  );
}

function LevelMeter({ label, level, cleanText }: Pollutant) {
  const color = level === null ? "" : (LEVEL_COLORS[level] ?? LEVEL_COLORS.at(-1));
  let text = MISSING;
  if (level !== null) {
    text = level === 0 ? cleanText : `レベル ${level}`;
  }
  return (
    // 文字を大きくして 1 行に収まらないときは、メーターを項目名の下に回り込ませる。
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <dt className="w-16 shrink-0 text-base text-slate-700 dark:text-slate-200">{label}</dt>
      <dd className="flex min-w-[min(100%,12rem)] flex-1 items-center gap-3">
        <div aria-hidden="true" className="flex flex-1 gap-1">
          {Array.from({ length: MAX_LEVEL }, (_, index) => index + 1).map((step) => (
            <span
              className={`h-2.5 flex-1 rounded-full ${
                level !== null && step <= level ? color : "bg-slate-200 dark:bg-slate-700"
              }`}
              key={step}
            />
          ))}
        </div>
        <span className="min-w-16 shrink-0 text-right font-medium text-base tabular-nums">
          {text}
        </span>
      </dd>
    </div>
  );
}

/** レベルがこの値以上なら「多め」、未満なら「少しあります」と言う。 */
const HIGH_LEVEL = 3;

interface Pollutant {
  label: string;
  level: number | null;
  /** レベル 0 の言い方 (PM2.5・ホコリは「きれい」、ニオイは「なし」)。 */
  cleanText: string;
}

function pollutantsOf(status: AirStatus): Pollutant[] {
  return [
    { label: "PM2.5", level: status.pm25_level, cleanText: "きれい" },
    { label: "ホコリ", level: status.dust_level, cleanText: "きれい" },
    { label: "ニオイ", level: status.odor_level, cleanText: "なし" },
  ];
}

/** 空気の汚れの結論を 1 文で言う。いちばん汚れている項目を挙げる。どれも読み取れなければ null。 */
function airSummaryOf(pollutants: readonly Pollutant[]): string | null {
  let worst: { label: string; level: number } | null = null;
  for (const { label, level } of pollutants) {
    if (level !== null && (worst === null || level > worst.level)) {
      worst = { label, level };
    }
  }
  if (worst === null) {
    return null;
  }
  if (worst.level === 0) {
    // 読み取れなかった項目が汚れているかもしれないので、きれいと言い切らない。
    return pollutants.some(({ level }) => level === null)
      ? "一部の値を読み取れませんでした"
      : "空気はきれいです";
  }
  return worst.level >= HIGH_LEVEL ? `${worst.label}が多めです` : `${worst.label}が少しあります`;
}

/** お手入れのサインのうち、出ているものの名前。 */
function activeSigns(status: AirStatus): string[] {
  const signs: [boolean | null, string][] = [
    [status.water_supply_sign, "タンクが空です。給水してください"],
    [status.deodorizing_filter_off_sign, "脱臭フィルターが外れています"],
    [status.streamer_maintenance_sign, "ストリーマユニットのお手入れの時期です"],
    [status.filter_drying, "加湿フィルターを乾燥運転しています"],
  ];
  return signs.filter(([on]) => on === true).map(([, name]) => name);
}

/** 本体からのお知らせ (お手入れのサインとエラーコード)。出ているものだけを並べる。 */
export function Notices({ status }: { status: AirStatus }) {
  const signs = activeSigns(status);
  const errorCode = status.error_code;
  const hasError = errorCode !== null && errorCode !== NORMAL_ERROR_CODE;
  if (signs.length === 0 && !hasError) {
    return null;
  }
  return (
    <ul className="flex flex-col gap-2">
      {hasError ? (
        <li className="rounded-xl bg-red-100 px-4 py-3 text-red-900 text-sm dark:bg-red-950 dark:text-red-200">
          本体がエラーを報告しています (エラーコード {errorCode})。
        </li>
      ) : null}
      {signs.map((sign) => (
        <li
          className="rounded-xl bg-amber-100 px-4 py-3 text-amber-900 text-sm dark:bg-amber-950 dark:text-amber-200"
          key={sign}
        >
          {sign}
        </li>
      ))}
    </ul>
  );
}

/** 室温・湿度と、空気の汚れ。 */
export function StatusPanel({ status }: { status: AirStatus }) {
  const pollutants = pollutantsOf(status);
  const summary = airSummaryOf(pollutants);
  return (
    <section aria-label="部屋の空気" className="flex flex-col gap-3">
      {/* 文字を大きくして 2 枚が並ばないときは 1 列にする。 */}
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3">
        <Reading
          label="室温"
          unit="℃"
          value={status.temperature_c === null ? MISSING : status.temperature_c.toFixed(1)}
        />
        <Reading
          label="湿度"
          unit="%"
          value={status.humidity_pct === null ? MISSING : String(status.humidity_pct)}
        />
      </dl>
      <div className="rounded-2xl bg-white px-3 py-4 shadow-sm sm:p-4 dark:bg-slate-900">
        <h2 className="text-base text-slate-600 dark:text-slate-300">空気の汚れ</h2>
        {summary !== null && <p className="mt-1 mb-4 font-semibold text-xl">{summary}</p>}
        <dl className="flex flex-col gap-3">
          {pollutants.map((pollutant) => (
            <LevelMeter key={pollutant.label} {...pollutant} />
          ))}
        </dl>
      </div>
    </section>
  );
}
