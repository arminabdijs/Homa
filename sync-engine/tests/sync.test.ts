import { describe, expect, it } from "vitest";

function validate(body: Record<string, unknown>) {
  const videoId = String(body.videoId || "");
  const deviceId = String(body.deviceId || "");
  const eventId = String(body.eventId || "");
  const positionSec = Number(body.positionSec);
  const durationSec = Number(body.durationSec);
  const expectedRevision = Number(body.expectedRevision);
  const status = String(body.status || "paused");
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return "INVALID_VIDEO_ID";
  if (!/^[a-zA-Z0-9_-]{8,100}$/.test(deviceId)) return "INVALID_DEVICE_ID";
  if (!/^[a-zA-Z0-9_-]{12,120}$/.test(eventId)) return "INVALID_EVENT_ID";
  if (!Number.isFinite(positionSec) || positionSec < 0 || positionSec > 86400) return "INVALID_POSITION";
  if (!Number.isFinite(durationSec) || durationSec < 0 || durationSec > 86400) return "INVALID_DURATION";
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return "INVALID_REVISION";
  if (!["playing", "paused", "buffering", "ended"].includes(status)) return "INVALID_STATUS";
  return { positionSec: durationSec > 0 ? Math.min(positionSec, durationSec) : positionSec, durationSec, expectedRevision };
}

describe("playback request validation", () => {
  const valid = { videoId: "abcdefghijk", deviceId: "device_123456", eventId: "event_123456789", positionSec: 12, durationSec: 100, expectedRevision: 0, status: "playing" };
  it("accepts a valid initial progress write", () => expect(validate(valid)).toMatchObject({ positionSec: 12, expectedRevision: 0 }));
  it("rejects malformed YouTube IDs", () => expect(validate({ ...valid, videoId: "bad" })).toBe("INVALID_VIDEO_ID"));
  it("rejects negative positions", () => expect(validate({ ...valid, positionSec: -1 })).toBe("INVALID_POSITION"));
  it("clamps positions to the duration", () => expect(validate({ ...valid, positionSec: 120 })).toMatchObject({ positionSec: 100 }));
  it("rejects stale/non-integer revisions", () => expect(validate({ ...valid, expectedRevision: 1.5 })).toBe("INVALID_REVISION"));
  it("rejects unknown player states", () => expect(validate({ ...valid, status: "mystery" })).toBe("INVALID_STATUS"));
});
