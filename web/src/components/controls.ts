/** 操作の種類。送っている最中の操作のボタンに通信中の表示を出すために、どの操作かを区別する。 */
export type ControlGroup = "power" | "humidify" | "course" | "fanSpeed" | "humiditySetting";

/** 操作の部品が共有する、操作の送り方と送信中の状態。 */
export interface Controls {
  /** 操作を送って状態を読み直すまでの間は true で、ほかの操作を受け付けない。 */
  busy: boolean;
  /** その種類の操作で送っている最中の値。送っていなければ null。 */
  pendingOf: (group: ControlGroup) => string | null;
  /** その種類の直近の操作が失敗した理由。押した設定の近くに出す。失敗していなければ null。 */
  errorOf: (group: ControlGroup) => string | null;
  run: (group: ControlGroup, value: string, action: () => Promise<void>) => void;
}
