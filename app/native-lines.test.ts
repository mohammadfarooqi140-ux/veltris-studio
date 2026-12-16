import { test, expect } from "bun:test";
import { NativeLines } from "./native-lines";

test("native UTF-8 replies count payload bytes per LF, even across arbitrary splits", () => {
  const input = Buffer.from("\u96ea\nabc\n");
  for (let at=0; at<=input.length; at++) {
    const lines = new NativeLines(3);
    expect([...lines.feed(input.subarray(0,at)), ...lines.feed(input.subarray(at))]).toEqual(["\u96ea", "abc"]);
  }
  const bytes = new NativeLines(3);
  expect([...bytes.feed(Buffer.from("\u00e9"))]).toEqual([]);
  expect(() => [...bytes.feed(Buffer.from("\u00e9"))]).toThrow("exceeded 3 bytes");
});

test("an incomplete multibyte character cannot cross a reply boundary", () => {
  const bytes = new NativeLines(3);
  expect([...bytes.feed(new Uint8Array([0xf0]))]).toEqual([]);
  expect(() => [...bytes.feed(new Uint8Array([10]))]).toThrow();
});
