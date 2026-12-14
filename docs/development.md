# 開発環境と運用

このリポジトリを変更する人向けに、コードの構成、使っているツール、依存の更新、CI、GitHub の設定をまとめます。

## コードの構成

API サーバー (Python) は `api/` の下に、web UI は `web/` の下にあります。mise のタスクは、`api/` を扱うものに名前だけ、`web/` を扱うものに `-web` を付けています (`lint`・`lint-web` など)。`api/src/` の下のモジュールは `from daikin import ...` のようにトップレベルの名前で import します (`src.` は付けません)。パッケージとしてはビルドしません。

```
api/
  pyproject.toml   依存とツール (ruff・ty・import-linter・pytest・coverage) の設定
  uv.lock
  .python-version
  src/
    daikin/      本体の API のクライアント (FastAPI に依存しない)
      protocol.py  multireq の本文の組み立て、16 進のデコーダ、PropertyTree
      models.py    Course などの enum と、DeviceInfo / AirStatus などの応答モデル
      client.py    DaikinClient (通信、MCK706A のアドレス・プロパティパス・値の変換)
      exceptions.py
    api/         FastAPI 層
      routes.py    endpoint
      schemas.py   request モデル
      service.py   本体への通信を 1 件ずつ順に実行し、同時に来た同じ読み取りを 1 回にまとめる
      web.py       web UI のビルド結果 (static/) の配信
    settings.py  環境変数の読み込み
    main.py      FastAPI アプリ、セキュリティヘッダの middleware、例外から HTTP status への対応
  tests/         機能ごとの e2e テスト (API サーバーを起動し、fake の空気清浄機につなぐ)
web/             web UI (Astro + React + Tailwind CSS)。静的ファイルにビルドする
  src/
    api/client.ts  API の呼び出し。呼ぶ関数と型は API の OpenAPI から生成する (src/api/generated.ts)
    components/    画面の部品
    lib/terms.ts   コース・風量などの表示名と並び順、エラーの文 (選べる値は API の choices が決める)
    pages/         ページ
```

```mermaid
flowchart TB
    main[main.py] --> api
    main --> daikin
    main --> settings[settings.py]
    subgraph api [api]
        routes --> schemas & service
        web
    end
    subgraph daikin [daikin]
        client --> protocol & models
        protocol & models --> exceptions
    end
    api --> daikin
```

`api` から `daikin` への向きと各パッケージの中の層の向き (上の層は間の層を飛ばして下の層を import してもよい)、`daikin` が `main`・`settings` を、`api` が `main` を import しないこと、fastapi・starlette を直接 import できるのは `api`、requests は `daikin.client` だけで、`api`・`daikin` が pydantic_settings を import しないことは、`mise run lint` が `api/pyproject.toml` の `[tool.importlinter]` に従って検査します。`main.py` と `settings.py` 自身の import は検査されません。`api`・`daikin` の直下にモジュールを足したら、`[tool.importlinter]` の `exhaustive = true` の契約の `layers` にも足します (足さないと検査が失敗する)。

### web UI

web UI は静的ファイルにビルドし、API と同じサーバーが `/static/` で配信します (`/` は `/static/` へ移る)。ビルド結果は git で追跡せず、次の 2 つが `api/src/api/static/` に置きます。

| ビルドする場所 | 方法                                                                                 |
| -------------- | ------------------------------------------------------------------------------------ |
| 手元           | `mise run build-web` (`mise run dev` で配信する前に実行する)                         |
| Docker         | `Dockerfile` の `web` stage でビルドし、image の `/app/src/api/static/` に COPY する |

画面を変えながら確かめるときは、`mise run dev` と `mise run dev-web` を並べて起動し、http://127.0.0.1:4321/static/ を開きます。`dev-web` はソースの変更を即座に反映し、`/api` への要求を `dev` のサーバーへ送ります。

web が API を呼ぶ関数と型 (`web/src/api/generated.ts`。追跡しない) は、`mise run openapi-client` が API の OpenAPI から [orval](https://orval.dev/) で生成します。期限・中断と失敗の応答の扱いは、生成した関数が使う `web/src/api/fetcher.ts` にあります。`mise run lint-web`・`build-web`・`dev-web` が先に生成し直すので、API の応答や要求の形を変えると、合わなくなった web のコードを型検査が検出します。Docker の build も、`builder` stage が出した OpenAPI から同じ設定 (`web/orval.config.ts`) で生成します。

### Docker イメージ

| 項目           | 内容                                                                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| ランナー       | `gcr.io/distroless/cc-debian13:nonroot` (shell とパッケージマネージャが無い)                                                                |
| Python         | distroless に Python 3.14 のイメージが無いので、ビルダで uv が配布する Python を入れ、使わないファイル (tcl/tk・pip・ヘッダ等) を除いて写す |
| 中身           | その Python と依存を入れた `.venv`、`api/src` のソース、build した web UI                                                                   |
| 実行ユーザー   | UID 65532 (非 root)                                                                                                                         |
| ベースイメージ | tag と digest で固定する (Renovate が更新する)                                                                                              |

root filesystem を read-only にし、capability をすべて外しても動きます。`mise run run-image` はその設定で起動します。

| `docker run`                       | docker compose                           |
| ---------------------------------- | ---------------------------------------- |
| `--read-only`                      | `read_only: true`                        |
| `--cap-drop ALL`                   | `cap_drop: [ALL]`                        |
| `--security-opt no-new-privileges` | `security_opt: [no-new-privileges:true]` |

shell が無いので、`docker exec <container> sh` で入れず、shell を前提にしたコマンド (compose の healthcheck の `CMD-SHELL`、`command` の中のパイプや変数展開等) も動きません。
中を調べるときは `docker run --rm --entrypoint python daikin-mck706a-api:latest -c '<code>'` で起動します。

## ツール

ツールの版は `mise.toml` と `mise.lock` で、Python の依存 (ruff・ty・import-linter を含む) の版は `api/uv.lock` で、web の依存の版は `web/pnpm-lock.yaml` で、commitlint の依存の版は `tools/commitlint/pnpm-lock.yaml` で固定しています。CI も同じ版を使います。

| ツール                                                         | 用途                                                                  |
| -------------------------------------------------------------- | --------------------------------------------------------------------- |
| uv                                                             | Python 本体 (`api/.python-version`) と依存の管理                      |
| ruff / ty / import-linter                                      | lint と整形 / 型検査 / 層の依存の検査 (`mise run lint`)               |
| pytest (xdist・Hypothesis)                                     | テスト (`mise run test`)                                              |
| Node.js / pnpm                                                 | web UI のビルドと依存の管理                                           |
| astro check / [Biome](https://biomejs.dev/)                    | web UI の型検査 / lint と整形 (`mise run lint-web`)                   |
| [prek](https://github.com/j178/prek)                           | git hooks の実行 (`.pre-commit-config.yaml`)                          |
| [dprint](https://dprint.dev/)                                  | json / yaml / markdown / toml / Dockerfile の整形                     |
| [jactionlint](https://github.com/jdx/jactionlint) + shellcheck | workflow の検査                                                       |
| [zizmor](https://docs.zizmor.sh/)                              | workflow と `.pre-commit-config.yaml` のセキュリティ監査              |
| [hadolint](https://github.com/hadolint/hadolint)               | Dockerfile の検査                                                     |
| [typos](https://github.com/crate-ci/typos)                     | 英単語の typo 検査 (綴りは米国英語)                                   |
| [gitleaks](https://github.com/gitleaks/gitleaks)               | secret の検出                                                         |
| [commitlint](https://commitlint.js.org/)                       | commit message の Conventional Commits の検査 (`mise run commitlint`) |

### 検査の除外

lint の指摘は原因を直します。直せない誤検知だけを、理由を添えて次の場所で除外します。

| ツール              | 除外の書き方                                                                      |
| ------------------- | --------------------------------------------------------------------------------- |
| ruff / ty           | 規則名付きの `# noqa: <code>`・`# ty: ignore[<rule>]`                             |
| Biome               | `web/biome.jsonc` で規則を外す (理由をコメントに書く)                             |
| hadolint            | `.hadolint.yaml` の `ignored` (Dockerfile 内の `# hadolint ignore=` は拒否される) |
| typos               | `typos.toml`                                                                      |
| jactionlint・zizmor | 除外できない。指摘されたファイルを直す                                            |

Dockerfile に `LABEL` を足すときは、`.hadolint.yaml` の `label-schema` にも足します (schema に無い label は拒否される)。

### git hooks

`mise install` が `prek install` で hook を登録します。`.pre-commit-config.yaml` を変えたら `mise exec -- prek install` で登録し直します。

| タイミング              | 実行するもの                                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| commit                  | commit するファイルの整形 (ruff・Biome・dprint)、README のタスク一覧の同期、`mise run lint`・`mise run lint-web`、gitleaks など |
| commit message          | commitlint (Conventional Commits の検査)                                                                                        |
| push                    | ファイルを書き換えない検査 (`mise run lint`・`mise run lint-web`・jactionlint・typos など) と `mise run test`                   |
| main への commit・merge | `no-commit-to-branch` が止める                                                                                                  |

commit 時の hook がファイルを書き換えると commit は失敗します。差分を確かめて stage し直し、commit し直します。push 時の hook は push する commit ではなく作業ツリーを検査するので、最終的な判定は PR の CI が行います。

zizmor の online audit (impostor-commit など) は GitHub の token があるときだけ走ります。ローカルで CI と同じ範囲を監査するには次を実行します。

```sh
ZIZMOR_GITHUB_TOKEN=$(gh auth token) mise run zizmor
```

### その他の決まり

- テストは HTTP の API から確かめ、`api/src` の内部を直接 import・patch しません。入力の全域で成り立つ契約は Hypothesis の property で書きます。
- コメントと文書は日本語で書き、技術用語と識別子は原語のまま書きます。
- `.gitignore` はホワイトリスト方式です。新しいファイルを追跡するときは、対応する `!` の行を足します。
- Python の依存は `https://pypi.flatt.tech/simple/` から取得します (`api/pyproject.toml` の `[[tool.uv.index]]`)。`UV_DEFAULT_INDEX`・`UV_INDEX`・`UV_EXTRA_INDEX_URL` などで別の index を指定すると `api/uv.lock` と食い違うので、設定しないでください。

## 依存の更新

Renovate (`renovate.json`) が、Python の依存と `api/uv.lock`、web の依存と `web/pnpm-lock.yaml`、`mise.toml` のツールと `mise.lock` (Docker の build も node・pnpm・uv を `mise.lock` から入れる)、`Dockerfile` のベースイメージ、`tools/commitlint` の依存と lockfile、workflow の `uses:` の commit SHA と runner と CI の mise 本体の版 (`ci.yaml` の `MISE_VERSION`。`Dockerfile` の `jdxcode/mise` の image と同じ版にする)、`dprint.json` の plugin を更新します。

更新 PR は月曜の朝 (Asia/Tokyo) に作られます。Renovate は CI の結果を PR を作った回より後の実行で確かめて merge するので、自動で merge する PR はこの時間帯の外でも更新・merge し、人がレビューする PR への追加の更新はこの時間帯にだけ行います (脆弱性の alert による更新は、曜日と 7 日の猶予を待たずに作られ、種類によらず人がレビューして merge します)。

| 更新の種類                                                                                            | PR                                                 | merge                            |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------- |
| minor / patch (node・pnpm と Docker Hub のイメージを含み、下の行を除く)                               | 1 つの PR にまとめる                               | 公開から 7 日後、CI が通れば自動 |
| 版の変わらない digest・pin と、GCR のベースイメージ・workflow の action・jactionlint の minor / patch | 別の 1 つの PR にまとめる                          | 人がレビューして merge           |
| major                                                                                                 | 個別の PR (同じ monorepo のパッケージは 1 つの PR) | 人がレビューして merge           |
| `api/uv.lock` と、web と `tools/commitlint` の `pnpm-lock.yaml` の再解決 (lock file maintenance)      | 別の PR                                            | CI が通れば自動                  |

- 版の変わらない digest の更新は、tag を別の commit や image に付け替えたときに起きます。乗っ取られた action やイメージの公開でもこの形になるので、自動では merge しません。
- GCR のベースイメージ (distroless) は Renovate が公開日時を取得できず、7 日の猶予を置けないので、自動では merge しません。
- workflow の action と mise の aqua backend のツール (jactionlint) は、Renovate が GitHub の tag で版を判定し、release も annotated tag も無い tag では tag が指す commit の日時を公開日時とみなします。古い commit に後から付けた tag は 7 日の猶予を満たしたとみなされるので、版の更新も自動では merge しません。

手で変えるときは、次のファイルを同じ commit で揃えます。

| 変えるもの                                   | 一緒に変えるもの                                                                |
| -------------------------------------------- | ------------------------------------------------------------------------------- |
| `mise.toml` の `[tools]`                     | `mise lock` で更新した `mise.lock` (古いか無いと、CI のツールの導入が失敗する)  |
| 実行する Python の minor (Renovate の対象外) | `api/.python-version` (手元・CI・Docker の build の uv が読む)                  |
| 対応する Python の下限                       | `api/pyproject.toml` の `requires-python`                                       |
| mise 本体の版                                | `Dockerfile` の `jdxcode/mise` の tag と digest と、`ci.yaml` の `MISE_VERSION` |
| `ci.yaml` の runner の版                     | `ci.yaml` の全 job の runner (x64 と `-arm`)                                    |

## CI

`.github/workflows/ci.yaml` は PR ごとに次の job を並列に実行します。main への push では実行しません (main は PR でしか変更できないため)。

| Job                              | 内容                                                                                                                                                            |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prek`                           | `mise run pre-commit` (pre-commit の hook を全ファイルに実行)、online audit を含む zizmor、commitlint の依存と設定の確認 (`mise run commitlint --print-config`) |
| `gitleaks`                       | commit の履歴全体の secret の検出                                                                                                                               |
| `verify`                         | `mise run test`                                                                                                                                                 |
| `image (amd64)`・`image (arm64)` | `mise run check-image` (image を build し、read-only・capability なしで起動して `/api/health` と web UI の応答を確かめる)                                       |

CI は mise を `MISE_LOCKED=1` で動かすので、mise がツールを入れるとき、runner のプラットフォームの URL と checksum が `mise.lock` に無ければ (`mise.lock` を消した場合も含めて) 失敗します。CI が使う mise 本体の版は、`ci.yaml` の `env` の `MISE_VERSION` で固定し、各 job の `jdx/mise-action` の `version` に渡します (`Dockerfile` の `jdxcode/mise` の image と同じ版にする。Renovate が揃えて更新する)。

## GitHub リポジトリ設定

ファイルで管理できない設定です。リポジトリの管理者が最初に一度だけ実行します (ruleset の `POST` は新規作成なので、既存の ruleset を変えるときは GitHub の画面か ruleset の ID を指定した `PUT` で行う)。required status check には `ci.yaml` の job の `name` を書きます。

```sh
REPO=msageha/daikin-air-purifier-MCK706A-W

# merge 方式: squash のみ / squash タイトルは COMMIT_OR_PR_TITLE /
# merge 後にブランチ自動削除 / GitHub の auto-merge は使わない (Renovate が自分で merge する) / wiki off
gh api -X PATCH "repos/$REPO" --input - <<'JSON'
{
  "allow_merge_commit": false,
  "allow_rebase_merge": false,
  "allow_squash_merge": true,
  "squash_merge_commit_title": "COMMIT_OR_PR_TITLE",
  "squash_merge_commit_message": "COMMIT_MESSAGES",
  "delete_branch_on_merge": true,
  "allow_auto_merge": false,
  "has_wiki": false
}
JSON

# main を PR 必須・CI green 必須 (base の最新を取り込んだ状態で)・会話の解決必須・squash merge 限定・force push / 削除禁止・linear history にする
gh api -X POST "repos/$REPO/rulesets" --input - <<'JSON'
{
  "name": "Protect main",
  "target": "branch",
  "enforcement": "active",
  "bypass_actors": [],
  "conditions": {"ref_name": {"include": ["refs/heads/main"], "exclude": []}},
  "rules": [
    {"type": "deletion"},
    {"type": "non_fast_forward"},
    {"type": "required_linear_history"},
    {"type": "pull_request", "parameters": {
      "required_approving_review_count": 0,
      "dismiss_stale_reviews_on_push": false,
      "require_code_owner_review": false,
      "require_last_push_approval": false,
      "required_review_thread_resolution": true,
      "allowed_merge_methods": ["squash"]
    }},
    {"type": "required_status_checks", "parameters": {
      "do_not_enforce_on_create": false,
      "strict_required_status_checks_policy": true,
      "required_status_checks": [
        {"context": "prek", "integration_id": 15368},
        {"context": "gitleaks", "integration_id": 15368},
        {"context": "verify", "integration_id": 15368},
        {"context": "image (amd64)", "integration_id": 15368},
        {"context": "image (arm64)", "integration_id": 15368}
      ]
    }}
  ]
}
JSON

# secret scanning と push protection を有効にする。non-provider patterns は、個人の public リポジトリでは API が 200 を返しても有効にならない
gh api -X PATCH "repos/$REPO" --input - <<'JSON'
{
  "security_and_analysis": {
    "secret_scanning": {"status": "enabled"},
    "secret_scanning_push_protection": {"status": "enabled"}
  }
}
JSON

# Actions: GitHub 公式・verified creator と jdx/mise-action だけを許可し、SHA pin を必須にする
gh api -X PUT "repos/$REPO/actions/permissions" --input - <<'JSON'
{"enabled": true, "allowed_actions": "selected", "sha_pinning_required": true}
JSON
gh api -X PUT "repos/$REPO/actions/permissions/selected-actions" --input - <<'JSON'
{"github_owned_allowed": true, "verified_allowed": true, "patterns_allowed": ["jdx/mise-action@*"]}
JSON

# Dependabot: 脆弱性の alert だけを有効にする (更新の PR は Renovate が作るので security updates は使わない)
gh api -X PUT "repos/$REPO/vulnerability-alerts"
gh api -X DELETE "repos/$REPO/automated-security-fixes"
```
