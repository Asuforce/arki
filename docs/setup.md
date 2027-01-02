# セットアップ

## 設定ファイル

自分用の値はリポジトリに入れません。`*.example` をコピーして書き換えます（コピー先は `.gitignore` 済みです）。

| コピー先 | 元 | 書く内容 |
|---|---|---|
| `backend/.dev.vars` | `.dev.vars.example` | ローカル用の `ADMIN_TOKEN` |
| `frontend/.env` | `.env.example` | `PUBLIC_API_URL`、`PUBLIC_IMAGE_BASE_URL`、`PUBLIC_SITE_TITLE` |

`backend/cloudflare.config.ts` は `ARKI_D1_DATABASE_ID`（D1 の ID）、`ARKI_BLOG_ORIGIN`（フロントの URL）、`ARKI_IMAGE_BASE_URL`（画像の URL）を環境変数から読みます。フロントの `PUBLIC_*` は **ビルド時** に埋め込まれます。変えたら再ビルドが要ります。本番の `ADMIN_TOKEN` は `npx cf workers secrets update ADMIN_TOKEN --worker arki-api --type secret_text` で設定します。

## データベース

```bash
cd backend
npx cf d1 create --name arki-db      # 出力された ID を ARKI_D1_DATABASE_ID へ
export ARKI_D1_DATABASE_ID="<D1_DATABASE_ID>"
export ARKI_BLOG_ORIGIN="http://localhost:4321"
export ARKI_IMAGE_BASE_URL="http://localhost:8787"
npx cf d1 migrations apply "$ARKI_D1_DATABASE_ID" --local
```

本番は `--local` を外して同じコマンドを実行します（`cf` はデフォルトでリモートに作用します）。

## 開発サーバー

```bash
cd backend  && export ARKI_D1_DATABASE_ID="<D1_DATABASE_ID>" ARKI_BLOG_ORIGIN="http://localhost:4321" ARKI_IMAGE_BASE_URL="http://localhost:8787" && npm run dev  # http://localhost:8787
cd frontend && npm install && npm run dev
```

backend は事前に `cargo install worker-build@^0.10` を入れておきます。必要なもの: Rust（`wasm32-unknown-unknown` ターゲット）、`worker-build`、Node.js 22。

## 管理画面をローカルで動かす

`/admin` は Cloudflare Access の JWT を見ます。手元では Access が無いので、`astro dev` のときだけ検査を飛ばせます。`astro build` の出力では、この迂回は効きません。

```bash
cd backend  && echo 'ADMIN_TOKEN=local-test-token' > .dev.vars && export ARKI_D1_DATABASE_ID="<D1_DATABASE_ID>" ARKI_BLOG_ORIGIN="http://localhost:4321" ARKI_IMAGE_BASE_URL="http://localhost:8787" && npm run dev
cd frontend && ADMIN_TOKEN=local-test-token ADMIN_DEV_BYPASS=1 PUBLIC_API_URL=http://localhost:8787 npm run dev
```

`http://localhost:4321/admin` を開きます。`ADMIN_TOKEN` は API の `.dev.vars` と同じ値にします。画像のアップロードは、ローカルの R2 と Images で動きます。

## テストとチェック

```bash
cd backend  && cargo fmt --check && cargo clippy --target wasm32-unknown-unknown -- -D warnings && cargo test --lib
cd frontend && npm run check && npm test && npm run build
cd tools    && npm run typecheck && npm test
```

`frontend` のテストは、Access の JWT 検証、管理用 API クライアント、保存の本文を作る処理、JST の変換を対象にしています。

同じ内容を CI（`.github/workflows/ci.yml`）が走らせます。Rust のテストは Workers に依存しない純粋なロジック（`backend/src/util.rs`）を対象にしています。
