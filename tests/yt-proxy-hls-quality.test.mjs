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

test("fullscreen fills the viewport with live ambience while preserving the complete foreground video", async () => {
  const player = await readFile(
    new URL("../src/components/media/SmartMediaPlayer.tsx", import.meta.url),
    "utf8",
  );

  assert.match(player, /ambientCanvasRef/);
  assert.match(player, /ctx\\.drawImage\\(media, 0, 0, width, height\\)/);
  assert.match(player, /object-contain/);
  assert.doesNotMatch(player, /object-fill/);
  assert.doesNotMatch(player, /fsFillMode|toggleFsFillMode/);
  assert.doesNotMatch(player, /transform:\\s*\\x60scale\\(\\$\\{sx\\.toFixed/);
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

  assert.match(player, /function loadSavedSubTranslateLang\\(\\): string \\{[\\s\\S]*?return "fa";/);
  assert.match(player, /setTranslateLang\\("fa"\\)/);
  assert.match(player, /localStorage\\.setItem\\(SUB_ENABLED_KEY, "1"\\)/);
  assert.match(player, /filter\\(\\(lang\\) => lang\\.code === "fa"\\)/);
  assert.doesNotMatch(player, /<span>خاموش<\\/span>/);
  assert.match(youtube, /text: isFa && !isTextsAlreadyInTargetLangClient\\(\\[c\\.text\\], tl, ""\\) \\? "" : c\\.text/);
  assert.match(youtube, /translateSingleBatchHybrid\\(texts, tl, userProxyUrl, "auto"\\)/);
  assert.match(youtube, /isTextsAlreadyInTargetLangClient\\(\\[translatedText\\], tl, ""\\)/);
});
