# cassette-gas

モバイルブラウザで快適に使える Google Apps Script（GAS）向け軽量 Web エディタ。

## 特徴（Phase 1）

- **Cloudflare Workers + Hono BFF**: Google OAuth 2.0（PKCE）＋ AES-GCM 暗号化 Cookie によるステートレス認証と自動トークンリフレッシュ
- **`clasp` 相当の基本同期**: `create` / `clone`（ID指定・Drive一覧） / `pull` / `push`
- **IndexedDB ローカル作業領域**: オフライン編集と未 Push 変更の検知
- **モバイル特化エディタ**: CodeMirror 6（`.gs` / `.html` / `appsscript.json`）＋ `visualViewport` 連動のキーボード上部アクセサリーバー

## セットアップ

### 1. Google Cloud OAuth クライアント作成

1. Google Cloud Console の「APIとサービス」→「ライブラリ」で **Apps Script API** と **Google Drive API** を有効化する。
2. OAuth 同意画面を設定する（公開ステータスが「テスト」の場合は、利用する Google アカウントを **テストユーザー** に追加する）。
3. OAuth 2.0 クライアント ID（ウェブアプリケーション）を作成し、承認済みのリダイレクト URI に以下を登録する:
   - ローカル開発: `http://localhost:5173/api/auth/callback`（または `cf dev` のポート）
   - 本番: `https://<your-domain>/api/auth/callback`
4. Google アカウント設定（https://script.google.com/home/usersettings）で **Google Apps Script API** をオンにする。

### 2. ローカル開発

```bash
cp .dev.vars.example .dev.vars
# .dev.vars に GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / SESSION_SECRET を設定

pnpm install
pnpm typecheck
pnpm dev
```

### 3. 本番シークレット設定（Cloudflare Workers）

Cloudflare ダッシュボード（または `cf` CLI）で以下の Secret を設定してください:

- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `SESSION_SECRET`

設計詳細は [.docs/code-design.md](./.docs/code-design.md) を参照してください。
