import { Spinner } from "@/components/Spinner";
import type { Choice } from "@/lib/terms";

interface Option<T extends string> extends Choice<T> {
  disabled?: boolean;
}

interface Props<T extends string> {
  label: string;
  /** 選べない理由や、値が運転に効く条件。操作の下に出す。 */
  hint?: string | null;
  /** この操作が失敗した理由。押した場所から見えるよう、操作の下に出す。 */
  error: string | null;
  choices: readonly Option<T>[];
  /** 本体が値を返さなかったときは null で、どれも選ばれていない表示にする。 */
  selected: T | null;
  /** 送っている最中の値。そのボタンに通信中の表示を出す。 */
  pending: string | null;
  /** ほかの操作を送っている間は true。選ばれている表示とフォーカスはそのままで、押しても送らない。 */
  busy: boolean;
  /** 今の運転状態では変えられないときは true。選ばれている値は強調せず、下線だけで示す。 */
  unavailable?: boolean;
  /** row は 1 行に等分して並べ、grid は折り返して並べる (選択肢が多いとき)。 */
  layout?: "row" | "grid";
  onSelect: (value: T) => void;
}

interface ButtonState {
  layout: "row" | "grid";
  busy: boolean;
  active: boolean;
  unavailable: boolean;
  unselectable: boolean;
}

function buttonClassOf({ layout, busy, active, unavailable, unselectable }: ButtonState): string {
  const base =
    "flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-lg px-1 py-1 text-center text-base leading-tight transition-colors [line-break:strict] focus-visible:outline-2 focus-visible:outline-sky-600 focus-visible:outline-offset-2";
  const cursor = busy ? "cursor-wait" : "disabled:cursor-not-allowed";
  const border =
    layout === "grid"
      ? "border border-slate-200 dark:border-slate-700"
      : "border border-transparent";
  const tone =
    active && !unavailable
      ? "border-sky-700 bg-sky-700 font-semibold text-white shadow-sm dark:border-sky-600 dark:bg-sky-700"
      : "bg-white text-slate-700 hover:enabled:not-aria-disabled:bg-sky-50 dark:bg-slate-900 dark:text-slate-200 dark:hover:enabled:not-aria-disabled:bg-slate-700";
  // 選べないボタンは薄くする。送信中に押せないだけのボタンは、操作のたびに画面全体がちらつくので薄くしない。
  // 変えられない項目の現在値は、読めるよう薄くせず、下線で示す。
  let mark = "";
  if (unselectable && !active) {
    mark = "opacity-40";
  } else if (active && unavailable) {
    mark = "underline decoration-2 underline-offset-4";
  }
  return [base, cursor, border, tone, mark].join(" ");
}

/**
 * 1 つを選ぶボタンの並び。選ばれているボタンを押しても送る。操作の後の読み取りに失敗すると、
 * 選ばれている表示が本体の状態と食い違うことがあり、そのボタンを押せないと本体を戻せない。
 */
export function SegmentedControl<T extends string>({
  label,
  hint = null,
  error,
  choices,
  selected,
  pending,
  busy,
  unavailable = false,
  layout = "row",
  onSelect,
}: Props<T>) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-2 font-semibold text-base text-slate-800 dark:text-slate-100">
        {label}
      </legend>
      <div
        className={
          layout === "grid"
            ? "grid grid-cols-[repeat(auto-fill,minmax(min(100%,8rem),1fr))] gap-2 sm:grid-cols-[repeat(auto-fill,minmax(min(100%,9rem),1fr))]"
            : "flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800"
        }
      >
        {choices.map((choice) => {
          const active = choice.value === selected;
          const unselectable = unavailable || choice.disabled === true;
          return (
            <button
              aria-pressed={active}
              className={buttonClassOf({ layout, busy, active, unavailable, unselectable })}
              // 送信中は disabled にしない。押したボタンからフォーカスが外れ、キーボードで操作を続けられなくなる。
              aria-disabled={busy || undefined}
              disabled={unselectable}
              key={choice.value}
              onClick={() => {
                if (!busy) {
                  onSelect(choice.value);
                }
              }}
              type="button"
            >
              {choice.value === pending && <Spinner />}
              {choice.label}
            </button>
          );
        })}
      </div>
      {hint !== null && <p className="text-slate-600 text-sm dark:text-slate-300">{hint}</p>}
      {error !== null && (
        <p className="text-red-700 text-sm dark:text-red-300" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
