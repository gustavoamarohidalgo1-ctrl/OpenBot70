use serde_json::{Value, json};
use std::ffi::{CStr, CString, c_char};
use std::panic::catch_unwind;
use std::ptr;

const SETTLED_DISTANCE: isize = 1024;
const LONGEST_TAIL: usize = 8192;
const LONGEST_PEM_BLOCK: usize = 20_000;
const PEM_START: &[u16] = &[
    b'-' as u16,
    b'-' as u16,
    b'-' as u16,
    b'-' as u16,
    b'-' as u16,
    b'B' as u16,
    b'E' as u16,
    b'G' as u16,
    b'I' as u16,
    b'N' as u16,
    b' ' as u16,
];
const PEM_END: &[u16] = &[
    b'-' as u16,
    b'-' as u16,
    b'-' as u16,
    b'-' as u16,
    b'-' as u16,
    b'E' as u16,
    b'N' as u16,
    b'D' as u16,
    b' ' as u16,
];
const PEM_DASHES: &[u16] = &[
    b'-' as u16,
    b'-' as u16,
    b'-' as u16,
    b'-' as u16,
    b'-' as u16,
];

fn find_units(haystack: &[u16], needle: &[u16], from: usize) -> Option<usize> {
    if needle.is_empty() {
        return Some(from.min(haystack.len()));
    }
    if haystack.len() < needle.len() || from > haystack.len() - needle.len() {
        return None;
    }
    haystack[from..]
        .windows(needle.len())
        .position(|window| window == needle)
        .map(|offset| from + offset)
}

fn is_js_space_unit(unit: u16) -> bool {
    matches!(
        unit,
        0x0009..=0x000d
            | 0x0020
            | 0x00a0
            | 0x1680
            | 0x2000..=0x200a
            | 0x2028
            | 0x2029
            | 0x202f
            | 0x205f
            | 0x3000
            | 0xfeff
    )
}

fn last_space_end(units: &[u16], settled: usize, limit: isize) -> usize {
    let mut index = limit.min(units.len() as isize);
    let floor = settled as isize;
    while index > floor {
        if is_js_space_unit(units[(index - 1) as usize]) {
            return index as usize;
        }
        index -= 1;
    }
    settled
}

fn settle_limit(units: &[u16], settled: usize, distant: isize) -> isize {
    let mut start = find_units(units, PEM_START, settled);
    while let Some(found) = start {
        if found as isize >= distant {
            break;
        }
        let end_line = find_units(units, PEM_END, found);
        let close = end_line.and_then(|end| find_units(units, PEM_DASHES, end + PEM_END.len()));
        let end = match close {
            None => {
                return if units.len().saturating_sub(found) > LONGEST_PEM_BLOCK {
                    distant
                } else {
                    found as isize
                };
            }
            Some(close_index) => close_index + PEM_DASHES.len(),
        };
        if end as isize > distant {
            return found as isize;
        }
        start = find_units(units, PEM_START, end);
    }
    distant
}

fn settled_boundary(raw: &str, settled: usize) -> usize {
    let units: Vec<u16> = raw.encode_utf16().collect();
    let settled = settled.min(units.len());
    let distant = units.len() as isize - SETTLED_DISTANCE;
    let limit = settle_limit(&units, settled, distant);
    let boundary = last_space_end(&units, settled, limit);
    if boundary > settled || limit < distant || units.len().saturating_sub(settled) <= LONGEST_TAIL
    {
        return boundary;
    }
    distant.max(0) as usize
}

fn visible_end(tail: &str, hold_back: isize) -> usize {
    let units: Vec<u16> = tail.encode_utf16().collect();
    let limit = units.len() as isize - hold_back.max(0);
    last_space_end(&units, 0, limit)
}

fn handle(request: &Value) -> Option<Value> {
    match request.get("op")?.as_str()? {
        "settledBoundary" => {
            let raw = request.get("raw")?.as_str()?;
            let settled = request.get("settled")?.as_i64()?.max(0) as usize;
            Some(json!({ "boundary": settled_boundary(raw, settled) }))
        }
        "visibleEnd" => {
            let tail = request.get("tail")?.as_str()?;
            let hold_back = request.get("holdBack")?.as_i64()? as isize;
            Some(json!({ "end": visible_end(tail, hold_back) }))
        }
        _ => None,
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_reply_mask_v1(input: *const c_char) -> *mut c_char {
    if input.is_null() {
        return ptr::null_mut();
    }
    catch_unwind(|| {
        let raw = unsafe { CStr::from_ptr(input) }.to_bytes();
        let request: Value = serde_json::from_slice(raw).ok()?;
        let response = handle(&request)?;
        CString::new(serde_json::to_vec(&response).ok()?).ok()
    })
    .ok()
    .flatten()
    .map_or(ptr::null_mut(), CString::into_raw)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settled_boundary_stays_at_zero_for_short_text() {
        assert_eq!(settled_boundary("hello world ", 0), 0);
    }

    #[test]
    fn settled_boundary_advances_to_last_space_before_distant() {
        let text = "word ".repeat(300);
        let boundary = settled_boundary(&text, 0);
        assert!(boundary > 0);
        assert!(boundary <= text.len() - SETTLED_DISTANCE as usize);
        assert_eq!(text.as_bytes()[boundary - 1], b' ');
    }

    #[test]
    fn settled_boundary_holds_before_open_pem_block() {
        let prefix = "intro ";
        let pem = format!(
            "{prefix}-----BEGIN PRIVATE KEY-----\n{}\n",
            "A".repeat(2000)
        );
        assert_eq!(settled_boundary(&pem, 0), prefix.len());
    }

    #[test]
    fn settled_boundary_forces_progress_for_unspaced_long_tail() {
        let text = "a".repeat(LONGEST_TAIL + 50);
        assert_eq!(
            settled_boundary(&text, 0),
            text.len() - SETTLED_DISTANCE as usize
        );
    }

    #[test]
    fn visible_end_respects_hold_back_and_utf16_units() {
        let tail = "hello 🚀 world next";
        let end = visible_end(tail, 4);
        assert_eq!(end, "hello 🚀 world ".encode_utf16().count());
    }
}
