# Daikin MCK706A API

[![CI](https://github.com/msageha/daikin-air-purifier-MCK706A-W/actions/workflows/ci.yaml/badge.svg?event=pull_request)](https://github.com/msageha/daikin-air-purifier-MCK706A-W/actions/workflows/ci.yaml)

ダイキンの加湿空気清浄機 **MCK706A-W** を、同じ LAN から HTTP で監視・操作する REST サーバーと、ブラウザで使う web UI です。
公式アプリが LAN 内で使う、仕様が公開されていない本体の API (`/dsiot/multireq`) を、扱いやすい JSON の API に変換します。クラウドは経由しません。

```mermaid
flowchart LR
    browser["ブラウザ (web UI)"] -- "HTTP /static/*・/api/*" --> server["このサーバー"]
    client["クライアント<br>(curl・Home Assistant など)"] -- "HTTP /api/*" --> server
    server -- "POST /dsiot/multireq" --> unit["MCK706A 本体"]
    prometheus["Prometheus (任意)"] -- "GET /api/metrics" --> server
    server -- "GET /api/v1/query_range (推移)" --> prometheus
```

| できること | 対象                                                                  |
| ---------- | --------------------------------------------------------------------- |
| 読み取り   | 温度・湿度、PM2.5 / ホコリ / ニオイのレベル、運転状態、お手入れサイン |
| 操作       | 電源、加湿の ON/OFF、コース、風量、湿度設定                           |
| 推移       | 温度・湿度・空気の汚れのグラフ (記録は Prometheus が持つ。任意)       |

## 起動

本体を Wi-Fi に接続し (公式アプリの初期設定で行う)、本体の IP アドレスをルーターの接続機器の一覧などで確かめておきます。
このリポジトリを clone し、そのディレクトリで、本体の URL を環境変数 `DAIKIN_HOST` に設定して起動します。

| 環境変数         | 必須 | 意味                                                                                                                                                               |
| ---------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DAIKIN_HOST`    | ○    | 本体の URL (例: `http://192.168.1.100`)                                                                                                                            |
| `PROMETHEUS_URL` |      | 推移を読む Prometheus の URL (例: `http://prometheus:9090`)。「[推移](#推移)」を参照                                                                               |
| `TIMEOUT`        |      | 本体と Prometheus への通信のタイムアウト秒数 (既定 `10`)                                                                                                           |
| `ALLOWED_HOSTS`  |      | IP アドレスと `localhost` のほかに受け付ける、このサーバーの URL のホスト名 (例: `daikin.local`)。`,` で区切り、port と scheme は付けない。「[注意](#注意)」を参照 |

[mise](https://mise.jdx.dev/) を使います。

```sh
mise trust     # 初回だけ。このディレクトリの mise.toml を信頼する
mise install   # ツールと Python・web UI の依存を入れ、git hooks を登録する
```

`DAIKIN_HOST` は、git 管理外の `mise.local.toml` に書くと `mise run` のタスクに渡ります (アプリは `.env` を読みません)。

```toml
[env]
DAIKIN_HOST = "http://192.168.1.100"
```

| 起動方法                          | コマンド                                     | アクセスできる範囲                            |
| --------------------------------- | -------------------------------------------- | --------------------------------------------- |
| ソースから (ソースの変更で再起動) | `mise run build-web` の後に `mise run dev`   | 起動したマシンだけ (`127.0.0.1`)              |
| Docker (Docker が必要)            | `mise run run-image` (image の build も行う) | LAN 内のほかの機器からも (ホストの port 8000) |

起動したら http://127.0.0.1:8000/ で web UI を開けます。状態は 10 秒ごとに、推移は 1 分ごとに読み直します。http://127.0.0.1:8000/docs (Swagger UI) では全 endpoint を試せます。

サーバーは本体への通信を 1 件ずつ順に送ります。この制御は 1 つのプロセスの中でしか効かないので、uvicorn の worker を増やしたり、1 台の本体に複数のサーバーをつないだりしないでください (上のどちらの起動方法も worker 1 つで動きます)。

## 使い方

### 状態を読む

```sh
curl http://127.0.0.1:8000/api/status
```

```json
{
  "power": true,
  "humidify": false,
  "course": "smart",
  "fan_speed": "quiet",
  "humidity_setting": null,
  "temperature_c": 23.0,
  "humidity_pct": 73,
  "pm25_level": 0,
  "dust_level": 0,
  "odor_level": 0,
  "pm25_raw": 659,
  "dust_raw": 624,
  "odor_raw": 1018,
  "water_supply_sign": false,
  "filter_drying": false,
  "deodorizing_filter_off_sign": false,
  "streamer_maintenance_sign": false,
  "error_code": "00-00",
  "settings": {
    "courses": { "purify": "smart", "humidify": "smart" },
    "fan_speeds": { "purify": "quiet", "humidify": "quiet" },
    "humidity_settings": {
      "manual": "standard",
      "auto_fan": "standard",
      "econo": "standard",
      "pollen": "standard",
      "circulator": "standard"
    }
  },
  "choices": {
    "courses": {
      "purify": [
        "smart",
        "manual",
        "auto_fan",
        "econo",
        "pollen",
        "circulator"
      ],
      "humidify": [
        "smart",
        "manual",
        "auto_fan",
        "econo",
        "pollen",
        "moist",
        "circulator"
      ]
    },
    "fan_speeds": {
      "purify": ["quiet", "low", "standard", "turbo"],
      "humidify": ["quiet", "low", "standard", "turbo"]
    },
    "humidity_settings": {
      "manual": ["low", "standard", "high"],
      "auto_fan": ["low", "standard", "high"],
      "econo": ["low", "standard", "high"],
      "pollen": ["low", "standard", "high"],
      "circulator": ["low", "standard", "high"]
    }
  }
}
```

| フィールド                             | 意味                                                                                               |
| -------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `power` / `humidify`                   | 運転中か / 加湿 + 空気清浄の運転か (`false` は空気清浄のみ)                                        |
| `course`                               | 今の運転のコース                                                                                   |
| `fan_speed`                            | 手動コース (`manual`) で使う風量の設定値。ほかのコースでは運転に効かない                           |
| `humidity_setting`                     | 加湿運転のコースに対する湿度設定 (空気清浄のみの運転中も返す)。本体が自動で決めるコースでは `null` |
| `temperature_c` / `humidity_pct`       | 室温 (℃) / 湿度 (%)                                                                                |
| `pm25_level` `dust_level` `odor_level` | 空気の汚れ。0〜5 の段階                                                                            |
| `pm25_raw` `dust_raw` `odor_raw`       | センサーの生の値 (単位は不明)                                                                      |
| `*_sign`                               | お手入れのサイン (タンクが空・脱臭フィルター外れ・ストリーマのお手入れ)                            |
| `filter_drying`                        | 加湿フィルターの乾燥運転中か                                                                       |
| `error_code`                           | エラーコード。`00-00` が正常                                                                       |
| `settings`                             | 書き込み先 (運転の側・コース) ごとの今のコース・風量・湿度設定 ([指定できる値](#指定できる値))     |
| `choices`                              | 本体が受け付けるコース・風量・湿度設定 ([指定できる値](#指定できる値))                             |

本体が値を返さなかったフィールドは `null` になります。

### 操作する

```sh
curl -X POST http://127.0.0.1:8000/api/power -H 'Content-Type: application/json' -d '{"on": true}'
curl -X POST http://127.0.0.1:8000/api/course -H 'Content-Type: application/json' -d '{"course": "pollen"}'
```

操作の要求がこのサーバーに届いた後に `/api/status` を読むと、操作の後の状態が返ります。操作の応答を待たずに (タイムアウトの後などに) 読んでも、操作が終わってから本体を読みます。書き込み先を指定して今の運転の側以外に書いた値は、`settings` で確かめます (「[指定できる値](#指定できる値)」)。

### 推移

このサーバーは推移を保存しません。`/api/metrics` が今のセンサー値を Prometheus の text format で返すので、Prometheus にそれを scrape させ、その Prometheus の URL を `PROMETHEUS_URL` に設定すると、`/api/history` と web UI がその記録から推移を読みます。`PROMETHEUS_URL` が無ければ `/api/history` は 404 を返し、web UI は推移を出しません (ほかの機能はそのまま使えます)。

```yaml
# Prometheus の scrape の設定の例
scrape_configs:
  - job_name: daikin
    scrape_interval: 1m
    metrics_path: /api/metrics
    static_configs:
      - targets: ["192.168.1.10:8000"] # このサーバー
```

| メトリクス                   | 内容                                 |
| ---------------------------- | ------------------------------------ |
| `daikin_temperature_celsius` | 室温 (℃)                             |
| `daikin_humidity_percent`    | 相対湿度 (%)                         |
| `daikin_pm25_level`          | PM2.5 の汚れレベル (0 = きれい 〜 5) |
| `daikin_dust_level`          | ホコリの汚れレベル (0 = きれい 〜 5) |
| `daikin_odor_level`          | ニオイの強さレベル (0 = なし 〜 5)   |

本体が値を返さなかったメトリクスは sample を出しません。本体に接続できないときは `/api/metrics` が 502 / 504 を返すので、その scrape は失敗します (Prometheus の `up` が 0 になる)。

`/api/history?range=24h` (`range` は `6h`・`24h`・`7d`・`30d`) は、各メトリクスの推移を 360 点前後で返します。各点は、その時刻までの点の間隔 (5 分未満なら 5 分) の平均です。点は間隔の倍数の UNIX 時刻に置くので、Prometheus の記録が同じなら、読み直しても過去の点は変わりません。期間の終わり (`end`) は、今より最大で間隔 1 つ分 (`6h` で 1 分・`24h` で 4 分・`7d` で 28 分・`30d` で 2 時間) 前になります。scrape の間隔は 5 分以下にしてください (長いと、短い期間の推移が途切れます)。推移はメトリクスを名前だけで探し、job やラベルを区別せずに 1 本にまとめます (同じ時刻に複数の値があれば大きい方)。同じ本体を job やラベルを変えて scrape し直しても記録がつながる一方、1 つの Prometheus で複数台を記録すると台を区別できません。遡れる期間は Prometheus の保持期間までです。

### Endpoint

| Method | Path                    | 内容                                                                              |
| ------ | ----------------------- | --------------------------------------------------------------------------------- |
| GET    | `/api/health`           | サーバーの状態と接続先 (本体には通信しない)                                       |
| GET    | `/api/info`             | 機器情報 (名前・MAC アドレス・ファームウェア・接続中の Wi-Fi 等)                  |
| GET    | `/api/status`           | 運転状態とセンサー値                                                              |
| GET    | `/api/metrics`          | センサー値 (Prometheus の text format)                                            |
| GET    | `/api/history`          | センサー値の推移 (`PROMETHEUS_URL` の Prometheus から読む)                        |
| POST   | `/api/power`            | 電源 (`{"on": true}`)                                                             |
| POST   | `/api/humidify`         | 加湿 + 空気清浄 / 空気清浄のみの切り替え (`{"on": true}` で加湿あり)              |
| POST   | `/api/course`           | コース (`{"course": "smart"}`。書き込み先の `humidify` を指定できる)              |
| POST   | `/api/fan-speed`        | 風量 (`{"fan_speed": "turbo"}`。書き込み先の `humidify` を指定できる)             |
| POST   | `/api/humidity-setting` | 湿度設定 (`{"humidity_setting": "standard"}`。書き込み先の `course` を指定できる) |
| GET    | `/api/tree`             | 運転とセンサーの全プロパティを復号した値 (調査用)                                 |
| POST   | `/api/read`             | 指定したアドレスの本体の応答を返す (調査用。結果コードは判定しない)               |
| POST   | `/api/write`            | 任意のプロパティを書き込む (調査用。`"confirm": true` が必須)                     |

### 指定できる値

MCK706A で使える値です。選べる値は本体が持ち、`/api/status` の `choices` が書き込み先ごとに返します。

| 項目               | 値                                                                | 条件                                                          |
| ------------------ | ----------------------------------------------------------------- | ------------------------------------------------------------- |
| `course`           | `smart` `manual` `auto_fan` `econo` `pollen` `moist` `circulator` | `moist` (のど・はだ) は加湿運転の側だけ                       |
| `fan_speed`        | `quiet` `low` `standard` `turbo`                                  | 運転に効くのはコースが `manual` のときだけ                    |
| `humidity_setting` | `low` `standard` `high`                                           | コースが `smart` / `moist` のときは本体が自動で決め、変更不可 |

書き込み先 (運転の側・コース) が受け付けない値を指定すると、本体に書き込まずに 409 を返します。

| `choices` のフィールド | 内容                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------ |
| `courses`              | 運転の側 (`purify`: 空気清浄のみ / `humidify`: 加湿) ごとに選べるコース              |
| `fan_speeds`           | 運転の側ごとに選べる風量                                                             |
| `humidity_settings`    | 湿度設定を持つコースごとに選べる湿度設定。ここに無いコースでは湿度設定を変えられない |

本体が対応範囲を返さなかったか読めない値は `null` です。空のリストは、選べる値が無いことが分かっている状態です。

本体は「空気清浄のみ」と「加湿」の運転ごとにコースと風量を持ち、片方を変えると数秒後にもう片方へ同じ値が入ります。湿度設定はコースごとに持ちます。コース・風量・湿度設定の書き込み先は、次の項目で指定できます。

| Endpoint                        | 書き込み先を指定する項目                                       | 省いたときの書き込み先         |
| ------------------------------- | -------------------------------------------------------------- | ------------------------------ |
| `/api/course`・`/api/fan-speed` | `humidify` (`true` で加湿運転の側、`false` で空気清浄のみの側) | 書き込む時点の運転の側         |
| `/api/humidity-setting`         | `course`                                                       | 書き込む時点の加湿運転のコース |

`/api/status` の `course`・`fan_speed`・`humidity_setting` は、今の運転の側のコース・風量と、加湿運転のコースの湿度設定です。書き込み先ごとの値は `settings` が `choices` と同じ形で返し、本体が返さなかった値は `null` です。本体が返した値を解釈できないとき、`course`・`fan_speed`・`humidity_setting` を決める値 (今の運転の側のコース・風量と、運転の側によらず加湿運転のコースとその湿度設定) なら `/api/status` は 502 を返し、それ以外の値 (今の運転の側でない側の風量、加湿運転中の空気清浄側のコース、加湿運転のコース以外の湿度設定) なら `settings` のその値だけを `null` にします。湿度設定のプロパティが無いコースは `humidity_settings` に含めません。

省くと、書き込む時点の本体の状態から書き込み先を決めます。`/api/status` で状態を読んでから書き込むまでに本体の状態が変わると (ほかの操作や、上の数秒の反映)、読んだ状態とは別の側やコースに書き込みます。読んだ状態に合わせて書き込むときは、書き込み先を指定してください。

```mermaid
sequenceDiagram
    participant C as クライアント
    participant U as 本体 (このサーバー経由)
    C->>U: /api/course {"course": "pollen"} (空気清浄のみの運転中)
    Note over U: 加湿運転のコースは数秒間、変更前のまま
    C->>U: /api/humidity-setting {"humidity_setting": "high"}
    Note over U: 変更前のコースに書き込まれるか、409 になる
    C->>U: /api/humidity-setting {"humidity_setting": "high", "course": "pollen"}
    Note over U: pollen の湿度設定に書き込まれる
```

### エラー

| Status | 原因                                                                                         | 対処                                                                              |
| ------ | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 400    | `Host` のホスト名が、IP アドレス・`localhost`・`ALLOWED_HOSTS` のどれでもない                | 「[注意](#注意)」に従って `ALLOWED_HOSTS` か reverse proxy を設定する             |
| 404    | (`/api/history`) `PROMETHEUS_URL` が設定されていない                                         | 「[推移](#推移)」の設定をする                                                     |
| 409    | 本体が対応していない値か、今の運転状態では選べない値                                         | 「指定できる値」の条件を確かめる                                                  |
| 422    | リクエストの形式の誤り (未知の値・未知の項目、`/api/write` の `confirm` の欠落など)          | `detail` の内容に従ってリクエストを直す                                           |
| 502    | 本体がエラーを返したか、応答を解釈できない (`detail` と、本体が返していれば結果コード `rsc`) | 操作は本体に反映されている場合があるので、`/api/status` か `/api/tree` で確かめる |
| 504    | 本体に接続できない (タイムアウト・接続拒否)                                                  | `DAIKIN_HOST` と、本体の電源・Wi-Fi を確かめる                                    |

`/api/history` の 502 / 504 は、本体ではなく Prometheus の失敗です (502 はエラーの応答か解釈できない応答、504 は接続できない)。`PROMETHEUS_URL` と Prometheus の状態を確かめてください。

`/api/write` は値の範囲を検査しません。本体は範囲外の値もそのまま保存し、このサーバーが解釈できない値が `course`・`fan_speed`・`humidity_setting` を決めるプロパティなどに入ると、以降の `/api/status` が 502 になります (それ以外のコース・風量・湿度設定は `settings` で `null` になります)。その場合は `/api/tree` で該当するプロパティを探し、対応する操作の endpoint か `/api/write` で正しい値に戻してください。本体の API とプロパティの対応は [docs/dsiot.md](docs/dsiot.md) にあります。

## 注意

- 認証はありません。本体と、Docker で起動したこのサーバーは、LAN 内の誰でも読み書きできます。LAN の外に公開するときは、認証を持つ reverse proxy を手前に置き、このサーバーの port には proxy からしか届かないようにしてください。web UI は `/static/` と `/api/` をホストの直下に置く前提なので、proxy ではパスを前置せずに (`/daikin/` などのサブパスの下ではなく) 公開してください。
- ホスト名が IP アドレス・`localhost`・`ALLOWED_HOSTS` のどれでもない URL への要求は 400 で断ります。DNS rebinding (攻撃者のドメインをこのサーバーの IP アドレスに向け、LAN 内のブラウザで開いた攻撃者のページから、このサーバーを同じ origin として操作する攻撃) を防ぐためです。名前 (`daikin.local` や、ほかのコンテナから見たコンテナ名等) で接続するなら、その名前を環境変数 `ALLOWED_HOSTS` に書きます。reverse proxy を置くときは、`Host` をブラウザが送ったまま転送し (nginx なら `proxy_set_header Host $http_host;`)、その公開名を書いてください。
- 動作を確かめたのは MCK706A (ファームウェア `3_15_0`) だけです。ファームウェアの更新で本体の API が変わる可能性があります。

## 開発

作業は main から切ったブランチで行い、PR で merge します。commit message は [Conventional Commits](https://www.conventionalcommits.org/) で書きます。ツール構成・CI・依存の更新・GitHub の設定は [docs/development.md](docs/development.md) にあります。

検査やテストは `mise run <task>` で実行します。タスクの一覧は末尾の「[タスク](#タスク)」にあります。

## 免責 / Disclaimer

本プロジェクトは**ダイキン非公式**で、ダイキン工業株式会社とは関係ありません。公開されていないローカル API をリバースエンジニアリングして利用しています。

- 自分が管理する機器にだけ使ってください。
- 本ソフトウェアは現状有姿 (AS IS) で提供し、いかなる保証もありません。

## 謝辞 / Acknowledgements

本体の API (`/dsiot/multireq`) の構造と温度・湿度の復号方法は、次の公開されたリバースエンジニアリングの成果を参考にしました。

- [Apoc182/local_daikin](https://github.com/Apoc182/local_daikin)
- [Chris971991/homeassistant-daikin-optimized](https://github.com/Chris971991/homeassistant-daikin-optimized)

空気清浄機のプロパティの意味と結果コードは、公式アプリを解析した次の資料を参照しました。

- [gpdl49/ha-daikin-india](https://github.com/gpdl49/ha-daikin-india) (`docs/api-spec.md`)
- [tthophan/daikin-smart-app](https://github.com/tthophan/daikin-smart-app) (`GPFCjConvertValue.smali`、`res/values/strings.xml`)

## License

Copyright (C) 2026 Mizuki Sango (msageha)

[AGPL-3.0-only](LICENSE) で公開しています。配布するときは、著作権表示 (Web UI の権利の表示を含む) を残し、受け取る人にソースコードを同じライセンスで提供する必要があります。改変版をネットワーク越しに使わせるときも、使う人にソースコードを同じように提供する必要があります。

## タスク

`mise run <task>` で実行します。

<!-- 次のタスク一覧は mise.toml のタスクの定義から mise run docs が生成する (commit 時の hook も実行する)。手で編集しない -->
<!-- dprint-ignore-start -->
<!-- mise-tasks -->
## `build-image`

- **Usage:** `build-image`

Docker イメージ daikin-mck706a-api:latest を build する

## `build-web`

- Depends: openapi-client

- **Usage:** `build-web`

web UI をビルドし、API が /static/ で配信する api/src/api/static に置く

## `check-image`

- Depends: build-image

- **Usage:** `check-image`

Docker イメージを build し、read-only・capability なしで起動して /api/health と web UI が応答するかを確かめる (CI の image job と同じ)。本体には接続しない

## `clean`

- **Usage:** `clean`

キャッシュと coverage の生成物を削除する

## `dev`

- **Usage:** `dev`

API の開発サーバーを http://127.0.0.1:8000 で起動する。ソースを変えると自動で再起動する

## `dev-web`

- Depends: openapi-client

- **Usage:** `dev-web`

web UI の開発サーバーを http://127.0.0.1:4321/static/ で起動する。/api への要求は mise run dev のサーバーへ送る

## `docs`

- **Usage:** `docs`

README.md のタスク一覧を mise.toml から生成し直す

## `format`

- **Usage:** `format`

API の Python のファイルを整形し、import を並べ替える

## `format-web`

- Depends: install-web

- **Usage:** `format-web`

web UI のファイルを整形し、import と CSS のプロパティを並べ替える

## `install-web`

- **Usage:** `install-web`

web UI の依存を web/pnpm-lock.yaml どおりに入れる。web UI のタスクが先に実行する

## `lint`

- **Usage:** `lint`

API の Python の lint と整形 (ruff)、モジュール間の依存の向き (import-linter)、型 (ty) を検査する

## `lint-web`

- Depends: openapi-client

- **Usage:** `lint-web`

web UI の型 (astro check)、lint と整形 (biome) を検査する

## `openapi-client`

- Depends: install-web

- **Usage:** `openapi-client`

API の OpenAPI から、web UI が API を呼ぶ関数と型 (web/src/api/generated.ts) を orval で生成する。web UI の検査・build・開発サーバーが先に実行する

## `pre-commit`

- **Usage:** `pre-commit`

全ファイルに pre-commit の hook を実行する (CI の prek job と同じ検査)

## `run-image`

- Depends: build-image

- **Usage:** `run-image`

Docker イメージを build し、root filesystem を read-only にして capability をすべて外した状態で port 8000 で起動する。環境変数 DAIKIN_HOST・PROMETHEUS_URL・TIMEOUT・ALLOWED_HOSTS をそのまま渡す

## `test`

- **Usage:** `test`

API のテストを並列に実行し、coverage を表示する。実機には接続しない
<!-- /mise-tasks -->
<!-- dprint-ignore-end -->
