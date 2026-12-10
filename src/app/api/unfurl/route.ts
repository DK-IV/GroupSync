import { NextResponse } from "next/server";
import { isPrivateOrReservedHost, sanitizeHttpUrl } from "@/utils/urlSafety";

const MAX_URL_LENGTH = 2048;
const FETCH_TIMEOUT_MS = 8000;

function truncateText(val: unknown, maxLen: number): string | undefined {
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 3)}...` : trimmed;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const rawUrl = searchParams.get("url")?.trim();

  if (!rawUrl) {
    return NextResponse.json({ error: 'Missing "url" parameter' }, { status: 400 });
  }

  if (rawUrl.length > MAX_URL_LENGTH) {
    return NextResponse.json({ error: "URL exceeds maximum allowed length" }, { status: 400 });
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return NextResponse.json({ error: "Invalid URL format" }, { status: 400 });
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return NextResponse.json({ error: "Only HTTP and HTTPS URLs are supported" }, { status: 400 });
  }

  if (parsed.username || parsed.password || isPrivateOrReservedHost(parsed.hostname)) {
    return NextResponse.json({ error: "URL host is not allowed" }, { status: 400 });
  }

  const normalizedUrl = parsed.toString();
  const host = parsed.hostname.toLowerCase();
  const isYouTube =
    host === "youtu.be" || host === "youtube.com" || host.endsWith(".youtube.com");

  try {
    // 1. YouTube oEmbed via noembed using strict hostname matching
    if (isYouTube) {
      const ytRes = await fetch(
        `https://noembed.com/embed?url=${encodeURIComponent(normalizedUrl)}`,
        { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
      );
      if (ytRes.ok) {
        const ytData = await ytRes.json();
        if (!ytData.error) {
          return NextResponse.json({
            title: truncateText(ytData.title, 300) || "YouTube Video",
            description: "YouTube Video",
            image_url: sanitizeHttpUrl(ytData.thumbnail_url),
            provider_name: "YouTube",
            url: normalizedUrl,
          });
        }
      }
    }

    // 2. Generic Fallback via Microlink
    const microlinkApi = `https://api.microlink.io?url=${encodeURIComponent(normalizedUrl)}`;
    const response = await fetch(microlinkApi, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      return NextResponse.json({ error: "Unable to unfurl the provided URL" }, { status: 502 });
    }

    const data = await response.json();

    if (data.status === "success" && data.data) {
      return NextResponse.json({
        title: truncateText(data.data.title, 300),
        description: truncateText(data.data.description, 1000),
        image_url: sanitizeHttpUrl(data.data.image?.url),
        provider_name: truncateText(data.data.publisher, 100),
        url: sanitizeHttpUrl(data.data.url) || normalizedUrl,
      });
    }

    return NextResponse.json({ error: "Unable to unfurl the provided URL" }, { status: 502 });
  } catch (error) {
    console.error("Error unfurling URL:", error);
    return NextResponse.json({ error: "Unable to unfurl the provided URL" }, { status: 502 });
  }
}
