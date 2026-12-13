import { ApiError, type Course, type FanSpeed, type HumiditySetting } from "@/api/client";

const HTTP_CONFLICT = 409;
const HTTP_BAD_GATEWAY = 502;
const HTTP_GATEWAY_TIMEOUT = 504;

/** 画面に並べる選択肢。value は API に送る値、label は表示名。 */
export interface Choice<T extends string> {
  value: T;
  label: string;
}

// MCK706A で選べる値を、画面に並べる順に持つ。ほかの機種向けの値は API が 409 を返すので並べない
// (README の「指定できる値」)。

export const COURSE_CHOICES: readonly Choice<Course>[] = [
  { value: "smart", label: "スマート" },
  { value: "manual", label: "手動" },
  { value: "auto_fan", label: "風量自動" },
  { value: "econo", label: "節電" },
  { value: "pollen", label: "花粉" },
  { value: "moist", label: "のど・はだ" },
  { value: "circulator", label: "サーキュレーター" },
];

export function quotedCourseLabel(course: Course): string {
  const label = COURSE_CHOICES.find((choice) => choice.value === course)?.label ?? course;
  return `「${label}」`;
}

export const FAN_SPEED_CHOICES: readonly Choice<FanSpeed>[] = [
  { value: "quiet", label: "しずか" },
  { value: "low", label: "弱" },
  { value: "standard", label: "標準" },
  { value: "turbo", label: "ターボ" },
];

export const HUMIDITY_SETTING_CHOICES: readonly Choice<HumiditySetting>[] = [
  { value: "low", label: "低め" },
  { value: "standard", label: "標準" },
  { value: "high", label: "高め" },
];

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
