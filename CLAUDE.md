# CLAUDE.md

ダイキンの加湿空気清浄機 MCK706A-W を同じ LAN から操作する REST サーバー (FastAPI + pydantic、Python 3.14、uv) と、ブラウザで使う Web UI (`web/`)。
本体の非公開の API (`POST /dsiot/multireq`) を JSON の API に変換する。
使い方と endpoint は README.md、コードの構成・ツール・CI・依存の更新・リポジトリ設定は docs/development.md、本体の API とプロパティの対応は docs/dsiot.md を参照する。
API サーバーの Python のプロジェクト (`pyproject.toml`・`uv.lock`・`.python-version`・`src/`・`tests/`) は `api/` の下にある。以下でこれらと `.venv` を指すパスは `api/` からの相対パス。
Web UI (Astro + React、pnpm) は build した静的ファイルを API サーバーが `/static/` で配信する (`/` は `/static/` へ redirect する)。`/docs` の Swagger UI も、CDN からではなく、web の build が `static/swagger-ui/` に置く `swagger-ui-dist` のファイルを読む。
Python を扱う mise task (`dev`・`test`・`lint`・`format`・`clean`) は mise が `api/` を作業ディレクトリにして実行する。以下のコマンドはリポジトリのルートから実行する。

## セットアップと検証

- `mise trust` (新しい clone で 1 回) と `mise install`: ツールのインストール、`uv sync --locked --project api` (`.venv` の作成)、`pnpm --dir web install --frozen-lockfile` (`web/node_modules`)、git hooks (pre-commit / commit-msg / pre-push) の登録 (CI では行わない)。`.pre-commit-config.yaml` を変えたら `mise exec -- prek install` で hook を登録し直す。
- `mise run lint`: ファイルを書き換えない検査 (ruff check / ruff format --check / lint-imports / ty check)。1 つが失敗しても全部を回してから失敗を返す。
- `mise run format`: `api/` 全体の import の並べ替えと ruff format (ファイルを書き換える)。
- `mise run lint-web` / `mise run format-web`: Web UI の型検査 (astro check)・lint と整形の検査 (biome。info の診断も失敗にする) / 整形。`lint-web` (と `build-web`・`dev-web`) は先に `mise run openapi-client` で API の OpenAPI から API を呼ぶ関数と型 (`web/src/api/generated.ts`。追跡しない) を orval で生成し直すので、API の要求・応答の変更で Web UI が合わなくなると失敗する。
- `mise run build-web`: Web UI を build して `src/api/static/` (`.gitkeep` 以外は追跡しない) に置く。`mise run dev-web` は `/api` を `mise run dev` の API サーバーへ転送する開発サーバー。
- `mise run test`: coverage 付き pytest (xdist で並列)。テストは機能ごとの e2e で、worker ごとに API サーバーを subprocess で起動し、localhost の fake の空気清浄機と、推移のテストでは fake の Prometheus (どちらも `tests/harness.py`) につなぐ。実機には触れない。入力の全域で成り立つ契約は Hypothesis の property で書き、src の内部を直接 import・patch しない。
- `mise run pre-commit`: commit 時の hook (dprint・arbitre・zizmor・hadolint・typos・ruff の整形・lint・gitleaks 等) を全追跡ファイルに実行する (CI の `prek` job と同じ検査。commit-msg の commitlint と、zizmor・arbitre の online の検査は含まない)。整形の hook はファイルを書き換える。
- `mise run check-image`: Docker イメージを `daikin-mck706a-api:latest` として build し、ダミーの設定・read-only・capability なしで起動して `/api/health` と Web UI (HTML と、それが読む JS・CSS と、JS が `"./<name>.js"` で import するファイル) の応答と、HTML が別のサイトのページへの埋め込みを禁じるヘッダ (`frame-ancestors 'none'`) と毎回の検証を求めるヘッダ (`no-cache`)、`_astro/` のファイルが検証なしのキャッシュを許すヘッダ (`immutable`) を返すことを確かめる (CI の `image` job が amd64 / arm64 で同じ task を実行する)。image の build の入力 (`Dockerfile`・`.dockerignore`・`mise.toml`・`mise.lock`・`api/` の依存とソース・`web/`) か、この task を変えたら実行する。Docker を使えない環境では、その変更を含む commit で走った PR の `image` job の結果で確かめ、無ければ未検証と報告する。ランナーは distroless で shell が無いので、中は `docker run --rm --entrypoint python daikin-mck706a-api:latest -c '<code>'` で調べる。
- zizmor・arbitre の online の検査 (impostor-commit 等) は CI の `actions-lint` job が token 付きで行い、hook は offline の検査だけを行う。`.github/` を変えたら、`ZIZMOR_GITHUB_TOKEN=$(gh auth token) mise exec zizmor -- zizmor --persona auditor --strict-collection .` で CI と同じ範囲を確かめる。
- `mise run docs`: `mise.toml` の tasks を変更したあと README のタスク一覧を同期する。
- git hook: commit 時は整形の hook と lint、push 時は test が走る (対象のファイルが変わったときだけ)。main を checkout しているときの commit は `no-commit-to-branch` hook が止める。commit 時の hook がファイルを書き換えると、その commit は失敗する。書き換えた差分を見直し、stage し直してから commit し直す。

## 規約

- commit message は Conventional Commits (`type(scope): subject`)。commit-msg hook の commitlint (prek が `language: node` の隔離環境に入れ、規則は `.config/commitlint.config.mjs`) が検査し、CI の `pr-title / pr-title` が PR タイトルを同じ規則で検査する。
- python は ruff (format / lint)・ty・import-linter、Web UI (ts / tsx / astro / css) は biome と astro check、json / yaml / markdown / toml / Dockerfile は dprint で検査・整形する。手で整えず、`mise run format` (python)・`mise run format-web` (Web UI)・`mise run pre-commit` (全種類) に任せる。
- lint の指摘は原因を直し、設定 (規則・severity・hook の option) を緩めて通さない。直せない誤検知だけを、理由を添えて最小の範囲で除外する。
  - python: 該当行に規則名付きの `# noqa: <code>`・`# ty: ignore[<rule>]` (`# type: ignore` は無効)。
  - hadolint: `.hadolint.yaml` の `ignored` (Dockerfile 内の `# hadolint ignore=` は無効)。Dockerfile の `LABEL` を足すときは `.hadolint.yaml` の `label-schema` にも足す。
  - typos: `typos.toml`。
  - arbitre・zizmor: 指摘は workflow を直して解消し、直せない誤検知だけを理由を添えた ignore コメントか `.github/arbitre.yaml` で除外する。
- `src/` の下は `api` (FastAPI 層)・`metrics` (Prometheus のメトリクスの定義と、Prometheus から読む推移)・`daikin` (本体の API のクライアント)・`main.py`・`settings.py` をトップレベルの名前で import する (`src.` は付けない)。層の依存は `pyproject.toml` の `[tool.importlinter]` が検査する。`api` → `metrics` → `daikin` の向きにだけ依存し、`daikin`・`metrics` は `main`・`settings` を、`api` は `main` を import しない。fastapi・starlette は `api` (と検査の外の `main`)、requests は `daikin.client` と `metrics.client` だけが直接 import でき、`api`・`metrics`・`daikin` は pydantic_settings を import しない。`api`・`metrics`・`daikin` の直下にモジュールを足したら、`exhaustive = true` の契約の `layers` にも足す。
- `.gitignore` はホワイトリスト方式。新しいファイルを追跡するときは対応する `!` の行を追記する。
- ツールは `mise.toml` に exact version で pin し、変更したら `mise lock` で `mise.lock` を追従させる。`Dockerfile` は node・pnpm・uv を `mise.lock` から入れるので、版は `mise.toml` だけで決まる。Python の依存は `pyproject.toml` と `uv.lock` で固定し、`uv run --locked` で実行する。Python 本体の minor は `.python-version` で固定し、Renovate の対象外。
- Web UI の依存は `web/package.json` と `web/pnpm-lock.yaml` で固定し、`web/pnpm-workspace.yaml` の `minimumReleaseAge` で公開から 7 日未満の版を入れない。
- workflow の `uses:` は commit SHA で固定し、バージョンをコメントで併記する。
- コメント・ドキュメントは日本語で書き、技術用語・識別子は原語のまま使う。例外メッセージ・ログは英語。

## 設計上の制約

- 本体への通信は `src/api/service.py` の `DaikinService` がプロセス内の lock で 1 件ずつ直列化し、同時に来た同じ読み取りを 1 回にまとめる。uvicorn は worker 1 つで運用する。
- 認証は無く、LAN 内からの利用を前提にする。状態を変える endpoint は POST で JSON の本文を受け取る形にする。別のサイトのページが JSON の Content-Type で送る要求はブラウザが preflight で止め (このサーバーは CORS を許可しない)、preflight の要らない Content-Type の本文は FastAPI が JSON として解析せず 422 にするので、本文の無い POST や GET の endpoint は別のサイトから操作できてしまう。攻撃者のドメインをこのサーバーに向けて同じ origin にする DNS rebinding にはこれらが効かないので、`main.py` の middleware が、`Host` が IP アドレス・`localhost`・`ALLOWED_HOSTS` のどれでもない要求を 400 で断る。
- `daikin/`・`metrics/` は FastAPI 非依存のまま保つ。両者の例外から HTTP status への変換は `main.py` の exception handler で行う。
- 設定は `settings.py` (pydantic-settings) で環境変数から読み、`.env` は読まない。必須は `DAIKIN_HOST` だけで、手元では git 管理外の `mise.local.toml` の `[env]` に書く。
- 推移 (`/api/history`) は、このサーバーが `/api/metrics` で出したメトリクスを、それを scrape している Prometheus (`PROMETHEUS_URL`) から名前で読み戻す。メトリクスの名前と意味は `metrics/exposition.py` が決め、Prometheus 側の job・ラベル・exporter の設定には依存しない。`PROMETHEUS_URL` は任意で、未設定なら `/api/history` は 404 で、web UI は推移を出さない。推移をこのサーバーに保存しない。
- 実機の状態を変える操作 (`POST /api/power`・`/api/humidify`・`/api/course`・`/api/fan-speed`・`/api/humidity-setting`・`/api/write`) は指示があるときだけ送る。`/api/write` は値の範囲を検査せず、範囲外の値を書くと、`/api/status` が解釈するプロパティなら以降の `/api/status` が 502 になる。
