import { ApiError } from "@/api/fetcher";
import { type Course, type FanSpeed, HistoryRange, type HumiditySetting } from "@/api/generated";

const HTTP_CONFLICT = 409;
const HTTP_BAD_GATEWAY = 502;
const HTTP_GATEWAY_TIMEOUT = 504;

// API の全ての値の表示名を、画面に並べる順に持つ。Record なので、API に値が増えると型検査が漏れを検出する。
// どの値を選べるかは API (AirStatus.choices) が本体の対応範囲から返す。null は表示名を確かめられていない値で、
// API の値のまま出す (MCK706A には無く、公式アプリの資料にも名前が無い)。

const COURSE_LABELS: Record<Course, string | null> = {
  smart: "スマート",
  manual: "手動",
  auto_fan: "風量自動",
  econo: "節電",
  pollen: "花粉",
  moist: "のど・はだ",
  circulator: "サーキュレーター",
  laundry_dry: null,
  night_laundry_dry: null,
  water_deodorize: null,
  internal_dry: null,
};

const FAN_SPEED_LABELS: Record<FanSpeed, string | null> = {
  quiet: "しずか",
  low: "弱",
  standard: "標準",
  high: "強",
  turbo: "ターボ",
};

const HUMIDITY_SETTING_LABELS: Record<HumiditySetting, string | null> = {
  off: null,
  low: "低め",
  standard: "標準",
  high: "高め",
  continuous: "連続",
};

const HISTORY_RANGE_LABELS: Record<HistoryRange, string> = {
  "6h": "6 時間",
  "24h": "24 時間",
  "7d": "7 日",
  "30d": "30 日",
};

/** values を、表示名の表に並ぶ順の選択肢にする。 */
function choicesOf<T extends string>(
  labels: Record<T, string | null>,
  values: readonly T[],
): Choice<T>[] {
  const order = Object.keys(labels);
  // toSorted は Firefox 115 より前に無いので、コピーを sort する。
  return [...values]
    .sort((a, b) => order.indexOf(a) - order.indexOf(b))
    .map((value) => ({ value, label: labels[value] ?? value }));
}

/** 画面に並べる選択肢。value は API に送る値、label は表示名。 */
export interface Choice<T extends string> {
  value: T;
  label: string;
}

export function courseChoices(courses: readonly Course[]): Choice<Course>[] {
  return choicesOf(COURSE_LABELS, courses);
}

export function fanSpeedChoices(speeds: readonly FanSpeed[]): Choice<FanSpeed>[] {
  return choicesOf(FAN_SPEED_LABELS, speeds);
}

export function humiditySettingChoices(
  settings: readonly HumiditySetting[],
): Choice<HumiditySetting>[] {
  return choicesOf(HUMIDITY_SETTING_LABELS, settings);
}

export function historyRangeChoices(): Choice<HistoryRange>[] {
  return Object.values(HistoryRange).map((value) => ({
    value,
    label: HISTORY_RANGE_LABELS[value],
  }));
}

export function courseLabel(course: Course): string {
  return COURSE_LABELS[course] ?? course;
}

export function quotedCourseLabel(course: Course): string {
  return `「${courseLabel(course)}」`;
}

/**
 * 失敗を、利用者が次にすることが分かる文にする。API の detail は英語で、本体の内部の用語を含み、
 * 利用者には意味が通じないので出さない (開発者はブラウザの開発ツールで応答を見られる)。
 *
 * operation は失敗した要求の種類。書き込み (write) は、応答を受け取れなくても (502・504・期限切れ・通信断)
 * 本体に反映されていることがあるので、やり直す前に画面の状態を確かめるよう案内する。
 */
export function describeError(error: unknown, operation: "read" | "write"): string {
  if (!(error instanceof ApiError)) {
    return "予期しないエラーが起きました。画面を読み込み直してください。";
  }
  const checkScreen = "本体には反映されている場合があるので、画面の状態を確かめてください。";
  switch (error.status) {
    case 0:
      if (operation === "write") {
        return `${error.timedOut ? "応答がありません" : "サーバーとの通信が切れました"}。${checkScreen}`;
      }
      return error.timedOut
        ? "応答がありません。しばらく待ってから、もう一度お試しください。"
        : "サーバーに接続できません。サーバーが動いているか確かめてください。";
    case HTTP_CONFLICT:
      return "今の運転状態では選べません。";
    case HTTP_BAD_GATEWAY:
      return operation === "write"
        ? `本体とのやり取りに失敗しました。${checkScreen}`
        : "本体から状態を読み取れませんでした。しばらく待ってから、もう一度お試しください。";
    case HTTP_GATEWAY_TIMEOUT:
      return operation === "write"
        ? `本体から応答がありません。${checkScreen}`
        : "本体から応答がありません。本体の電源と Wi-Fi の接続を確かめてください。";
    default:
      return operation === "write"
        ? "操作を受け付けられませんでした。画面を読み込み直してください。"
        : "状態を読み取れませんでした。画面を読み込み直してください。";
  }
}

/** 推移の読み取りの失敗を文にする。502・504 は本体ではなく、推移を記録している Prometheus とのやり取りの失敗。 */
export function describeHistoryError(error: unknown): string {
  if (!(error instanceof ApiError) || error.status === 0) {
    return describeError(error, "read");
  }
  switch (error.status) {
    case HTTP_BAD_GATEWAY:
      return "推移の記録を読み取れませんでした。記録しているサーバー (Prometheus) の状態を確かめてください。";
    case HTTP_GATEWAY_TIMEOUT:
      return "推移の記録に接続できません。記録しているサーバー (Prometheus) が動いているか確かめてください。";
    default:
      return "推移を読み取れませんでした。画面を読み込み直してください。";
  }
}
