import { useCallback, useEffect, useRef, useState } from "react";

import { fetchStatus } from "@/api/client";
import type { AirStatus } from "@/api/generated";
import { describeError } from "@/lib/terms";

/** 本体への通信は API が 1 件ずつ順に送るので、画面を開いている間の読み取りは控えめな間隔にする。 */
const POLL_INTERVAL_MS = 10_000;

export interface AirStatusState {
  status: AirStatus | null;
  /** 直近の読み取りの失敗。成功すると消える。失敗しても、前に読めた status は残す。 */
  error: string | null;
  updatedAt: Date | null;
  /** 読み取りの途中か。 */
  loading: boolean;
  /** 読み直す。読めたら true、失敗したか、より新しい読み取りに打ち切られたら false。 */
  refresh: () => Promise<boolean>;
}

/** 状態を、開いた時・一定の間隔・タブが見えるようになった時に読み直す。タブが隠れている間は読まない。 */
export function useAirStatus(): AirStatusState {
  const [status, setStatus] = useState<AirStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [loading, setLoading] = useState(false);
  const inFlight = useRef<AbortController | null>(null);

  // 操作の後の読み直しは、操作の前に始めた読み取りの結果で上書きされないよう、その読み取りを打ち切る。
  const refresh = useCallback(async () => {
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    setLoading(true);
    try {
      const next = await fetchStatus(controller.signal);
      setStatus(next);
      setError(null);
      setUpdatedAt(new Date());
      return true;
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(describeError(cause, "read"));
      }
      return false;
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    // 読み取りの途中なら読まない。操作の後の読み直しを打ち切ると、操作後の状態を読む前に操作を受け付けてしまう。
    const poll = () => {
      if (!document.hidden && inFlight.current === null) {
        refresh();
      }
    };
    poll();
    const timer = window.setInterval(poll, POLL_INTERVAL_MS);
    document.addEventListener("visibilitychange", poll);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
      inFlight.current?.abort();
    };
  }, [refresh]);

  return { status, error, updatedAt, loading, refresh };
}
