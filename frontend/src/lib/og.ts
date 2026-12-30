import { GHOST_ASPECT, GHOST_PATHS, GHOST_VIEWBOX } from "./ghost-svg";

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;
export const OG_PADDING = 72;
export const OG_LEFT_WIDTH = 750;
export const OG_RIGHT_WIDTH = 280;
export const OG_FALLBACK_PATH = "/og.png";
export const OG_FALLBACK_CACHE_CONTROL = "no-store";

const GF_TIMEOUT_MS = 3000;
const GF_MAX_BYTES = 512 * 1024;
const EMOJI_TIMEOUT_MS = 2000;
const EMOJI_MAX_BYTES = 32 * 1024;
const EMOJI_CACHE_LIMIT = 64;
const TWEMOJI_BASE = "https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/svg";

// satori が受け付けるのは ttf / otf / woff のみ（woff2 は不可）。
const ACCEPTED_FORMATS = new Set(["truetype", "opentype", "woff"]);
const GOOGLE_FONT_UAS = [
  "", // 現状 Google Fonts は空 UA に format('truetype') を返す
  "Mozilla/5.0 (Windows NT 6.1; Trident/7.0; rv:11.0) like Gecko", // 予備: format('woff')
];

// 行頭禁則・小書き仮名・長音符（直前で折り返さない）
const NO_BREAK_BEFORE = new Set(
  "、。，．・：；！？）」』】〉》〕］｝ーっッゃゅょゎャュョヮぁぃぅぇぉァィゥェォヵヶ…〜!?,.:;)]}",
);
// 行末禁則（直後で折り返さない）
const NO_BREAK_AFTER = new Set("（「『【〈《〔［｛([{");
const BREAK_AFTER_PUNCT = new Set("、。・！？）」』】〉》!?,.;:");
const PARTICLES = new Set("でのをがはにとへもや");

const ASCII_WORD_RE = /^[A-Za-z0-9._+-]$/;
const HIRAGANA_RE = /^[\u3040-\u309f]$/;
const KATAKANA_RE = /^[\u30a0-\u30ff]$/;
const KANJI_RE = /^[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]$/;
const EMOJI_RE = /\p{Extended_Pictographic}/u;

export interface TitleFitStep {
  fontSize: number;
  maxLines: number;
  /** この段で許容する「理想の行数」（短いタイトルだけ 88px にするための上限） */
  preferredMaxLines?: number;
}

export const TITLE_FIT_STEPS: readonly TitleFitStep[] = [
  { fontSize: 88, maxLines: 2, preferredMaxLines: 1 },
  { fontSize: 72, maxLines: 3 },
  { fontSize: 60, maxLines: 3 },
  { fontSize: 48, maxLines: 4 },
  { fontSize: 42, maxLines: 4 },
];

export interface FittedTitle {
  fontSize: number;
  lines: string[];
  truncated: boolean;
}

/** 文字列を書記素単位で分割する。 */
export function splitGraphemes(text: string): string[] {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const segmenter = new Intl.Segmenter("ja", { granularity: "grapheme" });
    return [...segmenter.segment(text)].map((s) => s.segment);
  }
  return [...text];
}

/** 1 書記素のおおよその表示幅（em 単位）。 */
export function charWidthEm(ch: string): number {
  if (ch === " " || ch === "\t") return 0.3;
  if (EMOJI_RE.test(ch)) return 1.05;
  const code = ch.codePointAt(0) ?? 0;
  // 半角カタカナ
  if (code >= 0xff61 && code <= 0xff9f) return 0.55;
  // ASCII 印字文字（D-DIN Bold はやや細身）
  if (code >= 0x21 && code <= 0x7e) {
    if ("ilI1!.,:;'|`".includes(ch)) return 0.32;
    if ("mwMW@%".includes(ch)) return 0.82;
    if (ch >= "A" && ch <= "Z") return 0.62;
    return 0.54;
  }
  // 全角・CJK・記号
  return 1.0;
}

export function measureWidthEm(text: string): number {
  let sum = 0;
  for (const ch of splitGraphemes(text)) sum += charWidthEm(ch);
  return sum;
}

function breakScore(prev: string, next: string): number {
  if (NO_BREAK_BEFORE.has(next) || NO_BREAK_AFTER.has(prev)) return -Infinity;
  if (prev === " " || prev === "\t" || prev === "　") return 10;
  if (BREAK_AFTER_PUNCT.has(prev)) return 8;
  if (ASCII_WORD_RE.test(prev) && ASCII_WORD_RE.test(next)) return -Infinity;
  const prevHi = HIRAGANA_RE.test(prev);
  const prevKa = KATAKANA_RE.test(prev);
  const prevKan = KANJI_RE.test(prev);
  const nextKa = KATAKANA_RE.test(next);
  const nextKan = KANJI_RE.test(next);
  const nextAscii = ASCII_WORD_RE.test(next);
  if (prevHi && (nextKan || nextKa || nextAscii)) return PARTICLES.has(prev) ? 6 : 5;
  if (ASCII_WORD_RE.test(prev) && (prev !== next) && !ASCII_WORD_RE.test(next)) return 4;
  if ((prevKa || prevKan) && nextAscii) return 4;
  if (prevKa && nextKa) return -3; // カタカナ語の途中分割を極力避ける
  return 0;
}

/** 指定幅（em）で日本語の禁則・語境界を考慮して折り返す。 */
export function wrapTitleLines(title: string, maxWidthEm: number): string[] {
  const normalized = title.replace(/\s+/g, " ").trim();
  if (!normalized) return [""];
  const chars = splitGraphemes(normalized);
  const lines: string[] = [];
  let start = 0;

  while (start < chars.length) {
    // 先頭の空白を読み飛ばす
    while (start < chars.length && chars[start] === " ") start++;
    if (start >= chars.length) break;

    let width = 0;
    let end = start;
    while (end < chars.length) {
      const w = charWidthEm(chars[end]);
      if (end > start && width + w > maxWidthEm) break;
      width += w;
      end++;
    }
    if (end >= chars.length) {
      lines.push(chars.slice(start).join("").trimEnd());
      break;
    }

    // 折り返し位置候補を直近 45% の範囲で探索し、スコア優先（同点は長い行優先）で選ぶ
    const minSearch = Math.max(start + 1, Math.floor(start + (end - start) * 0.55));
    let bestIdx = -1;
    let bestScore = -Infinity;
    for (let i = end; i >= minSearch; i--) {
      const score = breakScore(chars[i - 1], chars[i]);
      if (score === -Infinity) continue;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
      if (score >= 8) break;
    }
    // 禁止位置を避けるためさらに前へ探す（ASCII 長語などが 1 行を超える場合は強制分割）
    if (bestIdx === -1) {
      for (let i = minSearch - 1; i > start; i--) {
        if (breakScore(chars[i - 1], chars[i]) !== -Infinity) {
          bestIdx = i;
          break;
        }
      }
    }
    const splitAt = bestIdx === -1 ? end : bestIdx;
    lines.push(chars.slice(start, splitAt).join("").trimEnd());
    start = splitAt;
  }

  return lines;
}

function truncateLine(line: string, maxWidthEm: number): string {
  const ellipsis = "…";
  const ellipsisWidth = charWidthEm(ellipsis);
  const chars = splitGraphemes(line);
  let width = 0;
  let kept = 0;
  for (let i = 0; i < chars.length; i++) {
    const w = charWidthEm(chars[i]);
    if (width + w + ellipsisWidth > maxWidthEm) break;
    width += w;
    kept = i + 1;
  }
  return chars.slice(0, kept).join("").trimEnd() + ellipsis;
}

/** タイトルの幅と折り返し行数からフォントサイズと行配列を決定する。 */
export function fitTitle(title: string, widthPx: number = OG_LEFT_WIDTH): FittedTitle {
  const normalized = title.replace(/\s+/g, " ").trim();
  if (!normalized) return { fontSize: TITLE_FIT_STEPS[0].fontSize, lines: [""], truncated: false };

  for (const step of TITLE_FIT_STEPS) {
    const maxWidthEm = widthPx / step.fontSize;
    const lines = wrapTitleLines(normalized, maxWidthEm);
    const limit = step.preferredMaxLines ?? step.maxLines;
    if (lines.length <= limit) {
      return { fontSize: step.fontSize, lines, truncated: false };
    }
  }

  const last = TITLE_FIT_STEPS[TITLE_FIT_STEPS.length - 1];
  const maxWidthEm = widthPx / last.fontSize;
  const lines = wrapTitleLines(normalized, maxWidthEm);
  if (lines.length <= last.maxLines) {
    return { fontSize: last.fontSize, lines, truncated: false };
  }
  const head = lines.slice(0, last.maxLines - 1);
  const tail = truncateLine(lines.slice(last.maxLines - 1).join(""), maxWidthEm);
  return { fontSize: last.fontSize, lines: [...head, tail], truncated: true };
}

/** 日本語フォントの取得が必要か判定する（印字可能 ASCII と空白のみなら不要）。 */
export function needsJapaneseFont(text: string): boolean {
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code > 0x7f && !EMOJI_RE.test(ch)) return true;
  }
  return false;
}

/** `[...slug].png.ts` が渡す slug を検証する（末尾 `.png` の残留＝`.png.png` 等を弾く）。 */
export function resolveOgSlug(raw: string | undefined): string | null {
  if (!raw || raw.endsWith(".png")) return null;
  return raw;
}

/** Google Fonts サブセット取得に使う描画文字列（大文字化されるサイト名・カテゴリを含む）。 */
export function buildOgSubsetSource(input: { lines: string[]; siteTitle: string; category?: string }): string {
  const category = input.category?.trim();
  return [
    input.lines.join(""),
    input.siteTitle,
    input.siteTitle.toUpperCase(),
    category ? category.toUpperCase() : "",
    category ? "·" : "",
  ].join("");
}

/** Google Fonts の `text=` に渡す重複除去済み文字列（絵文字・制御文字は除く）。 */
export function buildSubsetText(text: string): string {
  const uniq = new Set<string>();
  for (const ch of [...text]) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20) continue;
    if (EMOJI_RE.test(ch)) continue;
    uniq.add(ch);
  }
  return [...uniq].join("");
}

/** Google Fonts CSS から受け入れ可能な形式（ttf/otf/woff）の URL を抜き出す。 */
export function parseGoogleFontUrl(css: string): { url: string; format: string } | null {
  const re = /src:\s*url\(([^)\s]+)\)\s*format\(['"]([^'"]+)['"]\)/g;
  for (const match of css.matchAll(re)) {
    const url = match[1].replace(/^['"]|['"]$/g, "");
    const format = match[2].toLowerCase();
    if (ACCEPTED_FORMATS.has(format)) return { url, format };
  }
  return null;
}

/** フォントバイナリのマジックバイトを検証する（woff2 や HTML 応答を弾く）。 */
export function validateFontBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 100 || bytes.byteLength > GF_MAX_BYTES) return false;
  const b0 = bytes[0];
  const b1 = bytes[1];
  const b2 = bytes[2];
  const b3 = bytes[3];
  // TrueType: 00 01 00 00 または 'true'
  if (b0 === 0x00 && b1 === 0x01 && b2 === 0x00 && b3 === 0x00) return true;
  const tag = String.fromCharCode(b0, b1, b2, b3);
  if (tag === "true" || tag === "OTTO" || tag === "wOFF") return true;
  return false;
}

/** Google Fonts からサブセットフォント（ttf / otf / woff）を取得する。不要なら null。 */
export async function fetchGoogleFontSubset(
  text: string,
  fetcher: typeof fetch = fetch,
  timeoutMs: number = GF_TIMEOUT_MS,
): Promise<ArrayBuffer | null> {
  if (!needsJapaneseFont(text)) return null;
  const subset = buildSubsetText(text);
  if (!subset) return null;

  const cssUrl = `https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@700&text=${encodeURIComponent(subset)}`;
  let lastError: unknown = new Error("Google Fonts did not return a supported font format");

  for (const ua of GOOGLE_FONT_UAS) {
    try {
      const cssRes = await fetcher(cssUrl, {
        headers: { "User-Agent": ua },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!cssRes.ok) {
        lastError = new Error(`Google Fonts CSS HTTP ${cssRes.status}`);
        continue;
      }
      const css = await cssRes.text();
      const parsed = parseGoogleFontUrl(css);
      if (!parsed) {
        lastError = new Error("Google Fonts returned unsupported format (e.g. woff2 only)");
        continue;
      }
      const fontRes = await fetcher(parsed.url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!fontRes.ok) {
        lastError = new Error(`Google Fonts binary HTTP ${fontRes.status}`);
        continue;
      }
      const contentType = fontRes.headers.get("content-type") ?? "";
      if (/text\/html/i.test(contentType)) {
        lastError = new Error(`Unexpected font content-type: ${contentType}`);
        continue;
      }
      const data = await fontRes.arrayBuffer();
      if (!validateFontBytes(new Uint8Array(data))) {
        lastError = new Error("Invalid font magic bytes or size");
        continue;
      }
      return data;
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError;
}

/** 絵文字文字列を Twemoji のファイル名コードポイントへ変換する。 */
export function emojiToCodepoints(emoji: string): string {
  const hasZwj = emoji.includes("\u200d");
  const points: string[] = [];
  for (const ch of emoji) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    // ZWJ を含まない場合、Twemoji は FE0F を除いたファイル名を使う
    if (!hasZwj && cp === 0xfe0f) continue;
    points.push(cp.toString(16));
  }
  return points.join("-");
}

const emojiCache = new Map<string, string>();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/** satori の `loadAdditionalAsset` 用に Twemoji SVG を data URI で返す。失敗時は空文字。 */
export async function loadEmojiDataUri(
  segment: string,
  fetcher: typeof fetch = fetch,
  timeoutMs: number = EMOJI_TIMEOUT_MS,
): Promise<string> {
  const key = emojiToCodepoints(segment);
  if (!key) return "";
  const cached = emojiCache.get(key);
  if (cached !== undefined) return cached;

  try {
    const res = await fetcher(`${TWEMOJI_BASE}/${key}.svg`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return "";
    const contentType = res.headers.get("content-type") ?? "";
    if (!/svg/i.test(contentType)) return "";
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > EMOJI_MAX_BYTES) return "";
    const uri = `data:image/svg+xml;base64,${bytesToBase64(buf)}`;
    if (emojiCache.size >= EMOJI_CACHE_LIMIT) {
      const oldest = emojiCache.keys().next().value;
      if (oldest !== undefined) emojiCache.delete(oldest);
    }
    emojiCache.set(key, uri);
    return uri;
  } catch {
    return "";
  }
}

export interface OgCardInput {
  title: string;
  siteTitle: string;
  date: string;
  category?: string;
  host: string;
  fitted?: FittedTitle;
}

function ghostNode(size: number) {
  return {
    type: "svg",
    props: {
      width: size,
      height: Math.round(size * GHOST_ASPECT),
      viewBox: GHOST_VIEWBOX,
      children: [
        { type: "path", props: { d: GHOST_PATHS.body, fill: "#000000" } },
        { type: "path", props: { d: GHOST_PATHS.line, fill: "#ffffff", fillRule: "evenodd" } },
        { type: "path", props: { d: GHOST_PATHS.pupil, fill: "#c0fe04", fillRule: "evenodd" } },
      ],
    },
  };
}

/** satori に渡す 1200×630 ダーク固定 OGP カード要素を組み立てる。 */
export function buildOgCard(input: OgCardInput) {
  const fitted = input.fitted ?? fitTitle(input.title, OG_LEFT_WIDTH);
  const category = input.category?.trim();
  const metaText = category ? `${input.date}  ·  ${category.toUpperCase()}` : input.date;

  return {
    type: "div",
    props: {
      style: {
        display: "flex",
        // satori 0.67+ は既定が content-box のため、padding 込みの 1200x630 に固定する
        boxSizing: "border-box",
        width: OG_WIDTH,
        height: OG_HEIGHT,
        backgroundColor: "#000000",
        color: "#ffffff",
        padding: OG_PADDING,
        justifyContent: "space-between",
        alignItems: "stretch",
        fontFamily: "D-DIN, Noto Sans JP",
      },
      children: [
        {
          type: "div",
          props: {
            style: {
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              width: OG_LEFT_WIDTH,
            },
            children: [
              {
                type: "div",
                props: {
                  style: { display: "flex", alignItems: "center", gap: 16 },
                  children: [
                    ghostNode(42),
                    {
                      type: "div",
                      props: {
                        style: {
                          fontFamily: "D-DIN, Noto Sans JP",
                          fontWeight: 700,
                          fontSize: 34,
                          letterSpacing: "0.06em",
                          textTransform: "uppercase",
                        },
                        children: input.siteTitle,
                      },
                    },
                  ],
                },
              },
              {
                type: "div",
                props: {
                  style: {
                    display: "flex",
                    flexDirection: "column",
                    fontFamily: "D-DIN, Noto Sans JP",
                    fontWeight: 700,
                    fontSize: fitted.fontSize,
                    lineHeight: 1.25,
                    color: "#ffffff",
                  },
                  children: fitted.lines.map((line) => ({
                    type: "div",
                    props: {
                      style: { display: "flex", whiteSpace: "nowrap" },
                      children: line,
                    },
                  })),
                },
              },
              {
                type: "div",
                props: {
                  style: { display: "flex", alignItems: "center", gap: 18 },
                  children: [
                    { type: "div", props: { style: { width: 48, height: 6, backgroundColor: "#c0fe04" } } },
                    {
                      type: "div",
                      props: {
                        style: {
                          fontFamily: "JetBrains Mono, Noto Sans JP",
                          fontWeight: 400,
                          fontSize: 22,
                          color: "#8a8a8a",
                          letterSpacing: "0.08em",
                        },
                        children: metaText,
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
        {
          type: "div",
          props: {
            style: {
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              alignItems: "flex-end",
              width: OG_RIGHT_WIDTH,
            },
            children: [
              { type: "div", props: { style: { height: 24 } } },
              ghostNode(270),
              {
                type: "div",
                props: {
                  style: {
                    fontFamily: "JetBrains Mono",
                    fontWeight: 400,
                    fontSize: 20,
                    color: "#8a8a8a",
                    letterSpacing: "0.04em",
                  },
                  children: input.host,
                },
              },
            ],
          },
        },
      ],
    },
  };
}
