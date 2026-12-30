import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildOgCard,
  buildOgSubsetSource,
  buildSubsetText,
  emojiToCodepoints,
  fetchGoogleFontSubset,
  fitTitle,
  loadEmojiDataUri,
  needsJapaneseFont,
  parseGoogleFontUrl,
  resolveOgSlug,
  validateFontBytes,
  wrapTitleLines,
} from "../src/lib/og.ts";

function fakeFontBytes(magic: number[], size = 256): Uint8Array {
  const buf = new Uint8Array(size);
  buf.set(magic, 0);
  return buf;
}

test("fitTitle: 短・中・長・超過の段階でサイズと行数が決まる", () => {
  const short = fitTitle("評価期間");
  assert.equal(short.fontSize, 88);
  assert.equal(short.lines.length, 1);
  assert.equal(short.truncated, false);

  const medium = fitTitle("タカラスタンダードを見学");
  assert.equal(medium.fontSize, 72);
  assert.ok(medium.lines.length <= 3);
  assert.equal(medium.truncated, false);

  const long = fitTitle("Cloudflare Workersで日本語のOGP画像をオンデマンド生成してエッジキャッシュする話");
  assert.ok(long.fontSize === 48 || long.fontSize === 42);
  assert.ok(long.lines.length <= 4);
  assert.equal(long.truncated, false);

  const huge = fitTitle("これは非常に長い記事タイトルのテストであり四行の上限を超えるため末尾を三点リーダーで切り詰める必要がある文字列です。さらに言葉を足して確実に溢れさせます。もっと長くします。");
  assert.equal(huge.fontSize, 42);
  assert.equal(huge.lines.length, 4);
  assert.equal(huge.truncated, true);
  assert.ok(huge.lines[3].endsWith("…"));
});

test("wrapTitleLines: 行頭禁則とカタカナ語途中分割・英単語分割を避ける", () => {
  const lines = wrapTitleLines("Cloudflare Workersで日本語のOGP画像をオンデマンド生成してエッジキャッシュする話", 18);
  // エッジキャッシュが「エッジキャッ / シュ」に分かれない
  assert.ok(!lines.some((l) => l.endsWith("キャッ")), `unexpected break in ${JSON.stringify(lines)}`);
  assert.ok(!lines.some((l) => l.startsWith("シュ")), `unexpected leading small kana in ${JSON.stringify(lines)}`);

  const wordLines = wrapTitleLines("Hello Cloudflare Workers", 7);
  assert.deepEqual(wordLines, ["Hello", "Cloudflare", "Workers"]);

  const punctLines = wrapTitleLines("とても長いタイトルの例ですが、ここで改行する。", 10);
  for (const line of punctLines) {
    assert.ok(!/^[、。ーっッ]/.test(line), `forbidden line head: ${line}`);
  }
});

test("resolveOgSlug: 通常の slug を通し、空や .png 残留（.png.png）を弾く", () => {
  assert.equal(resolveOgSlug("2026/12/03/105110"), "2026/12/03/105110");
  assert.equal(resolveOgSlug(undefined), null);
  assert.equal(resolveOgSlug(""), null);
  assert.equal(resolveOgSlug("2026/12/03/105110.png"), null);
});

test("buildOgSubsetSource: 大文字化されるサイト名・カテゴリの文字を含む", () => {
  const source = buildOgSubsetSource({
    lines: ["テスト"],
    siteTitle: "café",
    category: "αβ",
  });
  assert.ok(source.includes("テスト"));
  assert.ok(source.includes("É"));
  assert.ok(source.includes("Α"));
  assert.ok(source.includes("Β"));
  assert.ok(source.includes("·"));
});

test("needsJapaneseFont / buildSubsetText: ASCII と絵文字を適切に扱う", () => {
  assert.equal(needsJapaneseFont("Hello 2026 TECH"), false);
  assert.equal(needsJapaneseFont("Hello 🎉 2026"), false);
  assert.equal(needsJapaneseFont("評価期間"), true);
  assert.equal(needsJapaneseFont("Hello · TECH"), true);

  const subset = buildSubsetText("Hello 🎉 激闘の激闘\n");
  assert.ok(!subset.includes("🎉"));
  assert.ok(!subset.includes("\n"));
  assert.equal([...subset].filter((c) => c === "激").length, 1);
});

test("parseGoogleFontUrl: ttf / otf / woff を許可し woff2 を弾く", () => {
  assert.deepEqual(
    parseGoogleFontUrl(`src: url(https://fonts.gstatic.com/a.ttf) format('truetype');`),
    { url: "https://fonts.gstatic.com/a.ttf", format: "truetype" },
  );
  assert.deepEqual(
    parseGoogleFontUrl(`src: url(https://fonts.gstatic.com/a.woff) format('woff');`),
    { url: "https://fonts.gstatic.com/a.woff", format: "woff" },
  );
  assert.equal(
    parseGoogleFontUrl(`src: url(https://fonts.gstatic.com/a.woff2) format('woff2');`),
    null,
  );
});

test("validateFontBytes: TTF / OTF / WOFF を許可し WOFF2 やHTMLを弾く", () => {
  assert.equal(validateFontBytes(fakeFontBytes([0x00, 0x01, 0x00, 0x00])), true);
  assert.equal(validateFontBytes(fakeFontBytes([0x4f, 0x54, 0x54, 0x4f])), true); // OTTO
  assert.equal(validateFontBytes(fakeFontBytes([0x77, 0x4f, 0x46, 0x46])), true); // wOFF
  assert.equal(validateFontBytes(fakeFontBytes([0x77, 0x4f, 0x46, 0x32])), false); // wOF2
  assert.equal(validateFontBytes(new TextEncoder().encode("<html>" + "x".repeat(200))), false);
  assert.equal(validateFontBytes(fakeFontBytes([0x00, 0x01, 0x00, 0x00], 10)), false);
});

test("fetchGoogleFontSubset: ASCII のみなら取得しない・woff2 時は予備 UA で woff を試す", async () => {
  let called = 0;
  const skipFetch: typeof fetch = async () => {
    called++;
    throw new Error("should not be called");
  };
  assert.equal(await fetchGoogleFontSubset("Hello 2026", skipFetch), null);
  assert.equal(called, 0);

  const seenUas: string[] = [];
  const ttfBytes = fakeFontBytes([0x77, 0x4f, 0x46, 0x46]); // wOFF
  const fallbackFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("fonts.googleapis.com")) {
      const ua = new Headers(init?.headers).get("User-Agent") ?? "";
      seenUas.push(ua);
      if (ua === "") {
        return new Response(`src: url(https://fonts.gstatic.com/x.woff2) format('woff2');`, { status: 200 });
      }
      return new Response(`src: url(https://fonts.gstatic.com/x.woff) format('woff');`, { status: 200 });
    }
    return new Response(new Uint8Array(ttfBytes), { status: 200, headers: { "Content-Type": "font/woff" } });
  };
  const data = await fetchGoogleFontSubset("評価期間", fallbackFetch);
  assert.ok(data !== null);
  assert.equal(seenUas.length, 2);
  assert.equal(data.byteLength, ttfBytes.byteLength);

  const alwaysWoff2: typeof fetch = async () =>
    new Response(`src: url(https://fonts.gstatic.com/x.woff2) format('woff2');`, { status: 200 });
  await assert.rejects(() => fetchGoogleFontSubset("評価期間", alwaysWoff2));
});

test("emojiToCodepoints / loadEmojiDataUri: コードポイント変換と失敗時空文字", async () => {
  assert.equal(emojiToCodepoints("🎉"), "1f389");
  assert.equal(emojiToCodepoints("❤️"), "2764");
  assert.equal(emojiToCodepoints("👨‍💻"), "1f468-200d-1f4bb");

  const failFetch: typeof fetch = async () => new Response("nope", { status: 404 });
  assert.equal(await loadEmojiDataUri("🦄", failFetch), "");

  const okSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"></svg>`;
  const okFetch: typeof fetch = async () =>
    new Response(okSvg, { status: 200, headers: { "Content-Type": "image/svg+xml" } });
  const uri = await loadEmojiDataUri("🚀", okFetch);
  assert.ok(uri.startsWith("data:image/svg+xml;base64,"));
});

test("buildOgCard: border-box・1200x630・#000 を指定する", () => {
  const card = buildOgCard({
    title: "評価期間",
    siteTitle: "Whimlog",
    date: "2024-03-13",
    category: "日記",
    host: "blog.asuforce.com",
  });
  assert.equal(card.props.style.boxSizing, "border-box");
  assert.equal(card.props.style.width, 1200);
  assert.equal(card.props.style.height, 630);
  assert.equal(card.props.style.backgroundColor, "#000000");
});
