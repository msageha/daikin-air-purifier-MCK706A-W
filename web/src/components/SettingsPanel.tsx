import {
  type AirStatus,
  type Course,
  type FanSpeed,
  type HumiditySetting,
  setCourse,
  setFanSpeed,
  setHumiditySetting,
} from "@/api/client";
import type { Controls } from "@/components/controls";
import { SegmentedControl } from "@/components/SegmentedControl";
import {
  type Choice,
  courseChoices,
  fanSpeedChoices,
  humiditySettingChoices,
  quotedCourseLabel,
} from "@/lib/terms";

type SettingChoices = AirStatus["choices"];

const SIDE_UNKNOWN = "加湿の状態を本体から読み取れないので、変えられません。";
const UNREADABLE = "選べる値を本体から読み取れません。";
const NO_CHOICES = "今の運転状態で選べる値はありません。";

/** 1 つの設定の操作に出すもの。unavailable は、今の運転状態ではどの値にも変えられないこと。 */
interface ControlView<T extends string> {
  choices: (Choice<T> & { disabled: boolean })[];
  hint: string | null;
  unavailable: boolean;
}

/**
 * shown を並べ、allowed に無い値は押せなくする。今の値 current は、選べる値に無くても並べる
 * (本体から読めた今の状態を、選べる値が分からないことを理由に隠さない)。
 */
function optionsOf<T extends string>(
  toChoices: (values: readonly T[]) => Choice<T>[],
  shown: readonly T[],
  allowed: readonly T[] | null,
  current: T | null,
): ControlView<T>["choices"] {
  const values = new Set(current === null ? shown : [...shown, current]);
  return toChoices([...values]).map((choice) => ({
    ...choice,
    disabled: allowed !== null && !allowed.includes(choice.value),
  }));
}

/** 運転切替の側で選べるコース。 */
function coursesOn(choices: SettingChoices, humidify: boolean): Course[] | null {
  return humidify ? choices.humidify_courses : choices.purify_courses;
}

/**
 * 運転切替を変えてもボタンの並びが変わらないよう、両方の側で選べるコースを並べ、今の側で選べないものは押せなくする。
 * もう一方の側でだけ選べるコースは、どちらの運転のときに選べるかを案内する。
 */
function courseViewOf({ humidify, course, choices }: AirStatus): ControlView<Course> {
  const side = humidify === null ? null : coursesOn(choices, humidify);
  const options = optionsOf(
    courseChoices,
    [...(choices.purify_courses ?? []), ...(choices.humidify_courses ?? [])],
    side,
    course,
  );
  if (humidify === null) {
    return { choices: options, hint: SIDE_UNKNOWN, unavailable: true };
  }
  if (side === null) {
    return { choices: options, hint: UNREADABLE, unavailable: true };
  }
  const otherOnly = (coursesOn(choices, !humidify) ?? []).filter((each) => !side.includes(each));
  const otherHint =
    otherOnly.length === 0
      ? null
      : `${otherOnly.map(quotedCourseLabel).join("")}は、${humidify ? "空気清浄のみの運転" : "加湿運転"}のときだけ選べます。`;
  if (side.length === 0) {
    return { choices: options, hint: otherHint ?? NO_CHOICES, unavailable: true };
  }
  return { choices: options, hint: otherHint, unavailable: false };
}

function fanSpeedViewOf({
  humidify,
  course,
  fan_speed,
  choices,
}: AirStatus): ControlView<FanSpeed> {
  const { fan_speeds: allowed } = choices;
  const options = optionsOf(fanSpeedChoices, allowed ?? [], allowed, fan_speed);
  if (humidify === null) {
    return { choices: options, hint: SIDE_UNKNOWN, unavailable: true };
  }
  if (allowed === null || allowed.length === 0) {
    return {
      choices: options,
      hint: allowed === null ? UNREADABLE : NO_CHOICES,
      unavailable: true,
    };
  }
  const hint =
    course === "manual" ? null : `風量は${quotedCourseLabel("manual")}コースのときに使われます。`;
  return { choices: options, hint, unavailable: false };
}

/**
 * 加湿していない間の湿度の案内。加湿運転に切り替えた後に変えられるかはコースの対応範囲によって決まり、ここでは
 * 分からないので、この画面が加湿運転のときだけ湿度を変えさせることと、湿度が自動のコースだけを述べる。
 */
function humidityOffHintOf({ auto_humidity_courses: autoCourses }: SettingChoices): string {
  const autoNote =
    autoCourses === null || autoCourses.length === 0
      ? ""
      : `${autoCourses.map(quotedCourseLabel).join("")}のコースでは、本体が自動で調整します。`;
  return `湿度は加湿運転のときだけ変えられます。${autoNote}`;
}

/**
 * 湿度設定。書き込み先は、加湿運転の側の (表示している) コース。target はその書き込み先で、変えられないときは null。
 * humidity_setting は加湿運転の側のコースに対する値で、加湿していない間に表示しているのは空気清浄の側のコースなので、
 * その間は変えさせず、選ばれている表示にもしない。
 */
function humidityViewOf({
  humidify,
  course,
  humidity_setting,
  choices,
}: AirStatus): ControlView<HumiditySetting> & { target: Course | null } {
  const { humidity_settings: allowed, auto_humidity_courses: autoCourses } = choices;
  const options = optionsOf(
    humiditySettingChoices,
    allowed ?? [],
    allowed,
    humidify === true ? humidity_setting : null,
  );
  const unavailable = (hint: string) => ({
    choices: options,
    hint,
    unavailable: true,
    target: null,
  });
  if (humidify === null) {
    return unavailable(SIDE_UNKNOWN);
  }
  if (!humidify) {
    return unavailable(humidityOffHintOf(choices));
  }
  if (course !== null && autoCourses?.includes(course) === true) {
    return unavailable("このコースでは、湿度は自動で調整されます。");
  }
  if (course === null || allowed === null) {
    return unavailable(UNREADABLE);
  }
  if (allowed.length === 0) {
    return unavailable(NO_CHOICES);
  }
  return { choices: options, hint: null, unavailable: false, target: course };
}

/**
 * コース・風量・湿度。並べる値と選べる値は、本体が返す対応範囲 (AirStatus.choices) で決める。
 * 書き込み先は、表示している運転切替の側とコースを指定する。
 */
export function SettingsPanel({ status, controls }: { status: AirStatus; controls: Controls }) {
  const { busy, pendingOf, errorOf, run } = controls;
  const { humidify } = status;
  const courseView = courseViewOf(status);
  const fanSpeedView = fanSpeedViewOf(status);
  const humidityView = humidityViewOf(status);
  return (
    <section
      aria-label="運転の設定"
      className="flex flex-col gap-6 rounded-2xl bg-white px-3 py-4 shadow-sm sm:p-5 dark:bg-slate-900"
    >
      <h2 className="font-bold text-xl">運転の設定</h2>
      <SegmentedControl
        busy={busy}
        choices={courseView.choices}
        hint={courseView.hint}
        label="コース"
        layout="grid"
        onSelect={(next) => {
          if (humidify !== null) {
            run("course", next, () => setCourse(next, { humidify }));
          }
        }}
        error={errorOf("course")}
        pending={pendingOf("course")}
        selected={status.course}
        unavailable={courseView.unavailable}
      />
      <SegmentedControl
        busy={busy}
        choices={fanSpeedView.choices}
        hint={fanSpeedView.hint}
        label="風量"
        onSelect={(speed) => {
          if (humidify !== null) {
            run("fanSpeed", speed, () => setFanSpeed(speed, { humidify }));
          }
        }}
        error={errorOf("fanSpeed")}
        pending={pendingOf("fanSpeed")}
        selected={status.fan_speed}
        unavailable={fanSpeedView.unavailable}
      />
      <SegmentedControl
        busy={busy}
        choices={humidityView.choices}
        hint={humidityView.hint}
        label="湿度"
        onSelect={(setting) => {
          const { target } = humidityView;
          if (target !== null) {
            run("humiditySetting", setting, () => setHumiditySetting(setting, { course: target }));
          }
        }}
        error={errorOf("humiditySetting")}
        pending={pendingOf("humiditySetting")}
        selected={humidify === true ? status.humidity_setting : null}
        unavailable={humidityView.unavailable}
      />
    </section>
  );
}
