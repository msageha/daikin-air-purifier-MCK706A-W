import { useState } from "react";

import type { ControlGroup, Controls } from "@/components/controls";
import { HistoryPanel } from "@/components/HistoryPanel";
import { PowerCard } from "@/components/PowerCard";
import { SettingsPanel } from "@/components/SettingsPanel";
import { Spinner } from "@/components/Spinner";
import { Notices, StatusPanel } from "@/components/StatusPanel";
import { useAirStatus } from "@/components/useAirStatus";
import { describeError } from "@/lib/terms";

const REFRESHING = "状態を読み直しています";

function ErrorMessage({ message }: { message: string }) {
  return (
    <p
      className="rounded-xl bg-red-100 px-4 py-3 text-red-900 text-sm dark:bg-red-950 dark:text-red-200"
      role="alert"
    >
      {message}
    </p>
  );
}

/** 初めて状態を読めるまでの間、カードの場所を確保しておく (読めた後にレイアウトがずれないように)。 */
function Placeholder() {
  return (
    <div aria-hidden="true" className="grid gap-4 motion-safe:animate-pulse lg:grid-cols-2">
      <div className="h-64 rounded-2xl bg-slate-200 dark:bg-slate-800" />
      <div className="h-64 rounded-2xl bg-slate-200 dark:bg-slate-800" />
    </div>
  );
}

function RefreshIcon() {
  return (
    <svg
      aria-hidden="true"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6" />
    </svg>
  );
}

export function Dashboard() {
  const { status, error, updatedAt, loading, refresh } = useAirStatus();
  const [pending, setPending] = useState<{ group: ControlGroup; value: string } | null>(null);
  const [actionError, setActionError] = useState<{ group: ControlGroup; message: string } | null>(
    null,
  );
  // 読み上げに伝える、利用者が始めた操作の進み具合と結果 (定期的な読み取りでは変えない)。
  const [announcement, setAnnouncement] = useState("");

  const controls: Controls = {
    busy: pending !== null,
    pendingOf: (group) => (pending?.group === group ? pending.value : null),
    errorOf: (group) => (actionError?.group === group ? actionError.message : null),
    // 操作が失敗しても、期限切れなどで本体に届いたかは分からないので、成否によらず状態を読み直してから次の操作を受け付ける。
    run: async (group, value, action) => {
      if (pending !== null) {
        return;
      }
      setPending({ group, value });
      setActionError(null);
      setAnnouncement("操作を送っています");
      let sent = true;
      try {
        await action();
      } catch (cause) {
        sent = false;
        setActionError({ group, message: describeError(cause, "write") });
      }
      const refreshed = await refresh();
      setPending(null);
      // 送れなかったときは、エラーの表示 (role="alert") が伝える。
      if (!sent) {
        setAnnouncement("");
      } else if (refreshed) {
        setAnnouncement("操作しました");
      } else {
        setAnnouncement("操作しましたが、状態を読み直せませんでした");
      }
    },
  };

  return (
    // viewport-fit=cover で画面の端まで描くので、ノッチやホームバーに重ならないよう safe area を余白に足す。
    <main
      aria-busy={(status === null && error === null) || undefined}
      className="mx-auto flex max-w-5xl flex-col gap-4 pt-[max(1.5rem,env(safe-area-inset-top))] pr-[max(0.75rem,env(safe-area-inset-right))] pb-[max(1.5rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] sm:pr-[max(1.5rem,env(safe-area-inset-right))] sm:pl-[max(1.5rem,env(safe-area-inset-left))]"
    >
      <header className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-bold text-2xl">空気清浄機</h1>
          <p className="text-slate-600 text-sm dark:text-slate-300">
            Daikin MCK706A
            {updatedAt !== null &&
              ` ・ ${updatedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} に更新`}
          </p>
        </div>
        <button
          aria-label="状態を読み直す"
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-white text-slate-600 shadow-sm hover:not-aria-disabled:bg-slate-100 aria-disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-sky-600 dark:bg-slate-900 dark:text-slate-300 dark:hover:not-aria-disabled:bg-slate-800"
          // 読み取り中は disabled にしない。フォーカスが外れ、キーボードで操作を続けられなくなる。
          aria-disabled={loading || controls.busy || undefined}
          onClick={async () => {
            if (!(loading || controls.busy)) {
              setAnnouncement(REFRESHING);
              const refreshed = await refresh();
              // 読み直しの途中で操作を送ると、読み上げは操作の進み具合に変わる。それを読み直しの結果で上書きしない。
              setAnnouncement((current) => {
                if (current !== REFRESHING) {
                  return current;
                }
                return refreshed ? "状態を読み直しました" : "状態を読み直せませんでした";
              });
            }
          }}
          type="button"
        >
          {loading ? <Spinner /> : <RefreshIcon />}
        </button>
      </header>
      <p className="sr-only" role="status">
        {announcement}
      </p>
      {error !== null && <ErrorMessage message={error} />}
      {status === null ? (
        error === null && <Placeholder />
      ) : (
        <>
          <Notices status={status} />
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <div className="flex flex-col gap-4">
              <PowerCard controls={controls} status={status} />
              <StatusPanel status={status} />
            </div>
            <SettingsPanel controls={controls} status={status} />
          </div>
        </>
      )}
      {/* 推移は本体ではなく記録先から読むので、本体の状態を読めなくても出す。 */}
      <HistoryPanel />
    </main>
  );
}
