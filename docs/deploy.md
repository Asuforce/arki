# デプロイとバックアップ

Cloudflare のリソース（D1、R2、独自ドメイン）は、このリポジトリの外（Terraform など）で管理する想定です。このリポジトリは Worker のコードを出すだけです。

## デプロイ

```bash
cd backend
export ARKI_D1_DATABASE_ID="<D1_DATABASE_ID>"
export ARKI_BLOG_ORIGIN="https://<your-blog-domain>"
export ARKI_IMAGE_BASE_URL="https://<your-image-domain>"
npx cf build && npx cf deploy --prebuilt

cd ../frontend && npx cf build && npx cf deploy --prebuilt
```

`backend/cloudflare.config.ts` は `ARKI_D1_DATABASE_ID`・`ARKI_BLOG_ORIGIN`・`ARKI_IMAGE_BASE_URL` のいずれかが未設定または空文字だと例外を投げます。

- フロントは Pages ではなく、静的ファイル付きの Worker です（`@astrojs/cloudflare` の出力）。フロントでは KV と Images のバインディングは使いません（Images は API の Worker が使います）。
- フロントは API を `fetch()` で呼びます。同じゾーンの Worker 同士は、相手が Workers の **独自ドメイン** に載っていれば公開 URL で呼べます（ルートや workers.dev では失敗します）。API にも独自ドメインを付けてください。
- 独自ドメインの設定には Worker が先に存在している必要があります。先に両方を一度デプロイしてから、ドメインを割り当てます。
- 本番の `ADMIN_TOKEN` は `npx cf workers secrets update ADMIN_TOKEN --worker arki-api --type secret_text` で設定します。

## GitHub Actions で自動デプロイ

`.github/workflows/deploy.yml` が main の ci が成功したあとに、D1 のマイグレーション、バックエンド、フロントエンドの順にデプロイします。実際の値はリポジトリに置かず、GitHub の設定で渡します。

| 種類 | 名前 | 内容 |
| --- | --- | --- |
| Secret | `CLOUDFLARE_API_TOKEN` | Workers と D1 を編集できるトークン |
| Variable | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare のアカウント ID |
| Variable | `ARKI_D1_DATABASE_ID` | D1 データベースの ID |
| Variable | `ARKI_BLOG_ORIGIN` | ブログの URL（CORS 用、例: `https://blog.example.com`） |
| Variable | `ARKI_API_URL` | API の URL（独自ドメイン） |
| Variable | `ARKI_IMAGE_BASE_URL` | 画像配信の URL（R2 の公開ドメイン。API が画像の URL を作るのに使うので必須） |
| Variable | `ARKI_SITE_TITLE` | サイト名（任意） |

API の Worker は R2 のバケット `arki-images`（バインディング `IMAGES_BUCKET`）と Images（バインディング `IMAGES`）を使います。デプロイ用のトークンには、これらを持つ Worker をデプロイできる権限が要ります。Images は、アップロードのたびに一意の変換として数えられ、月 5,000 件まで無料です。アカウントが旧 Image Resizing の課金のままだと、バインディングを使えません（エラー 9432）。ダッシュボードで Images のプランに切り替えてください。

`ADMIN_TOKEN` は一度だけ手元で `npx cf workers secrets update ADMIN_TOKEN --worker arki-api --type secret_text` を実行して設定します（Worker に保存され、デプロイでは消えません。非対話では標準入力から値を渡せます）。

## 管理画面の設定

`/admin` は Cloudflare Access（`<ブログのドメイン>/admin*`）で守り、フロントの Worker でも `Cf-Access-Jwt-Assertion` を検証します。Access のアプリは、このリポジトリの外（Terraform など）で作ります。フロントの Worker に、次の 4 つの secret を入れます。

| Secret | 内容 |
| --- | --- |
| `ADMIN_TOKEN` | API の Worker と同じ値。フロントがサーバー側から API を呼ぶのに使う |
| `ACCESS_AUD` | Access アプリの AUD タグ |
| `ACCESS_TEAM_DOMAIN` | Access のチームドメイン（例: `<team>.cloudflareaccess.com`） |
| `ADMIN_EMAIL` | 入れるメールアドレス。JWT の `email` がこれと違えば、Access のポリシーが緩んでも通さない |
| `CF_ZONE_ID` | （任意）記事の保存・削除時に Cloudflare Zone Cache を URL 指定で purge するゾーン ID |
| `CF_PURGE_TOKEN` | （任意）Zone Cache Purge 権限を持つ API トークン。未設定時は自 POP の Cache API のみ削除する |

```bash
cd frontend
npx cf workers secrets update ADMIN_TOKEN --worker arki-frontend --type secret_text
npx cf workers secrets update ACCESS_AUD --worker arki-frontend --type secret_text
npx cf workers secrets update ACCESS_TEAM_DOMAIN --worker arki-frontend --type secret_text
npx cf workers secrets update ADMIN_EMAIL --worker arki-frontend --type secret_text
```

どれかが無いと `/admin` は 503 を返して閉じたままです。JWT が無い、または合わないときは 401 です。Access の署名鍵を取れないときも 503 です（新しい鍵が出たときは、未知の `kid` で 1 分に 1 回まで取り直します）。`ADMIN_TOKEN` はブラウザには渡りません。

## バックアップ

記事は git に入らないので、次の 2 つで守ります。

- D1 の Time Travel: 一定期間内の好きな時点に戻せます（`npx cf d1 time-travel restore <D1_DATABASE_ID> --timestamp=...`）。
- 書き出し: `cf` 1.4.0 には `d1 export` がないため、`wrangler` を使って `npx wrangler d1 export arki-db --remote --output=arki-YYYYMMDD.sql` を定期的に実行し、**非公開** の場所（private な R2 やローカル）に置きます。このリポジトリには置かないでください（`backend/` の `node_modules` に `wrangler` が入っていますが、`wrangler` 用の認証が必要です）。
