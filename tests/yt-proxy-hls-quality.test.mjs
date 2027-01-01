test("browser comment recovery preserves original language when Worker returns empty", async () => {
  const source = await readFile(
    new URL("../src/lib/youtube.ts", import.meta.url),
    "utf8",
  );
  const fn = source.slice(
    source.indexOf("export async function fetchYouTubeComments("),
    source.indexOf("export async function fetchYouTubeCommentReplies("),
  );
  assert.match(fn, /Public Piped mirrors and the configured Worker race each other/);
  assert.match(fn, /PUBLIC_PIPED_INSTANCES\.slice\(0, 4\)/);
  assert.match(fn, /String\(c\.commentText \?\? c\.text \?\? ""\)\.trim\(\)/);
  assert.doesNotMatch(fn, /translateSingleBatchHybrid|translateSubtitleCuesProgressively/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import worker from "../cloudflare-worker/yt-proxy.js";

const allQualitiesManifest = [
  "#EXTM3U",
  "#EXT-X-VERSION:3",
  "#EXT-X-STREAM-INF:BANDWIDTH=4800000,RESOLUTION=1920x1080",
  "1080.m3u8",
  "#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720",
  "720.m3u8",
  "#EXT-X-STREAM-INF:BANDWIDTH=1400000,RESOLUTION=854x480",
  "480.m3u8",
  "#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360",
  "360.m3u8",
  "",
].join("\n");

async function requestHlsManifest(t, manifest) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(manifest, {
      status: 200,
      headers: { "Content-Type": "application/vnd.apple.mpegurl" },
    });
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const target = "https://manifest.googlevideo.com/test/master.m3u8";
  const requestUrl =
    "https://homa.example/api/hls?url=" +
    encodeURIComponent(target) +
    "&targetH=720";
  const response = await worker.fetch(new Request(requestUrl), {});
  assert.equal(response.status, 200);
  return response.text();
}

test("HLS targetH prefers 720p and retains lower levels for adaptive fallback", async (t) => {
  const output = await requestHlsManifest(t, allQualitiesManifest);

  assert.match(output, /RESOLUTION=1280x720/);
  assert.match(output, /RESOLUTION=854x480/);
  assert.match(output, /RESOLUTION=640x360/);
  assert.doesNotMatch(output, /RESOLUTION=1920x1080/);
});

test("HLS targetH selects 480p when 720p is unavailable", async (t) => {
  const manifest = allQualitiesManifest
    .replace(/#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720\n720\.m3u8\n/, "");
  const output = await requestHlsManifest(t, manifest);

  assert.match(output, /RESOLUTION=854x480/);
  assert.match(output, /RESOLUTION=640x360/);
  assert.doesNotMatch(output, /RESOLUTION=1920x1080/);
});

test("HLS targetH preserves the full manifest and Auto when neither preferred tier exists", async (t) => {
  const manifest = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    "#EXT-X-STREAM-INF:BANDWIDTH=4800000,RESOLUTION=1920x1080",
    "1080.m3u8",
    "#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360",
    "360.m3u8",
    "",
  ].join("\n");
  const output = await requestHlsManifest(t, manifest);

  assert.match(output, /RESOLUTION=1920x1080/);
  assert.match(output, /RESOLUTION=640x360/);
});

test("fullscreen preserves foreground aspect ratio and never stretches the live ambient frame", async () => {
  const player = await readFile(
    new URL("../src/components/media/SmartMediaPlayer.tsx", import.meta.url),
    "utf8",
  );

  assert.ok(player.includes("ambientCanvasRef"));
  assert.ok(player.includes('canvas.getContext("2d", { alpha: true })'));
  assert.ok(player.includes("ctx.drawImage(media, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, width, height)"));
  assert.ok(player.includes("object-contain"));
  assert.ok(player.includes("onClick={toggleVideoFitMode}"));
  assert.ok(player.indexOf("onClick={handleInstantPiP}") < player.indexOf("onClick={toggleVideoFitMode}"));
  assert.ok(player.includes('videoFitMode === "cover" ? "object-cover" : "object-contain"'));
  assert.ok(player.includes("qualityLockEnabledRef.current"));
  assert.ok(player.includes("hls.loadLevel = bestIdx"));
  assert.ok(player.includes("hls.nextLevel = bestIdx"));
  assert.ok(player.includes("hls.currentLevel = bestIdx"));
  assert.ok(player.includes("hls.currentLevel = pinnedLevel"));
  assert.ok(player.includes("const hasPlayable = mpAudioOnly"));
  assert.ok(player.includes("Minimal pause dim only"));
  assert.ok(player.includes("bg-black/[0.005]"));
  assert.ok(!player.includes("bg-[#07080c]/72 backdrop-blur-[4px]"));
  assert.ok(player.includes("FRAG_LOAD_TIMEOUT"));
  assert.ok(player.includes("قفل کیفیت تصویر"));
  assert.ok(player.includes("bg-black/[0.005]"));
  assert.ok(!player.includes("bg-black/74 backdrop-blur-[5px]"));
  assert.ok(!player.includes("ctx.drawImage(media, 0, 0, width, height)"));
  assert.ok(!player.includes("object-fill"));
  assert.ok(!player.includes("z-[1] h-full w-full scale-110"));
  assert.ok(!player.includes("fsFillMode") && !player.includes("toggleFsFillMode"));
});

test("captions stay enabled and Persian is the only translation target", async () => {
  const player = await readFile(
    new URL("../src/components/media/SmartMediaPlayer.tsx", import.meta.url),
    "utf8",
  );
  const youtube = await readFile(
    new URL("../src/lib/youtube.ts", import.meta.url),
    "utf8",
  );

  assert.ok(player.includes('return "fa";'));
  assert.ok(player.includes('setTranslateLang("fa")'));
  assert.ok(player.includes('return localStorage.getItem(SUB_ENABLED_KEY) !== "0";'));
  assert.ok(player.includes('localStorage.setItem(SUB_ENABLED_KEY, next ? "1" : "0")'));
  assert.ok(player.includes('aria-pressed={subtitlesEnabled}'));
  assert.ok(player.includes('subtitlesEnabled ? "روشن" : "خاموش"'));
  assert.ok(player.includes('compact ? "w-7 h-7" : "w-8 h-8"'));
  assert.ok(!player.includes("زیرنویس فارسی همیشه روشن"));
  assert.ok(player.includes('filter((lang) => lang.code === "fa")'));
  assert.ok(youtube.includes('text: isFa && !isTextsAlreadyInTargetLangClient([c.text], tl, "") ? "" : c.text'));
  assert.ok(youtube.includes('translateSingleBatchHybrid(texts, tl, userProxyUrl, "auto")'));
  assert.ok(youtube.includes('isTextsAlreadyInTargetLangClient([translatedText], tl, "")'));
});


test("native YouTube playback falls back to the official iframe instead of remaining black", async () => {
  const player = await readFile(
    new URL("../src/components/media/SmartMediaPlayer.tsx", import.meta.url),
    "utf8",
  );
  assert.ok(player.includes('const [useEmbedFallback, setUseEmbedFallback] = useState(false)'));
  assert.ok(player.includes("const useOfficialEmbed = Boolean(isYouTube && useEmbedFallback)"));
  assert.ok(player.includes("setUseEmbedFallback(true)"));
  assert.ok(!player.includes("const useOfficialEmbed: boolean = false"));
  assert.ok(player.includes("hlsMediaRecoveryCountRef.current < 1"));
});

test("YouTube data loaders continue to public providers when Worker data is empty", async () => {
  const youtube = await readFile(
    new URL("../src/lib/youtube.ts", import.meta.url),
    "utf8",
  );
  const trending = youtube.slice(
    youtube.indexOf("export async function fetchTrendingVideos("),
    youtube.indexOf("/* =========================================================================\n   2. LIVE AUTOCOMPLETE"),
  );
  const search = youtube.slice(
    youtube.indexOf("export async function searchYouTubeFull("),
    youtube.indexOf("export async function searchYouTube(query:"),
  );
  const channel = youtube.slice(
    youtube.indexOf("export async function fetchYouTubeChannel("),
    youtube.indexOf("export async function fetchYouTubePlaylistItems("),
  );
  const streams = youtube.slice(
    youtube.indexOf("export async function resolveYouTubePlayable("),
  );

  assert.match(trending, /PUBLIC_PIPED_INSTANCES\.slice\(0, 4\)/);
  assert.match(trending, /PUBLIC_INVIDIOUS_INSTANCES\.slice\(0, 3\)/);
  assert.match(search, /PUBLIC_PIPED_INSTANCES\.slice\(0, 4\)/);
  assert.match(channel, /PUBLIC_PIPED_INSTANCES\.slice\(0, 3\)/);
  assert.match(streams, /PUBLIC_PIPED_INSTANCES\.slice\(0, 4\)/);
});

test("subscription feeds are not capped at 144 channels and refresh every batch", async () => {
  const view = await readFile(
    new URL("../src/views/YouTubeView.tsx", import.meta.url),
    "utf8",
  );
  const worker = await readFile(
    new URL("../cloudflare-worker/yt-proxy.js", import.meta.url),
    "utf8",
  );
  assert.ok(!view.includes(".slice(0, 144)"));
  assert.ok(view.includes("for (let c = 0; c < chunks.length; c += 2)"));
  assert.ok(view.includes("fetchSubscriptionsBatchFeed(ids, data.settings.ytProxyUrl, forceFresh)"));
  assert.ok(worker.includes('const forceFresh = url.searchParams.get("fresh") === "1"'));
  assert.ok(worker.includes("forceFresh ? 0 : 180"));
  assert.ok(worker.includes("forceFresh ? 0 : 300"));
  assert.ok(worker.includes("ids.map((cid) => fetchChannelRssVideos(cid, originBase, null))"));
  assert.ok(worker.includes("Promise.allSettled("));
});

test("a missing caption track does not override the user's enabled subtitle preference", async () => {
  const player = await readFile(
    new URL("../src/components/media/SmartMediaPlayer.tsx", import.meta.url),
    "utf8",
  );
  const handlerStart = player.indexOf("const handleToggleCC = async () => {");
  const handlerEnd = player.indexOf("// Only unclip iframe during an active/paused ad", handlerStart);
  assert.ok(handlerStart >= 0 && handlerEnd > handlerStart);
  const handler = player.slice(handlerStart, handlerEnd);
  const missingTrackMessage = handler.indexOf("زیرنویس قابل دریافت پیدا نشد");
  assert.ok(missingTrackMessage > 0);
  assert.ok(!handler.slice(missingTrackMessage).includes("updateSubtitlesEnabled(false)"));
});

test("subscriptions race the Worker and public channel feeds without serial four-channel waits", async () => {
  const youtube = await readFile(
    new URL("../src/lib/youtube.ts", import.meta.url),
    "utf8",
  );
  const start = youtube.indexOf("export async function fetchSubscriptionsBatchFeed(");
  const end = youtube.indexOf("export async function fetchWatchDetails(", start);
  const feed = youtube.slice(start, end);
  assert.ok(feed.includes("const workerTask = proxy ?"));
  assert.ok(feed.includes("const publicTask = (async () =>"));
  assert.ok(feed.includes("await Promise.any([workerTask, publicTask])"));
  assert.ok(feed.includes("i += 12"));
  assert.ok(!feed.includes("i += 4"));
});

test("comments retry once when watch metadata provides a targeted comments token", async () => {
  const view = await readFile(
    new URL("../src/views/YouTubeView.tsx", import.meta.url),
    "utf8",
  );
  const start = view.indexOf("const preCommentsToken =");
  const end = view.indexOf("// Complete Global Newest-to-Oldest Subscriptions Feed", start);
  const effect = view.slice(start, end);
  assert.ok(effect.includes('preCommentsToken ? "token" : "no-token"'));
  assert.ok(effect.includes("preCommentsToken, comments.length, commentsDisabled"));
  assert.ok(view.includes("تلاش مجدد برای دریافت نظرات"));
});

test("Top YouTube comments use Piped mirrors and preserve the original comment language", async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.includes("/nextpage/comments/abcdefghijk")) {
      return new Response(JSON.stringify({
        disabled: false, comments: [{ author: "Mina", commentId: "c2", commentText: "سلام دنیا" }], nextpage: "",
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (target.includes("/comments/abcdefghijk")) {
      return new Response(JSON.stringify({
        disabled: false,
        comments: [{
          author: "Kana", commentId: "c1", commentText: "こんにちは、世界！",
          commentedTime: "2 hours ago", likeCount: 7, thumbnail: "https://img.example/avatar.jpg",
          hearted: false, pinned: false, verified: true,
        }],
        nextpage: "page-two-token",
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    throw new Error("Unexpected comments request: " + target);
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const first = await worker.fetch(new Request("https://homa.example/api/comments/abcdefghijk?sort=top"), {});
  const firstJson = await first.json();
  assert.equal(firstJson.comments[0].text, "こんにちは、世界！");
  assert.equal(firstJson.comments[0].author, "Kana");
  assert.equal(firstJson.continuation, "piped:page-two-token");

  const second = await worker.fetch(new Request("https://homa.example/api/comments/abcdefghijk?sort=top&continuation=piped%3Apage-two-token"), {});
  const secondJson = await second.json();
  assert.equal(secondJson.comments[0].text, "سلام دنیا");
  assert.equal(secondJson.continuation, "");
});


test("playback and comments race the Worker with direct Piped recovery", async () => {
  const youtube = await readFile(
    new URL("../src/lib/youtube.ts", import.meta.url),
    "utf8",
  );
  const streams = youtube.slice(
    youtube.indexOf("export async function resolveYouTubePlayable("),
    youtube.indexOf("export interface SubscriptionUpdateSummary"),
  );
  const comments = youtube.slice(
    youtube.indexOf("export async function fetchYouTubeComments("),
    youtube.indexOf("export async function fetchYouTubeCommentReplies("),
  );
  const trending = youtube.slice(
    youtube.indexOf("export async function fetchTrendingVideos("),
    youtube.indexOf("/* =========================================================================\n   2. LIVE AUTOCOMPLETE"),
  );
  const search = youtube.slice(
    youtube.indexOf("export async function searchYouTubeFull("),
    youtube.indexOf("export async function searchYouTube("),
  );
  const channel = youtube.slice(
    youtube.indexOf("export async function fetchYouTubeChannel("),
    youtube.indexOf("export async function fetchYouTubePlaylistItems("),
  );
  assert.match(streams, /Start the Worker and public Piped recovery at the same time/);
  assert.match(streams, /Promise\.any\(candidates\)/);
  assert.match(streams, /6500/);
  assert.match(streams, /4000/);
  assert.match(streams, /wrapPipedMediaUrl/);
  assert.match(streams, /wrapPipedHlsUrl/);
  assert.match(streams, /workerMediaHostSuffixes/);
  assert.ok(streams.includes("const hasPreferredQuality = (d?.qualities || []).some"));
  assert.ok(streams.includes("Boolean(d?.hlsUrl || hasPreferredQuality || (!d?.qualities?.length && d?.videoUrl))"));
  assert.match(comments, /Public Piped mirrors and the configured Worker race each other/);
  assert.match(comments, /Promise\.any\(tasks\)/);
  assert.match(comments, /Never send a Piped continuation token to the Worker/);
  assert.ok(streams.includes("const preferredMuxed = muxedVideos.find"));
  assert.ok(streams.includes("!hlsUrl && !preferredMuxed"));
  assert.ok(trending.includes("cont ? [] : PUBLIC_PIPED_INSTANCES"));
  assert.ok(trending.includes("cont ? [] : PUBLIC_INVIDIOUS_INSTANCES"));
  assert.ok(search.includes('canUsePipedSearchFallback = !continuation && sort === "relevance"'));
  assert.ok(channel.includes('tab === "videos" || tab === "all"'));
});
