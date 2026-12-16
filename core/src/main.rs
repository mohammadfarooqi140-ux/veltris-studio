//! Persistent NDJSON: bounded read; one response per non-empty line; stdout is protocol-only.
use serde_json::{json, Value};
use std::io::{self, BufRead, Read, Write};
use veltris_core::Engine;
const LINE: usize = 16 * 1024 * 1024;
fn main() -> io::Result<()> {
    let mut engine = Engine::new();
    let mut input = io::stdin().lock();
    let mut output = io::BufWriter::new(io::stdout().lock());
    let mut buf = Vec::new();
    loop {
        buf.clear();
        let n = input
            .by_ref()
            .take((LINE + 1) as u64)
            .read_until(b'\n', &mut buf)?;
        if n == 0 {
            break;
        }
        let response = if n > LINE {
            while !buf.ends_with(b"\n") {
                buf.clear();
                if input.by_ref().take(65536).read_until(b'\n', &mut buf)? == 0 {
                    break;
                }
            }
            json!({"id":null,"ok":false,"error":{"code":"request_too_large","message":"16 MiB per line limit"}})
        } else {
            let bytes = buf.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(&buf);
            if bytes.iter().all(u8::is_ascii_whitespace) {
                continue;
            }
            match serde_json::from_slice::<Value>(bytes) {
                Ok(request) => engine.process(request),
                Err(e) => {
                    json!({"id":null,"ok":false,"error":{"code":"invalid_json","message":e.to_string()}})
                }
            }
        };
        serde_json::to_writer(&mut output, &response)?;
        output.write_all(b"\n")?;
        output.flush()?;
    }
    Ok(())
}
