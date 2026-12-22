# 無為の自由（Freedom of Inaction）

共有の3D仮想都市と、個人専用の開発空間を核にした共同開発サービスです。
このリポジトリには **第1段階（アカウント・データベース・権限・セキュリティ）** と
**第2段階（共有3D都市・施設・アバター・PC／スマホ移動・昼夜同期）** の実装が入っています。

全体の設計（アーキテクチャ・DB構造・セキュリティ・10段階の開発計画）は `docs/design.html` にまとめています。

## いま動くもの

### 第1段階: アカウント・権限・セキュリティ

- メールアドレスとパスワードでの登録・ログイン・ログアウト（Argon2id でパスワードを保存）
- OAuth ログインの実装（Google / GitHub / Discord / Apple）。※各社の設定を入れたあとに使えます。この環境では実際の事業者でのログイン確認はまだしていません。
- プロフィールの表示・更新と、公開範囲（全員・フレンド・自分のみ）のサーバー側での制御
- フレンド申請・承認・解除、ブロック（ブロックした相手からは見えなくなる）
- 通知、監査ログ、ログイン失敗の抑制、CSRF 対策、レート制限
- 上の操作をする最小限の画面（`/` で開けます）

### 第2段階: 共有3D都市・施設・アバター・移動

- **1つの共有3D都市**（Three.js）: 石の舗装、十字路、緑地と水辺の中央広場（噴水・ベンチ・街路樹・街灯）、遠景のビル群。
- **5つの施設**: ショッピングモール、開発センター、中央広場、学習センター、運営本部。
  - 施設には**自動ドア**（近づくと開く）があり、入口をくぐると施設ごとに別の**内装シーン**へ切り替わります。
  - 内装は施設ごとに色・素材・間取り・家具が異なります（モールは4店舗それぞれ別デザイン）。
  - 入口わき・中央広場の案内板・館内のエレベーターから**ワープメニュー**（施設へ移動／館内移動／外へ）を開けます。
  - 各内装に**エレベーター**と**階段**（歩いて2階デッキ・ギャラリー・読書スペースへ上がれます）。
- **アバター**: 髪型・服装・色・小物の組み合わせ。アカウント設定画面（`/`）で変更できます。
  全員が最初から使える無料パーツのほか、有料パーツはカタログに表示されます（購入は第9段階）。
  ほかの人には名前とアバターが表示され、距離に応じて詳細→簡易→ラベルの間引きに切り替わります。
- **操作**:
  - PC: `WASD` 移動、マウス（クリックでポインターロック・ドラッグ也可）視点、`Space` ジャンプ、`Shift` 走る、`E` インタラクト、`V` 視点切替（三人称・一人称）、`M` ワープメニュー、矢印キー視点。
  - スマホ/タブレット（タッチ環境または `?touch`）: 左の移動スティック、右側ドラッグで視点、ボタンで「視点」「走る」「ジャンプ」「操作」、右上「ワープメニュー」。
- **昼夜の同期**: サーバー時刻から決まり、1時間ごとに昼と夕方を交互に切り替わります（全員同じ空・光・窓の灯り）。
  接続時に状態を受け取り、切り替わり時に通知を受けて、クライアント側で色をなめらかに繋ぎます。
- **リアルタイム同期（WebSocket）**:
  - 同じエリア・同じ部屋（シャード）の表示範囲の人だけに位置を配信。位置はまとめて送り、動いた人だけ差分で送ります（静止している人には送りません）。
  - エリアの人数が上限を超えると自動で別の部屋（シャード）に分かれます（例: 都市40人、モール24人、運営本部12人）。
  - **公開範囲とブロックをサーバー側で反映**: 現在地・オンラインは各自の公開範囲（全員・フレンド・自分のみ）に従い、ブロックした相手とは互いに見えません。
    ※新規ユーザーの公開範囲の初期値は「フレンド」です。「全員」にすると、同じ場所のまだフレンドでない人にも見えます。
  - 全体の同時接続人数とエリアごとの上限、位置メッセージの回数制限・移動速度の検証で負荷と不正移動を抑えます。
  - **NPC** を少数配置（都市3体・モール1体）。名前の末尾に「・NPC」が付き、実ユーザーと区別できます。

## まだ動かないもの（第3段階以降）

都市内のテキストチャット（フレンド間のみ）・通話・画面共有、フレンドとの合流（許可制）、
プロジェクト募集・チーム管理、個人専用開発空間、提出・検査・統合、リーダー管理画面、
制作依頼・報酬・ショッピングモールでの購入・ポイント、外部進捗ページ、季節イベントの運営操作
（テーブルと環境への反映は用意済みですが、開催・装飾の管理画面は未実装）。
メール送信（確認メール）とパスワード再設定もまだです。

## フォルダ構成

```
api/              サーバー本体（Node.js + TypeScript + Fastify）
  src/city/       都市の論理レイアウト・昼夜の計算・WebSocket の配信（hub）
  src/routes/     REST API（認証・プロフィール・フレンド・world・avatar）
  test/           自動テスト（第1段階10件・第2段階22件）
  .env.example    設定ファイルの見本
db/migrations/    PostgreSQL のテーブル定義（001=第1段階, 002=第2段階）
web/              画面（HTML / CSS / JavaScript。ビルド不要の ES モジュール）
  index.html      アカウント設定（プロフィール・アバター・フレンド）
  city.html       共有3D都市（Three.js）
  city/           3D都市のクライアント（main / world-build / avatar-model / physics / env / input / net）
  vendor/         Three.js r188（MIT）を同梱。/vendor/three.module.js を importmap で読み込みます
docs/design.html  全体設計書
```

※ 設計書では Web を「React + Three.js + Vite」としていますが、いまはビルド不要で起動できる
素の ES モジュール + 同梱 Three.js で実装しています。React / Vite への移行は今後の課題です。

## 必要なもの

- Node.js 22 以上
- PostgreSQL 16
- 3D都市を見るには WebGL に対応したブラウザ

## 動かし方（はじめての人向け）

### 1. データベースを作る

PostgreSQL に `freedom` という名前のデータベースを作ります（例: ローカルの PostgreSQL を使う場合）。

```bash
psql -U postgres -c "CREATE DATABASE freedom;"
```

### 2. 設定ファイルを作る

```bash
cd api
cp .env.example .env
```

`api/.env` を開き、次の2つは必ず自分の環境に合わせて変えてください。

- `DATABASE_URL` — PostgreSQL の接続先（例: `postgres://postgres:postgres@127.0.0.1:5432/freedom`）
- `SESSION_SECRET` — 32 バイト以上のランダムな文字列（例: `openssl rand -hex 32`）

ローカルで `http://localhost:3000` を開く場合、`APP_ORIGIN=http://localhost:3000`・`COOKIE_SECURE=false` のままにします。
本番（HTTPS）では `COOKIE_SECURE=true` にしてください。

### 3. 必要なパッケージを入れて、テーブルを作る

```bash
npm install
npm run db:migrate
```

`npm run db:migrate` は未適用のマイグレーション（`001_init.sql`・`002_city.sql`）だけを順に適用します。

### 4. サーバーを起動する

```bash
npm start
```

ブラウザで `http://localhost:3000` を開くと、登録・ログインの画面が出ます。
ログイン後、アカウント設定の「共有3D都市」から **「3D都市に入る」**（`/city.html`）を押すと3D都市に入れます。
スマホでは同じURLを開き、タッチ操作のスティックとボタンで歩けます。

### 5. テストを実行する（任意）

テスト用のデータベースを別に作っておくと安全です。

```bash
createdb freedom_test
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/freedom_test npm test
```

自動テストは32件（4ファイル）で、ファイルは順番に実行されます（`api/vitest.config.ts`）。

- 第1段階（10件）: 登録→ログイン→フレンド申請→承認→ブロック、公開範囲「自分のみ」の保護、CSRF、ログイン失敗の抑制、監査ログなど
- 第2段階 API・WebSocket（10件）: 施設・内装レイアウト、昼夜の1時間ごとの交替、アバターの検証と着せ替え、
  入場・移動・差分配信・不正移動の拒否、内装エリアの分離、公開範囲（全員・フレンド・自分）とブロックの反映、シャード分割、昼夜切替の全員配信、送信回数制限
- 第2段階 クライアント計算（9件）: 移動・当たり判定・境界・ジャンプ・階段の高さ・角度補間、昼夜の色の補間
- 第2段階 3D組み立て（3件）: 都市の外観・4施設の内装・64通りのアバター組み合わせの生成と LOD 切替

## API の一覧

### 第1段階

| メソッド | パス | 内容 |
| --- | --- | --- |
| GET | `/api/v1/health` | サーバーと DB の状態 |
| GET | `/api/v1/auth/csrf` | CSRF トークンを受け取る |
| POST | `/api/v1/auth/register` | メールとパスワードで登録 |
| POST | `/api/v1/auth/login` | ログイン |
| POST | `/api/v1/auth/logout` | ログアウト |
| GET | `/api/v1/auth/session` | ログイン中のユーザー |
| GET | `/api/v1/auth/oauth-providers` | OAuth の設定状況 |
| GET | `/api/v1/auth/oauth/:provider/start` | OAuth ログイン開始（google / github / discord / apple） |
| GET/POST | `/api/v1/auth/oauth/:provider/callback` | OAuth の戻り先 |
| GET | `/api/v1/me` | 自分の情報 |
| PATCH | `/api/v1/me` | プロフィール・公開範囲の更新 |
| GET | `/api/v1/users/:handle` | 他の人のプロフィール（公開範囲に従う） |
| POST | `/api/v1/users/:id/block` | ブロック |
| DELETE | `/api/v1/users/:id/block` | ブロック解除 |
| GET | `/api/v1/friends` | フレンド・申請一覧 |
| POST | `/api/v1/friends/requests` | フレンド申請 |
| POST | `/api/v1/friends/requests/:id/accept` | 申請を承認 |
| DELETE | `/api/v1/friends/:id` | フレンド解除 |

### 第2段階

| メソッド | パス | 内容 |
| --- | --- | --- |
| GET | `/api/v1/world/state` | 昼夜・季節の環境、施設とエリアのレイアウト |
| GET | `/api/v1/world/layout` | レイアウトのみ |
| GET | `/api/v1/world/catalog` | アバターのパーツ一覧（所持・装着・利用可否）と店舗一覧 |
| PUT | `/api/v1/avatar` | アバターの着せ替え（カタログにある無料パーツ、または所持済みパーツのみ） |
| WS | `/ws/city` | 都市のリアルタイム接続（ログインのセッション Cookie が必要） |

状態を変える API（POST / PATCH / PUT / DELETE）は、事前に `GET /api/v1/auth/csrf` で受け取ったトークンを
`X-CSRF-Token` ヘッダーと `csrf` クッキーの両方に付けて送る必要があります。

### WebSocket `/ws/city` のメッセージ（概要）

クライアント → サーバー:

- `{"type":"enter","area":"city","x"?:0,"z"?:34}` — 入場・エリア切替（省略時はそのエリアの入口。切替先は入口付近のみ許可）
- `{"type":"move","x"?:0,"y"?:0,"z"?:0,"yaw"?:3.14,"state":"idle|walk|run|jump"}` — 位置（まとめて送る。範囲外・瞬間移動は `correct` で戻される）
- `{"type":"ping"}`

サーバー → クライアント:

- `welcome` — 自分・エリア・部屋番号・環境・同じ場所の見える参加者・NPC
- `tick` — 動いた参加者の差分、参加・退出、0.4秒ごとの NPC 位置（`updates` 配列）
- `environment` — 昼夜の切り替わり・季節イベントの変化（接続中の全員へ同じ内容）
- `correct` / `error`

## セキュリティで入れていること

- パスワードは Argon2id でハッシュ化して保存（平文では持たない）
- セッションは推測できないランダムなトークン。DB にはハッシュだけを保存し、Cookie は httpOnly / SameSite=Lax（本番は Secure も付く）
- CSRF: トークンの二重送信と Origin の確認（WebSocket はセッション Cookie で認証）
- 入力の検証（zod）。SQL はすべてプレースホルダ
- レート制限（IP単位）とログイン失敗が続いたときの一時停止
- 監査ログ（`audit_logs`）に主要な操作を追記のみで記録（アバター更新 `avatar.update` を含む）
- 公開範囲と権限の判定はすべてサーバー側。隠すデータはクライアントに送らない
  （都市内の位置・名前・アバターも、公開範囲とブロックをサーバー側で絞り込んでから配る）
- 都市の位置メッセージは形式・範囲・速度・回数をサーバーで検証し、エリア切替は入口付近だけ許可

ユーザーが提出するコードの実行（隔離サンドボックス）は第6段階で作ります。そこまでは、このサーバー上で
ユーザー由来のコードを実行する機能はありません。

## OAuth ログインの設定（使うものだけ）

各事業者の管理画面でアプリを作り、**リダイレクト URL（コールバック URL）** に次を登録します。

```
https://（あなたのドメイン）/api/v1/auth/oauth/google/callback
https://（あなたのドメイン）/api/v1/auth/oauth/github/callback
https://（あなたのドメイン）/api/v1/auth/oauth/discord/callback
https://（あなたのドメイン）/api/v1/auth/oauth/apple/callback
```

そのうえで `api/.env` に値を入れます。

| 事業者 | 必要な設定 | 取得場所 |
| --- | --- | --- |
| Google | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google Cloud Console → 「OAuth 同意画面」を設定 → 「認証情報」→ OAuth クライアント ID（ウェブアプリ） |
| GitHub | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub → Settings → Developer settings → OAuth Apps |
| Discord | `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Discord Developer Portal → アプリ → OAuth2 |
| Apple | `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` | Apple Developer Program → Identifiers（Services ID）と Key（`.p8` の中身を改行ごと設定） |

設定していない事業者のボタンは「未設定」と表示され、API は 503 を返します。
