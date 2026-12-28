# モバイル向け Google Apps Script Web エディタ 設計書

## 1. 概要・目的

スマートフォン（特に iOS Safari / PWA）から快適に Google Apps Script（GAS）プロジェクトを作成・編集・同期・デプロイできる軽量 Web アプリケーションの設計仕様。

### 設計方針・制約

- **プラットフォーム**: ネイティブアプリではなく Web アプリ（PWA 対応）として構築する。
- **対象言語**: 素の JavaScript（`.gs`）、HTML（`.html`）、マニフェスト（`appsscript.json`）のみを対象とし、TypeScript の記述・トランスパイル機能は持たない。
- **超軽量設計**: ブラウザ内 Node ランタイム（WebContainer 等）・ターミナル・Git クライアント・サーバー側 DB を排除し、起動速度と iOS Safari でのメモリ安定性を最優先する。
- **対応する `clasp` 相当操作**:
  - `login`（Google OAuth 2.0）
  - `create`（新規プロジェクト作成）
  - `clone`（既存プロジェクトの取り込み）
  - `pull`（リモートからローカルへ同期）
  - `push`（ローカルからリモートへ反映）
  - `create-deployment`（バージョン採番＋新規デプロイ作成）
  - `update-deployment`（既存デプロイ ID を維持したバージョン更新）

## 2. システム全体構成

フロントエンド（静的アセット）と認証・API プロキシ用 BFF（Hono）を **単一の Cloudflare Workers**（Workers Static Assets）にまとめる。同一オリジン配信とすることで CORS 設定を不要にし、Cookie ベースの認証を簡潔に保つ。

### ステートレス BFF（DBレス構成）

OAuth の Access Token / Refresh Token は Cloudflare Workers のシークレット鍵を用いて **AES-GCM で暗号化し、`HttpOnly; Secure; SameSite=Lax` Cookie に格納**する。D1 や KV などの永続ストアを持たない構成とする。

## 3. 認証・セッション設計

### OAuth 2.0 フローとスコープ

- **方式**: Authorization Code Flow + PKCE（`access_type=offline`, `prompt=consent`）
- **必要スコープ**:
  - `openid`, `email`（ログイン中アカウント表示用）
  - `https://www.googleapis.com/auth/script.projects`（プロジェクト作成・取得・更新・バージョン作成）
  - `https://www.googleapis.com/auth/script.deployments`（デプロイ一覧・作成・更新）
  - `https://www.googleapis.com/auth/drive.metadata.readonly`（`clone` 時の既存 GAS プロジェクト一覧検索）

### BFF エンドポイント

| Method | Path                 | 役割                                                                                                                        |
| :----- | :------------------- | :-------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/auth/login`    | PKCE (`code_verifier`, `state`) を生成して一時 Cookie に保存し、Google OAuth 画面へリダイレクト                             |
| `GET`  | `/api/auth/callback` | 認可コードをトークンへ交換し、暗号化セッション Cookie を発行してトップへリダイレクト                                        |
| `GET`  | `/api/auth/me`       | ログイン状態・トークン有効期限・ユーザー表示情報を返却（生トークンは返却しない）                                            |
| `POST` | `/api/auth/logout`   | セッション Cookie を破棄                                                                                                    |
| `ALL`  | `/api/gas/*`         | セッション Cookie を復号し、Access Token 期限切れ時は Refresh Token で自動更新・Cookie 再発行した上で Google API へプロキシ |

## 4. `clasp` 相当機能と `@HEAD` デプロイメント管理

- `create`: `POST /v1/projects`
- `clone`: `GET /v1/projects/{scriptId}` + `.../content` + `.../deployments`
- `pull`: `GET /v1/projects/{scriptId}/content` + `.../deployments`
- `push`: `PUT /v1/projects/{scriptId}/content`
- `create-deployment`: `POST /v1/projects/{scriptId}/versions` → `POST /v1/projects/{scriptId}/deployments`
- `update-deployment`: `POST /v1/projects/{scriptId}/versions` → `PUT /v1/projects/{scriptId}/deployments/{deploymentId}`

`@HEAD` デプロイメント（`versionNumber === undefined`）は読み取り専用かつ `/dev` テスト URL 導線として分離管理し、バージョン固定デプロイの既定更新先（`defaultDeploymentId`）を IndexedDB で保持する。

## 5. `appsscript.json` Web App 設定フォーム（Phase 2）

- フォーム表示 / Raw JSON 表示を切替可能にする。
- `executeAs: "USER_ACCESSING"` と `access: "ANYONE_ANONYMOUS"` の不正組み合わせをフォーム側で自動ガードする。
- 非破壊マージにより `oauthScopes` 等の既存キーへ干渉しない。

## 6. 開発フェーズ

- **Phase 1**: 基盤・OAuth BFF・IndexedDB・`create`/`clone`/`pull`/`push`・CodeMirror 6＋モバイル補助キーボードバー
- **Phase 2**: デプロイ管理（`@HEAD`・`create-deployment`・`update-deployment`）・`appsscript.json` Web App 設定フォーム
- **Phase 3**: `@types/google-apps-script` ビルド時抽出 JSON による軽量インテリセンス・Diff ビューア・PWA 対応
