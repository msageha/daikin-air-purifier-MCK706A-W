import { type ReactNode, useState } from "react";

import type { History, HistoryPoint, HistoryRange } from "@/api/generated";
import { type ChartSeries, Legend, LineChart } from "@/components/LineChart";
import { SegmentedControl } from "@/components/SegmentedControl";
import { useHistory } from "@/components/useHistory";
import { formatTime } from "@/lib/chart";
import { historyRangeChoices } from "@/lib/terms";

const MAX_LEVEL = 5;
const LEVEL_AXIS = { domain: [0, MAX_LEVEL], step: 1 } as const;
const MS_PER_SECOND = 1000;

/** 推移の 1 つの値。グラフの系列と表の列に使う。 */
interface Measure {
  label: string;
  points: (history: History) => readonly HistoryPoint[];
  format: (value: number) => string;
}

const TEMPERATURE: Measure = {
  label: "室温",
  points: (h) => h.temperature_c,
  format: (value) => `${value.toFixed(1)} ℃`,
};
const HUMIDITY: Measure = {
  label: "湿度",
  points: (h) => h.humidity_pct,
  format: (value) => `${Math.round(value)} %`,
};
const formatLevel = (value: number) => value.toFixed(1);
const LEVELS: readonly Measure[] = [
  { label: "PM2.5", points: (h) => h.pm25_level, format: formatLevel },
  { label: "ホコリ", points: (h) => h.dust_level, format: formatLevel },
  { label: "ニオイ", points: (h) => h.odor_level, format: formatLevel },
];
const MEASURES: readonly Measure[] = [TEMPERATURE, HUMIDITY, ...LEVELS];

function seriesOf(history: History, measures: readonly Measure[]): ChartSeries[] {
  return measures.map(({ label, points }) => ({ label, points: points(history) }));
}

function Chart({
  title,
  legend,
  children,
}: {
  title: string;
  legend?: ReactNode;
  children: ReactNode;
}) {
  return (
    <figure className="flex flex-col gap-2">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="font-semibold text-base text-slate-800 dark:text-slate-100">{title}</h3>
        {legend}
      </figcaption>
      {children}
    </figure>
  );
}

/** グラフの値を、時刻の新しい順に並べた表。 */
function HistoryTable({ history }: { history: History }) {
  const byColumn = MEASURES.map((measure) => ({
    ...measure,
    values: new Map(measure.points(history).map(({ time, value }) => [Date.parse(time), value])),
  }));
  const times = [...new Set(byColumn.flatMap(({ values }) => [...values.keys()]))].sort(
    (a, b) => b - a,
  );
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-slate-700 dark:text-slate-200">
        数値を表で見る
      </summary>
      <div className="mt-2 max-h-80 overflow-auto">
        <table className="w-full text-right tabular-nums">
          <thead className="sticky top-0 bg-white dark:bg-slate-900">
            <tr>
              <th className="py-1 text-left font-medium" scope="col">
                時刻
              </th>
              {byColumn.map(({ label }) => (
                <th className="py-1 font-medium" key={label} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {times.map((time) => (
              <tr className="border-slate-100 border-t dark:border-slate-800" key={time}>
                <th className="py-1 text-left font-normal" scope="row">
                  {formatTime(new Date(time))}
                </th>
                {byColumn.map(({ label, values, format }) => {
                  const value = values.get(time);
                  return <td key={label}>{value === undefined ? "—" : format(value)}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Charts({ history }: { history: History }) {
  const range = {
    start: new Date(history.start),
    end: new Date(history.end),
    stepMs: history.step_seconds * MS_PER_SECOND,
  };
  return (
    <>
      <Chart title="室温 (℃)">
        <LineChart
          {...range}
          formatValue={TEMPERATURE.format}
          series={seriesOf(history, [TEMPERATURE])}
          title={TEMPERATURE.label}
        />
      </Chart>
      <Chart title="湿度 (%)">
        <LineChart
          {...range}
          formatValue={HUMIDITY.format}
          series={seriesOf(history, [HUMIDITY])}
          title={HUMIDITY.label}
        />
      </Chart>
      <Chart
        legend={<Legend labels={LEVELS.map(({ label }) => label)} />}
        title="空気の汚れ (0 = きれい 〜 5)"
      >
        <LineChart
          {...range}
          formatValue={formatLevel}
          series={seriesOf(history, LEVELS)}
          title="空気の汚れ"
          valueAxis={LEVEL_AXIS}
        />
      </Chart>
      <HistoryTable history={history} />
    </>
  );
}

/** 室温・湿度・空気の汚れの推移。API が推移を出せない (記録先が設定されていない) ときは何も出さない。 */
export function HistoryPanel() {
  const [range, setRange] = useState<HistoryRange>("24h");
  const { history: latest, stale, error, loading, unavailable } = useHistory(range);
  if (unavailable) {
    return null;
  }
  // 選んだ期間を読めなかったときは、前の期間のグラフを今の期間のものと取り違えないよう出さない。
  const history = stale && error !== null ? null : latest;
  return (
    <section
      aria-busy={loading || undefined}
      aria-label="推移"
      className="flex flex-col gap-5 rounded-2xl bg-white px-3 py-4 shadow-sm sm:p-5 dark:bg-slate-900"
    >
      <h2 className="font-bold text-xl">推移</h2>
      <SegmentedControl
        busy={false}
        choices={historyRangeChoices()}
        error={error}
        label="期間"
        onSelect={setRange}
        pending={null}
        selected={range}
      />
      {history === null ? (
        // 初めて読めるまで、グラフの場所を確保しておく (読めた後にレイアウトがずれないように)。
        error === null && (
          <div
            aria-hidden="true"
            className="h-[40rem] rounded-xl bg-slate-100 motion-safe:animate-pulse dark:bg-slate-800"
          />
        )
      ) : (
        // 期間を変えて読み直している間は、前の期間のグラフを薄くして残す。
        <div className={`flex flex-col gap-5 transition-opacity ${stale ? "opacity-60" : ""}`}>
          <Charts history={history} />
        </div>
      )}
    </section>
  );
}
