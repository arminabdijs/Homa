import { idbGet, idbSet, uid } from "./storage";

const BLOB_PREFIX = "sb_media_blob_";
const objectUrlCache = new Map<string, string>();

export function detectLocalMediaKind(file: File): "local-audio" | "local-video" {
  if (file.type.startsWith("video/") || /\.(mp4|webm|mkv|mov|m4v)$/i.test(file.name)) {
    return "local-video";
  }
  return "local-audio";
}

export function cleanFileTitle(name: string): string {
  return name.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim() || name;
}

export async function saveLocalMediaFile(file: File): Promise<{ blobKey: string; kind: "local-audio" | "local-video"; title: string; mimeType: string }> {
  const blobKey = `${BLOB_PREFIX}${uid("m")}`;
  await idbSet(blobKey, file);
  const url = URL.createObjectURL(file);
  objectUrlCache.set(blobKey, url);
  return {
    blobKey,
    kind: detectLocalMediaKind(file),
    title: cleanFileTitle(file.name),
    mimeType: file.type || (detectLocalMediaKind(file) === "local-video" ? "video/mp4" : "audio/mpeg"),
  };
}

export async function getLocalMediaUrl(blobKey: string): Promise<string | null> {
  if (!blobKey) return null;
  const cached = objectUrlCache.get(blobKey);
  if (cached) return cached;
  const blob = await idbGet<Blob | File | null>(blobKey);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  objectUrlCache.set(blobKey, url);
  return url;
}

export async function deleteLocalMediaFile(blobKey?: string) {
  if (!blobKey) return;
  const cached = objectUrlCache.get(blobKey);
  if (cached) {
    URL.revokeObjectURL(cached);
    objectUrlCache.delete(blobKey);
  }
  await idbSet(blobKey, null);
}
