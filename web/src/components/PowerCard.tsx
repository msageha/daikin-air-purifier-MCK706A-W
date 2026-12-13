import { type AirStatus, setHumidify, setPower } from "@/api/client";
import type { Controls } from "@/components/controls";
import { SegmentedControl } from "@/components/SegmentedControl";
import { COURSE_CHOICES } from "@/lib/terms";

type Toggle = "on" | "off";

function toggleOf(value: boolean | null): Toggle | null {
  if (value === null) {
    return null;
  }
  return value ? "on" : "off";
}

/** 運転の概要 (加湿の有無とコース) の 1 行。読み取れなかった項目は出さない。 */
function summaryOf(status: AirStatus): string {
  const parts: string[] = [];
  if (status.humidify !== null) {
    parts.push(status.humidify ? "加湿あり" : "加湿なし");
  }
  const course = COURSE_CHOICES.find((choice) => choice.value === status.course);
  if (course !== undefined) {
    parts.push(course.label);
  }
  return parts.join(" ・ ");
}

function headlineOf(power: boolean | null): { text: string; dot: string } {
  if (power === null) {
    return { text: "電源の状態を読み取れません", dot: "bg-slate-400" };
  }
  return power
    ? { text: "運転中", dot: "bg-emerald-500" }
    : { text: "停止中", dot: "bg-slate-400" };
}

/** 電源と加湿 (運転切替)。いちばんよく使う操作なので、状態の見出しと一緒に画面の上に置く。 */
export function PowerCard({ status, controls }: { status: AirStatus; controls: Controls }) {
  const { busy, pendingOf, errorOf, run } = controls;
  const headline = headlineOf(status.power);
  const summary = summaryOf(status);
  return (
    <section
      aria-label="運転"
      className="flex flex-col gap-5 rounded-2xl bg-white px-3 py-4 shadow-sm sm:p-5 dark:bg-slate-900"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className={`size-3 shrink-0 rounded-full ${headline.dot} ${status.power === true ? "motion-safe:animate-pulse" : ""}`}
        />
        <div className="min-w-0">
          <p className="font-bold text-3xl">{headline.text}</p>
          {summary !== "" && (
            <p className="text-base text-slate-600 dark:text-slate-300">{summary}</p>
          )}
        </div>
      </div>
      <SegmentedControl<Toggle>
        busy={busy}
        choices={[
          { value: "on", label: "運転" },
          { value: "off", label: "停止" },
        ]}
        label="電源"
        onSelect={(value) => run("power", value, () => setPower(value === "on"))}
        error={errorOf("power")}
        pending={pendingOf("power")}
        selected={toggleOf(status.power)}
      />
      <SegmentedControl<Toggle>
        busy={busy}
        choices={[
          { value: "on", label: "する" },
          { value: "off", label: "しない" },
        ]}
        label="加湿"
        onSelect={(value) => run("humidify", value, () => setHumidify(value === "on"))}
        error={errorOf("humidify")}
        pending={pendingOf("humidify")}
        selected={toggleOf(status.humidify)}
      />
    </section>
  );
}
