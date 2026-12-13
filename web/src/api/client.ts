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

/**
 * 呼び出し元の中断と、期限による打ち切りの両方で止まる signal。
 * AbortSignal.any は Safari 17.4 より前に無いので、呼び出し元の中断を自前で引き継ぐ。
 */
function withTimeout(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  if (signal === undefined) {
    return timeout;
  }
  const controller = new AbortController();
  const abort = (source: AbortSignal) => controller.abort(source.reason);
  signal.addEventListener("abort", () => abort(signal), { once: true });
  timeout.addEventListener("abort", () => abort(timeout), { once: true });
  return controller.signal;
}

type FetchResult<T> = ({ data: T; error?: never } | { data?: never; error: unknown }) & {
  response: Response;
};

async function unwrap<T>(call: Promise<FetchResult<T>>): Promise<T> {
  let result: FetchResult<T>;
  try {
    result = await call;
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "AbortError") {
      throw cause;
    }
    // `AbortSignal.timeout` で打ち切られた fetch は、TimeoutError の DOMException で reject する。
    const timedOut = cause instanceof DOMException && cause.name === "TimeoutError";
    const message = cause instanceof Error ? cause.message : String(cause);
    throw new ApiError(`the API could not be reached: ${message}`, { status: 0, timedOut, cause });
  }
  const { data, error, response } = result;
  if (data !== undefined) {
    return data;
  }
  // API は失敗の理由を `detail` で返す。入力の検証エラー (422) の `detail` は文字列ではなく配列になる。
  const detail =
    typeof error === "object" && error !== null && "detail" in error ? error.detail : null;
  const message = typeof detail === "string" ? detail : `HTTP ${response.status}`;
  throw new ApiError(message, { status: response.status });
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
  return unwrap(client.GET("/api/status", { signal: withTimeout(signal) }));
}

export async function setPower(on: boolean): Promise<void> {
  await unwrap(client.POST("/api/power", { body: { on }, signal: withTimeout() }));
}

export async function setHumidify(on: boolean): Promise<void> {
  await unwrap(client.POST("/api/humidify", { body: { on }, signal: withTimeout() }));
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
  await unwrap(client.POST("/api/course", { body: { course, humidify }, signal: withTimeout() }));
}

export async function setFanSpeed(
  fanSpeed: FanSpeed,
  { humidify }: { humidify: boolean },
): Promise<void> {
  await unwrap(
    client.POST("/api/fan-speed", {
      body: { fan_speed: fanSpeed, humidify },
      signal: withTimeout(),
    }),
  );
}

export async function setHumiditySetting(
  humiditySetting: HumiditySetting,
  { course }: { course: Course },
): Promise<void> {
  await unwrap(
    client.POST("/api/humidity-setting", {
      body: { humidity_setting: humiditySetting, course },
      signal: withTimeout(),
    }),
  );
}
