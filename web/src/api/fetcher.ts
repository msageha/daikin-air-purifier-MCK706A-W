/**
 * API は本体への通信を 1 件ずつ順に送るので、ほかの要求の後に待たされる分を見込んで、本体へのタイムアウト (既定 10 秒) より長くする。
 * 応答が止まったときに、画面が待ち続けて操作を受け付けなくならないよう、どの要求にも期限を付ける。
 */
const REQUEST_TIMEOUT_MS = 30_000;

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

/**
 * orval が生成する API の関数 (`generated.ts`) が要求を送る fetch。成功の応答の本文を返し、失敗の応答と、本文が空の成功の
 * 応答は HTTP status の ApiError にする。
 * 呼び出し元の中断 (`init.signal`) と期限 (REQUEST_TIMEOUT_MS) の両方で止まる。呼び出し元が中断したときは fetch の
 * reject をそのまま投げ、それ以外の失敗は ApiError にする。
 * 中断か期限切れかは、fetch が投げる例外の種類ではなく signal の状態で決める (fetch が中断の理由を
 * AbortError に置き換えるブラウザがある)。AbortSignal.any は Safari 17.4 より前に無いので、自前で合成する。
 */
export async function fetcher<T>(url: string, init: RequestInit): Promise<T> {
  const signal = init.signal ?? undefined;
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const controller = new AbortController();
  for (const source of signal === undefined ? [timeout] : [signal, timeout]) {
    if (source.aborted) {
      controller.abort(source.reason);
    }
    source.addEventListener("abort", () => controller.abort(source.reason), { once: true });
  }
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    // 失敗の応答も本文を受け取り終えるまで待ち、本文が途中で止まったときを期限切れとして扱う。
    const text = await response.text();
    if (!response.ok || text === "") {
      throw new ApiError(`HTTP ${response.status}`, { status: response.status });
    }
    // 本文の形は API の OpenAPI から生成した呼び出し側の型 (T) に従う。
    return JSON.parse(text) as T;
  } catch (cause) {
    if (cause instanceof ApiError || signal?.aborted === true) {
      throw cause;
    }
    const message = cause instanceof Error ? cause.message : String(cause);
    throw new ApiError(`the API could not be reached: ${message}`, {
      status: 0,
      timedOut: timeout.aborted,
      cause,
    });
  }
}
