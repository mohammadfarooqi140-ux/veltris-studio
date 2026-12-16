//! Portable original raster bytes. No file/URL resolution and no native image
//! decoder: the desktop importer decodes from a user-selected Blob only.
use crate::{keys, required, valid, Error, Result};
use serde_json::Value;

const MAX_BYTES: usize = 4 * 1024 * 1024;
pub fn validate(base: &Value) -> Result<()> {
    if base.is_null() {
        return Ok(());
    }
    keys(base, "mime width height data")?;
    let mime = required(base, "mime")?;
    let dims = ["width", "height"].map(|k| base[k].as_u64().unwrap_or(0) as usize);
    valid(
        dims.into_iter().all(|i| (1..=4096).contains(&i)),
        "master map dimensions outside 1..4096",
    )?;
    let data = required(base, "data")?.as_bytes();
    let pad = data.iter().rev().take_while(|&&b| b == b'=').count();
    valid(
        data.len() >= 16
            && data.len() <= MAX_BYTES.div_ceil(3) * 4
            && data.len() % 4 == 0
            && pad <= 2,
        "invalid master_base length",
    )?;
    let len = data.len() / 4 * 3 - pad;
    valid(len <= MAX_BYTES, "original raster exceeds 4 MiB")?;
    // Validate canonical base64 in one pass and retain only the header prefix.
    let mut header = Vec::with_capacity(len.min(262144));
    let (mut bits, mut value) = (0u8, 0u16);
    for &b in &data[..data.len() - pad] {
        let x = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return Err(Error::invalid("invalid master_base alphabet")),
        };
        value = (value << 6) | u16::from(x);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            if header.len() < 262144 {
                header.push((value >> bits) as u8);
            }
            value &= (1 << bits) - 1;
        }
    }
    valid(
        value == 0 && dimensions(mime, &header, len) == Some(dims),
        "master_base MIME/header/dimensions or padding mismatch",
    )
}

fn dimensions(mime: &str, b: &[u8], len: usize) -> Option<[usize; 2]> {
    let be16 = |i: usize| u16::from_be_bytes([b[i], b[i + 1]]) as usize;
    let le24 =
        |i: usize| usize::from(b[i]) + (usize::from(b[i + 1]) << 8) + (usize::from(b[i + 2]) << 16);
    match mime {
        "image/png" if b.len() >= 33 && b.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR") => Some([
            u32::from_be_bytes(b[16..20].try_into().ok()?) as usize,
            u32::from_be_bytes(b[20..24].try_into().ok()?) as usize,
        ]),
        "image/webp"
            if b.len() >= 25
                && &b[..4] == b"RIFF"
                && &b[8..12] == b"WEBP"
                && u32::from_le_bytes(b[4..8].try_into().ok()?) as usize + 8 == len =>
        {
            match &b[12..16] {
                b"VP8X" if b.len() >= 30 && b[20] & 2 == 0 => Some([1 + le24(24), 1 + le24(27)]),
                b"VP8L" if b[20] == 47 => {
                    let w = u32::from_le_bytes(b[21..25].try_into().ok()?);
                    Some([1 + (w & 16383) as usize, 1 + ((w >> 14) & 16383) as usize])
                }
                b"VP8 " if b.len() >= 30 && b[23..26] == [157, 1, 42] => Some([
                    (le24(26) & 16383),
                    (u16::from_le_bytes([b[28], b[29]]) & 16383) as usize,
                ]),
                _ => None,
            }
        }
        "image/jpeg" if b.starts_with(&[255, 216]) => {
            let mut i = 2;
            while i + 4 < b.len() && b[i] == 255 {
                while i < b.len() && b[i] == 255 {
                    i += 1;
                }
                if i + 3 > b.len() {
                    return None;
                }
                let tag = b[i];
                i += 1;
                let n = be16(i);
                if n < 2 || i + n > b.len() || tag == 217 || tag == 218 {
                    return None;
                }
                if matches!(tag,192..=195|197..=199|201..=203|205..=207) && n >= 8 {
                    return Some([be16(i + 5), be16(i + 3)]);
                }
                i += n;
            }
            None
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::validate;
    use serde_json::json;
    #[test]
    fn original_raster_guard() {
        let mut p = json!({"mime":"image/png","width":1,"height":1,
          "data":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aOsAAAAASUVORK5CYII="});
        assert!(validate(&p).is_ok());
        p["height"] = json!(2);
        assert!(validate(&p).is_err());
        p["height"] = json!(1);
        p["data"] = json!("http://untrusted");
        assert!(validate(&p).is_err());
    }
}

pub fn charge(m: &crate::model::Material) -> usize {
    ["master_base", "embedded_base"]
        .iter()
        .filter_map(|key| {
            m.extra
                .get(*key)
                .and_then(|b| b["data"].as_str())
                .map(str::len)
        })
        .sum()
}
