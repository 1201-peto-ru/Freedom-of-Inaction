# 無為の自由（Freedom of Inaction）

共有の3D仮想都市と、個人専用の開発空間を核にした共同開発サービスです。
このリポジトリには **第1段階（アカウント・データベース・権限・セキュリティ）** の実装が入っています。

全体の設計（アーキテクチャ・DB構造・セキュリティ・10段階の開発計画）は `docs/design.html` にまとめています。

## いま動くもの（第1段階）

- メールアドレスとパスワードでの登録・ログイン・ログアウト（Argon2id でパスワードを保存）
- OAuth ログインの実装（Google / GitHub / Discord / Apple）。※各社の設定を入れたあとに使えます。この環境では実際の事業者でのログイン確認はまだしていません。
- プロフィールの表示・更新と、公開範囲（全員・フレンド・自分のみ）のサーバー側での制御
- フレンド申請・承認・解除、ブロック（ブロックした相手からは見えなくなる）
- 通知、監査ログ、ログイン失敗の抑制、CSRF 対策、レート制限
- 上の操作をする最小限の画面（`/` で開けます）

## まだ動かないもの（第2段階以降）

3D仮想都市、施設、アバター操作、チャット・通話、プロジェクト募集、個人専用開発空間、
提出・検査・統合、リーダー管理画面、制作依頼・報酬、ショッピングモール、ポイント、外部進捗ページ。
メール送信（確認メール）とパスワード再設定もまだです。

## フォルダ構成

```
api/              サーバー本体（Node.js + TypeScript + Fastify）
  src/            ソースコード
  test/           自動テスト
  .env.example    設定ファイルの見本
db/migrations/    PostgreSQL のテーブル定義（SQL）
web/              画面（HTML / CSS / JavaScript）
docs/design.html  全体設計書
```

## 必要なもの

- Node.js 22 以上
- PostgreSQL 16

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
- `SESSION_SECRET` — 32 バイト以上のランダムな文字列（例: `openssl rand -hex 32` の出力）

ローカルで `http://localhost:3000` を開く場合、`APP_ORIGIN=http://localhost:3000`・`COOKIE_SECURE=false` のままにします。
本番（HTTPS）では `COOKIE_SECURE=true` にしてください。

### 3. 必要なパッケージを入れて、テーブルを作る

```bash
npm install
npm run db:migrate
```

### 4. サーバーを起動する

```bash
npm start
```

ブラウザで `http://localhost:3000` を開くと、登録・ログインの画面が出ます。

### 5. テストを実行する（任意）

テスト用のデータベースを別に作っておくと安全です。

```bash
createdb freedom_test
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/freedom_test npm test
```

テストでは、登録→ログイン→フレンド申請→承認→ブロック→ブロックされた側の拒否、
公開範囲「自分のみ」の保護、CSRF・ログイン失敗の抑制・監査ログなどを確かめています。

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

## API の一覧（第1段階）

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

状態を変える API（POST / PATCH / DELETE）は、事前に `GET /api/v1/auth/csrf` で受け取ったトークンを
`X-CSRF-Token` ヘッダーと `csrf` クッキーの両方に付けて送る必要があります。

## セキュリティで入れていること

- パスワードは Argon2id でハッシュ化して保存（平文では持たない）
- セッションは推測できないランダムなトークン。DB にはハッシュだけを保存し、Cookie は httpOnly / SameSite=Lax（本番は Secure も付く）
- CSRF: トークンの二重送信と Origin の確認
- 入力の検証（zod）。SQL はすべてプレースホルダ
- レート制限（IP単位）とログイン失敗が続いたときの一時停止
- 監査ログ（`audit_logs`）に主要な操作を追記のみで記録
- 公開範囲と権限の判定はすべてサーバー側。隠すデータはクライアントに送らない

ユーザーが提出するコードの実行（隔離サンドボックス）は第6段階で作ります。そこまでは、このサーバー上で
ユーザー由来のコードを実行する機能はありません。
