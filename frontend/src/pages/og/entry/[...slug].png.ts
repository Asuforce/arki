import type { APIRoute } from "astro";
import { getPost } from "../../../lib/api";
import { PUBLIC_CACHE_CONTROL } from "../../../lib/edge-cache";
import { OG_FALLBACK_CACHE_CONTROL, OG_FALLBACK_PATH, resolveOgSlug } from "../../../lib/og";
import { renderOgPng } from "../../../lib/og-render";
import { formatDate, siteTitle } from "../../../lib/site";

function notFound(): Response {
  return new Response("Not Found", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

async function fallbackOg(origin: string): Promise<Response> {
  const fallbackUrl = new URL(OG_FALLBACK_PATH, origin);
  try {
    const res = await fetch(fallbackUrl.toString(), { signal: AbortSignal.timeout(3000) });
    if (res.ok) {
      const contentType = res.headers.get("content-type") ?? "";
      if (/^image\/png\b/i.test(contentType)) {
        const body = await res.arrayBuffer();
        return new Response(body, {
          status: 200,
          headers: {
            "Content-Type": contentType,
            "Cache-Control": OG_FALLBACK_CACHE_CONTROL,
          },
        });
      }
      console.error(`OG fallback unexpected content-type: ${contentType}`);
    }
  } catch (error) {
    console.error("OG fallback fetch failed:", error);
  }
  return new Response(null, {
    status: 302,
    headers: { Location: fallbackUrl.toString(), "Cache-Control": OG_FALLBACK_CACHE_CONTROL },
  });
}

/** HEAD ミス時は高コストな画像生成を行わず、メタ情報だけ返す（HIT 時は middleware が返す）。 */
export const HEAD: APIRoute = async ({ params, locals }) => {
  const slug = resolveOgSlug(params.slug);
  if (!slug) return notFound();

  const post = await getPost(slug);
  if (!post) return notFound();

  const isAdmin = Boolean(locals.isAdmin);
  return new Response(null, {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": isAdmin ? "private, no-store" : "no-store",
    },
  });
};

export const GET: APIRoute = async ({ params, url, locals }) => {
  const slug = resolveOgSlug(params.slug);
  if (!slug) return notFound();

  const post = await getPost(slug);
  if (!post) return notFound();

  try {
    const png = await renderOgPng({
      title: post.title,
      siteTitle,
      date: formatDate(post.published_at),
      category: post.categories[0],
      host: url.host,
    });
    const isAdmin = Boolean(locals.isAdmin);
    return new Response(new Uint8Array(png), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": isAdmin ? "private, no-store" : PUBLIC_CACHE_CONTROL,
      },
    });
  } catch (error) {
    console.error(`OG image generation failed for ${slug}:`, error);
    return fallbackOg(url.origin);
  }
};
