import { useEffect, useState } from "react";

import { fetchHistory } from "@/api/client";
import { ApiError } from "@/api/fetcher";
import type { History, HistoryRange } from "@/api/generated";
import { describeHistoryError } from "@/lib/terms";

/** 推移は分の単位でしか増えないので、状態より長い間隔で読み直す。 */
const POLL_INTERVAL_MS = 60_000;

/** API に推移の記録先 (Prometheus) が設定されていないときの応答。 */
const HTTP_NOT_FOUND = 404;

type Outcome = { history: History } | { unavailable: true } | { error: string };

async function readHistory(range: HistoryRange, signal: AbortSignal): Promise<Outcome> {
  try {
    return { history: await fetchHistory(range, signal) };
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === HTTP_NOT_FOUND) {
      return { unavailable: true };
    }
    return { error: describeHistoryError(cause) };
  }
}

export interface HistoryState {
  /** 推移。range を変えた直後は、読めるまで前の range の推移を残す。 */
  history: History | null;
  /** history が今の range のものでない (range を変えた後で、まだ読めていない) か。 */
  stale: boolean;
  /** 今の range の直近の読み取りの失敗。成功すると消える。 */
  error: string | null;
  loading: boolean;
  /** API が推移を出せる (記録先が設定されている) か。最初の応答までは null。 */
  available: boolean | null;
}

/** range の推移を、開いた時・range を変えた時・一定の間隔・タブが見えるようになった時に読み直す。タブが隠れている間は読まない。 */
export function useHistory(range: HistoryRange): HistoryState {
  const [loaded, setLoaded] = useState<{ range: HistoryRange; history: History } | null>(null);
  const [failed, setFailed] = useState<{ range: HistoryRange; error: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [available, setAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    // range を変えた後や画面を閉じた後に、前の読み取りの結果で表示を上書きしない。
    let current: AbortController | null = null;
    const load = async () => {
      const controller = new AbortController();
      current = controller;
      setLoading(true);
      const outcome = await readHistory(range, controller.signal);
      // 打ち切った読み取りの後は、次の range の読み取りが loading と表示を持つ。
      if (controller.signal.aborted) {
        return;
      }
      current = null;
      setLoading(false);
      // 推移を出せないと応答した後に、サーバーに記録先が設定されることがあるので、応答ごとに決め直す。
      setAvailable(!("unavailable" in outcome));
      if ("history" in outcome) {
        setLoaded({ range, history: outcome.history });
        setFailed(null);
      } else if ("error" in outcome) {
        setFailed({ range, error: outcome.error });
      }
    };
    const poll = () => {
      if (!document.hidden && current === null) {
        load();
      }
    };
    load();
    const timer = window.setInterval(poll, POLL_INTERVAL_MS);
    document.addEventListener("visibilitychange", poll);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
      current?.abort();
    };
  }, [range]);

  return {
    history: loaded?.history ?? null,
    stale: loaded !== null && loaded.range !== range,
    error: failed?.range === range ? failed.error : null,
    loading,
    available,
  };
}
