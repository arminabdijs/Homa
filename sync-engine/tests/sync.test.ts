import { describe, expect, it } from "vitest";
import { validateProgress } from "../src/index";

describe("playback request validation", () => {
  const valid = { videoId: "abcdefghijk", deviceId: "device_123456", eventId: "event_123456789", positionSec: 12, durationSec: 100, expectedRevision: 0, status: "playing" };
  it("accepts a valid initial progress write", () => expect(validateProgress(valid)).toMatchObject({ positionSec: 12, expectedRevision: 0, percent: 12 }));
  it("rejects malformed YouTube IDs", () => expect(validateProgress({ ...valid, videoId: "bad" })).toEqual({ error: "INVALID_VIDEO_ID" }));
  it("rejects negative positions", () => expect(validateProgress({ ...valid, positionSec: -1 })).toEqual({ error: "INVALID_POSITION" }));
  it("clamps positions to the duration", () => expect(validateProgress({ ...valid, positionSec: 120 })).toMatchObject({ positionSec: 100, percent: 100, completed: true }));
  it("rejects stale/non-integer revisions", () => expect(validateProgress({ ...valid, expectedRevision: 1.5 })).toEqual({ error: "INVALID_REVISION" }));
  it("rejects unknown player states", () => expect(validateProgress({ ...valid, status: "mystery" })).toEqual({ error: "INVALID_STATUS" }));
});
