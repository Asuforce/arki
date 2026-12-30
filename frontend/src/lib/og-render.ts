import satori, { init as initSatori, type Font } from "satori/standalone";
import layoutWasm from "satori/layout.wasm?module";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm?module";
import ddinDataUrl from "../assets/fonts/D-DIN-Bold.ttf?inline";
import jbMonoDataUrl from "../assets/fonts/JetBrainsMono-Regular.ttf?inline";
import {
  buildOgCard,
  buildOgSubsetSource,
  fetchGoogleFontSubset,
  fitTitle,
  loadEmojiDataUri,
  OG_HEIGHT,
  OG_LEFT_WIDTH,
  OG_WIDTH,
  type OgCardInput,
} from "./og";

function dataUrlToBuffer(dataUrl: string): ArrayBuffer {
  const comma = dataUrl.indexOf(",");
  if (comma === -1) throw new Error("Invalid font data URL");
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

interface RuntimeAssets {
  ddin: ArrayBuffer;
  jbmono: ArrayBuffer;
}

let satoriInitPromise: Promise<void> | null = null;
let resvgInitPromise: Promise<void> | null = null;
let cachedFonts: RuntimeAssets | null = null;

async function ensureInitialized(): Promise<RuntimeAssets> {
  if (!satoriInitPromise) {
    satoriInitPromise = initSatori(layoutWasm).catch((error) => {
      satoriInitPromise = null;
      throw error;
    });
  }
  if (!resvgInitPromise) {
    resvgInitPromise = initWasm(resvgWasm).catch((error) => {
      // 初期化済みエラーの場合は成功扱いで保持し、再試行時の恒久失敗を防ぐ
      if (error instanceof Error && /already initialized/i.test(error.message)) return;
      resvgInitPromise = null;
      throw error;
    });
  }
  await Promise.all([satoriInitPromise, resvgInitPromise]);
  if (!cachedFonts) {
    cachedFonts = {
      ddin: dataUrlToBuffer(ddinDataUrl),
      jbmono: dataUrlToBuffer(jbMonoDataUrl),
    };
  }
  return cachedFonts;
}

/** 記事 OGP カードを 1200×630 PNG バイト列として生成する。 */
export async function renderOgPng(input: OgCardInput): Promise<Uint8Array> {
  const assets = await ensureInitialized();
  const fitted = fitTitle(input.title, OG_LEFT_WIDTH);
  const subsetSource = buildOgSubsetSource({
    lines: fitted.lines,
    siteTitle: input.siteTitle,
    category: input.category,
  });
  const jpFont = await fetchGoogleFontSubset(subsetSource);

  const fonts: Font[] = [
    { name: "D-DIN", data: assets.ddin, weight: 700, style: "normal" },
    { name: "JetBrains Mono", data: assets.jbmono, weight: 400, style: "normal" },
  ];
  if (jpFont) {
    fonts.push({ name: "Noto Sans JP", data: jpFont, weight: 700, style: "normal" });
  }

  const card = buildOgCard({ ...input, fitted });
  const svg = await satori(card as unknown as Parameters<typeof satori>[0], {
    width: OG_WIDTH,
    height: OG_HEIGHT,
    fonts,
    loadAdditionalAsset: async (code, segment) => {
      if (code === "emoji") return loadEmojiDataUri(segment);
      return "";
    },
  });

  const resvg = new Resvg(svg, { fitTo: { mode: "width", value: OG_WIDTH } });
  try {
    const image = resvg.render();
    try {
      return image.asPng();
    } finally {
      image.free();
    }
  } finally {
    resvg.free();
  }
}
