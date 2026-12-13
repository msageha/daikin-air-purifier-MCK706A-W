/**
 * `schema.d.ts` は、`mise run openapi-types` が FastAPI の OpenAPI から生成する。
 */
import createClient from "openapi-fetch";

import type { components, paths } from "./schema";

const client = createClient<paths>({ baseUrl: "/" });

/**
 * API は本体への通信を 1 件ずつ順に送るので、ほかの要求の後に待たされる分を見込んで、本体へのタイムアウト (既定 10 秒) より長くする。
 * 応答が止まったときに、画面が待ち続けて操作を受け付けなくならないよう、どの要求にも期限を付ける。
 */
const REQUEST_TIMEOUT_MS = 30_000;

type FetchResult<T> = ({ data: T; error?: never } | { data?: never; error: unknown }) & {
  response: Response;
};

/**
 * send に、呼び出し元の中断 (signal) と期限 (REQUEST_TIMEOUT_MS) の両方で止まる signal を渡して要求を送る。
 * 呼び出し元が中断したときは fetch の reject をそのまま投げ、それ以外の失敗は ApiError にする。
 * 中断か期限切れかは、fetch が投げる例外の種類ではなく signal の状態で決める (fetch が中断の理由を
 * AbortError に置き換えるブラウザがある)。AbortSignal.any は Safari 17.4 より前に無いので、自前で合成する。
 */
async function request<T>(
  send: (signal: AbortSignal) => Promise<FetchResult<T>>,
  signal?: AbortSignal,
): Promise<T> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const controller = new AbortController();
  for (const source of signal === undefined ? [timeout] : [signal, timeout]) {
    source.addEventListener("abort", () => controller.abort(source.reason), { once: true });
  }
  let result: FetchResult<T>;
  try {
    result = await send(controller.signal);
  } catch (cause) {
    if (signal?.aborted === true) {
      throw cause;
    }
    const message = cause instanceof Error ? cause.message : String(cause);
    throw new ApiError(`the API could not be reached: ${message}`, {
      status: 0,
      timedOut: timeout.aborted,
      cause,
    });
  }
  const { data, response } = result;
  if (data !== undefined) {
    return data;
  }
  throw new ApiError(`HTTP ${response.status}`, { status: response.status });
}

export type AirStatus = components["schemas"]["AirStatus"];

export type Course = components["schemas"]["Course"];

export type FanSpeed = components["schemas"]["FanSpeed"];

export type HumiditySetting = components["schemas"]["HumiditySetting"];

export class ApiError extends Error {
  /** API から応答を得られなかった失敗 (通信断・期限切れ) は、HTTP ステータスと区別して 0 で表す。 */
  readonly status: number;

  /** 期限 (`REQUEST_TIMEOUT_MS`) までに応答が無かったか。status は 0 になる。 */
  readonly timedOut: boolean;

  constructor(
    message: string,
    { status, timedOut = false, ...options }: ErrorOptions & { status: number; timedOut?: boolean },
  ) {
    super(message, options);
    this.name = "ApiError";
    this.status = status;
    this.timedOut = timedOut;
  }
}

export function fetchStatus(signal: AbortSignal): Promise<AirStatus> {
  return request((combined) => client.GET("/api/status", { signal: combined }), signal);
}

export async function setPower(on: boolean): Promise<void> {
  await request((signal) => client.POST("/api/power", { body: { on }, signal }));
}

export async function setHumidify(on: boolean): Promise<void> {
  await request((signal) => client.POST("/api/humidify", { body: { on }, signal }));
}

/**
 * コース・風量・湿度設定は、書き込み先 (運転切替の側・コース) を画面に表示した状態から指定する。
 * 省くと API は書き込む時点の本体の状態から書き込み先を決め、画面を読んだ後に本体の状態が変わっていると、
 * 表示とは別の設定を変えてしまう。
 */
export async function setCourse(
  course: Course,
  { humidify }: { humidify: boolean },
): Promise<void> {
  await request((signal) => client.POST("/api/course", { body: { course, humidify }, signal }));
}

export async function setFanSpeed(
  fanSpeed: FanSpeed,
  { humidify }: { humidify: boolean },
): Promise<void> {
  await request((signal) =>
    client.POST("/api/fan-speed", { body: { fan_speed: fanSpeed, humidify }, signal }),
  );
}

export async function setHumiditySetting(
  humiditySetting: HumiditySetting,
  { course }: { course: Course },
): Promise<void> {
  await request((signal) =>
    client.POST("/api/humidity-setting", {
      body: { humidity_setting: humiditySetting, course },
      signal,
    }),
  );
}
