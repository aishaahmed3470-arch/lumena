import { describe, it, expect } from "vitest";
import { encodeXdrToUrFrames, decodeUrFrames } from "../stellar/airgap";

const XDR = "AAAAAgAAAAB".repeat(250); // ~2.7KB base64-like payload

describe("stellar/airgap", () => {
  it("chunks and reassembles a payload", () => {
    const frames = encodeXdrToUrFrames(XDR);
    expect(frames.length).toBe(Math.ceil(XDR.length / 512));
    expect(frames[0]).toMatch(/^ur:lumen-tx\/1-\d+\/[0-9a-f]{8}\//);
    expect(decodeUrFrames(frames)).toBe(XDR);
  });

  it("produces a single frame for short payloads", () => {
    const frames = encodeXdrToUrFrames("AAAA");
    expect(frames).toHaveLength(1);
    expect(decodeUrFrames(frames)).toBe("AAAA");
  });

  it("honours fragmentSize", () => {
    expect(encodeXdrToUrFrames("abcdefghij", { fragmentSize: 3 })).toHaveLength(4);
  });

  it("honours maxFrameLength", () => {
    const frames = encodeXdrToUrFrames(XDR, { maxFrameLength: 200 });
    for (const f of frames) expect(f.length).toBeLessThanOrEqual(200);
    expect(decodeUrFrames(frames)).toBe(XDR);
  });

  it("validates encoder input and options", () => {
    expect(() => encodeXdrToUrFrames("")).toThrow(/non-empty/);
    expect(() => encodeXdrToUrFrames("a", { fragmentSize: 0 })).toThrow(/fragmentSize/);
    expect(() => encodeXdrToUrFrames("a", { fragmentSize: 1.5 })).toThrow(/fragmentSize/);
    expect(() => encodeXdrToUrFrames("a", { maxFrameLength: -1 })).toThrow(/maxFrameLength/);
    expect(() => encodeXdrToUrFrames("a", { maxFrameLength: 10 })).toThrow(/too small/);
  });

  it("reassembles out-of-order frames", () => {
    const frames = encodeXdrToUrFrames(XDR, { fragmentSize: 100 });
    const shuffled = [...frames].reverse();
    expect(decodeUrFrames(shuffled)).toBe(XDR);
  });

  it("reports missing frames", () => {
    const frames = encodeXdrToUrFrames(XDR, { fragmentSize: 100 });
    const partial = frames.filter((_, i) => i !== 1 && i !== 3);
    expect(() => decodeUrFrames(partial)).toThrow(/missing frame\(s\): 2, 4/);
  });

  it("rejects duplicate frames", () => {
    const frames = encodeXdrToUrFrames("abcdef", { fragmentSize: 2 });
    expect(() => decodeUrFrames([frames[0], frames[0], frames[1]])).toThrow(/duplicate/);
  });

  it("detects checksum mismatch on tampered payload", () => {
    const frames = encodeXdrToUrFrames("abcdef", { fragmentSize: 3 });
    frames[1] = frames[1].replace(/def$/, "xyz");
    expect(() => decodeUrFrames(frames)).toThrow(/checksum mismatch/);
  });

  it("rejects inconsistent checksum and total across frames", () => {
    const a = encodeXdrToUrFrames("abcdef", { fragmentSize: 3 });
    const b = encodeXdrToUrFrames("uvwxyz", { fragmentSize: 3 });
    expect(() => decodeUrFrames([a[0], b[1]])).toThrow(/inconsistent checksum/);
    const c = encodeXdrToUrFrames("abcdefghi", { fragmentSize: 3 });
    expect(() => decodeUrFrames([a[0], c[1]])).toThrow(/inconsistent total/);
  });

  it("rejects malformed frames", () => {
    expect(() => decodeUrFrames([])).toThrow(/no frames/);
    expect(() => decodeUrFrames(["foo"])).toThrow(/not a valid/);
    expect(() => decodeUrFrames(["ur:lumen-tx/1-1"])).toThrow(/missing metadata/);
    expect(() => decodeUrFrames(["ur:lumen-tx/1-1/abc"])).toThrow(/missing checksum/);
    expect(() => decodeUrFrames(["ur:lumen-tx/1/00000000/x"])).toThrow(/malformed sequence/);
    expect(() => decodeUrFrames(["ur:lumen-tx/0-1/00000000/x"])).toThrow(/invalid sequence/);
    expect(() => decodeUrFrames(["ur:lumen-tx/1-0/00000000/x"])).toThrow(/invalid total/);
    expect(() => decodeUrFrames(["ur:lumen-tx/2-1/00000000/x"])).toThrow(/exceeds total/);
    expect(() => decodeUrFrames(["ur:lumen-tx/1-1/ZZZZ/x"])).toThrow(/checksum format/);
  });

  it("handles non-ASCII payload checksums", () => {
    const frames = encodeXdrToUrFrames("héllo€😀", { fragmentSize: 2 });
    expect(decodeUrFrames(frames)).toBe("héllo€😀");
  });
});
