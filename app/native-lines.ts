/** Count bytes before decoding. Do not charge a neighboring reply to this one.
 * The cap is per UTF-8 payload, excluding LF, not a bound on process RSS.
 * A malformed, overlong or incomplete reply must never be used for an edit.
 */
export class NativeLines {
  private readonly decoder = new TextDecoder("utf-8", { fatal: true });
  private bytes = 0;
  private line = "";

  constructor(private readonly limit = 96 * 1024 * 1024) {}

  *feed(chunk: Uint8Array): Generator<string> {
    for (let start = 0; start < chunk.length;) {
      const lf = chunk.indexOf(10, start);
      const end = lf < 0 ? chunk.length : lf;
      this.bytes += end - start;
      if (this.bytes > this.limit)
        throw new Error("Native response exceeded " + this.limit + " bytes");
      this.line += this.decoder.decode(chunk.subarray(start, end), { stream: lf < 0 });
      if (lf < 0) return;
      const reply = this.line;
      this.line = "";
      this.bytes = 0;
      start = end + 1;
      yield reply;
    }
  }
}
