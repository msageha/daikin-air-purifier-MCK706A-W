import {
  type AirStatus,
  type Course,
  setCourse,
  setFanSpeed,
  setHumiditySetting,
} from "@/api/client";
import type { Controls } from "@/components/controls";
import { SegmentedControl } from "@/components/SegmentedControl";
import { COURSE_CHOICES, FAN_SPEED_CHOICES, HUMIDITY_SETTING_CHOICES } from "@/lib/terms";

/** 湿度を本体が自動で決めるコース。このコースの humidity_setting は null になる。 */
const AUTO_HUMIDITY_COURSES: readonly Course[] = ["smart", "moist"];

/** 湿度を今は変えられない理由。変えられるときは null。 */
function humidityHintOf(status: AirStatus): string | null {
  const autoCourse = status.course !== null && AUTO_HUMIDITY_COURSES.includes(status.course);
  // 加湿していない間に表示しているのは空気清浄の側のコースで、加湿に切り替えた後のコースは分からない。
  if (status.humidify !== true) {
    return "加湿を「する」にし、「スマート」「のど・はだ」以外のコースにすると変えられます。";
  }
  if (autoCourse) {
    return "このコースでは、湿度は自動で調整されます。";
  }
  if (status.humidity_setting === null) {
    return "今の設定を本体から読み取れません。";
  }
  return null;
}

/** コース・風量・湿度。書き込み先は、表示している運転切替の側とコースを指定する。 */
export function SettingsPanel({ status, controls }: { status: AirStatus; controls: Controls }) {
  const { busy, pendingOf, errorOf, run } = controls;
  const { humidify, course } = status;
  // humidity_setting は加湿 + 空気清浄の側のコースに対する値で、表示しているコースの値と一致するのは加湿運転中だけ。
  const humidityCourse =
    humidify === true && course !== null && !AUTO_HUMIDITY_COURSES.includes(course) ? course : null;
  const sideUnknown = humidify === null;
  const sideHint = sideUnknown ? "加湿の状態を本体から読み取れないので、変えられません。" : null;
  return (
    <section
      aria-label="運転の設定"
      className="flex flex-col gap-6 rounded-2xl bg-white px-3 py-4 shadow-sm sm:p-5 dark:bg-slate-900"
    >
      <h2 className="font-bold text-xl">運転の設定</h2>
      <SegmentedControl
        busy={busy}
        choices={COURSE_CHOICES.map((choice) => ({
          ...choice,
          // のど・はだは加湿運転の間だけ選べる。
          disabled: choice.value === "moist" && humidify !== true,
        }))}
        hint={
          sideHint ??
          (humidify === true ? null : "「のど・はだ」は、加湿を「する」にすると選べます。")
        }
        label="コース"
        layout="grid"
        onSelect={(next) => {
          if (humidify !== null) {
            run("course", next, () => setCourse(next, { humidify }));
          }
        }}
        error={errorOf("course")}
        pending={pendingOf("course")}
        selected={course}
        unavailable={sideUnknown}
      />
      <SegmentedControl
        busy={busy}
        choices={FAN_SPEED_CHOICES}
        hint={sideHint ?? (course === "manual" ? null : "風量は「手動」コースのときに使われます。")}
        label="風量"
        onSelect={(speed) => {
          if (humidify !== null) {
            run("fanSpeed", speed, () => setFanSpeed(speed, { humidify }));
          }
        }}
        error={errorOf("fanSpeed")}
        pending={pendingOf("fanSpeed")}
        selected={status.fan_speed}
        unavailable={sideUnknown}
      />
      <SegmentedControl
        busy={busy}
        choices={HUMIDITY_SETTING_CHOICES}
        hint={humidityHintOf(status)}
        label="湿度"
        onSelect={(setting) => {
          if (humidityCourse !== null) {
            run("humiditySetting", setting, () =>
              setHumiditySetting(setting, { course: humidityCourse }),
            );
          }
        }}
        error={errorOf("humiditySetting")}
        pending={pendingOf("humiditySetting")}
        // 加湿していない間の humidity_setting は、表示しているコースではなく加湿運転の側のコースの値なので、選ばれている表示にしない。
        selected={humidify === true ? status.humidity_setting : null}
        unavailable={humidityCourse === null}
      />
    </section>
  );
}
