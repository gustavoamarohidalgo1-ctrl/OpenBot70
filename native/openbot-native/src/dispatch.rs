use crate::library::{self, Next};
use std::env::consts::{DLL_PREFIX, DLL_SUFFIX};
use std::ffi::{CStr, CString, c_char};
use std::panic::catch_unwind;
use std::path::{PathBuf, absolute};
use std::ptr;
use std::sync::RwLock;

mod adapter;
pub(crate) mod browser;
mod messaging;
mod operation;
mod projection;
mod protocol;
mod tools;

const INITIAL_BYTES: usize = 64 * 1024;
const RETRY_BYTES: usize = 1024 * 1024;
const MAX_BYTES: usize = 16 * 1024 * 1024;
const MEDIUM_BYTES: usize = 8 * 1024 * 1024;
const LARGE_BYTES: usize = 64 * 1024 * 1024;
const GROW: i32 = 2;

enum Encoding {
    Ascii,
    Utf8,
    Slack,
    Telegram,
    TextWithBom,
}

impl Encoding {
    fn accepts(&self, input: &CStr) -> bool {
        if input.to_bytes().is_ascii() {
            return true;
        }
        let Ok(text) = input.to_str() else {
            return false;
        };
        match self {
            Self::Ascii => false,
            Self::Utf8 => true,
            Self::Slack => text.chars().all(|c| c.is_ascii() || c == '\u{e001}'),
            Self::Telegram => text
                .chars()
                .all(|c| c.is_ascii() || matches!(c, '\u{e000}' | '\u{2060}')),
            Self::TextWithBom => text.chars().all(|c| c.is_ascii() || c == '\u{feff}'),
        }
    }
}

enum Output {
    Fixed,
    FixedMiB,
    RetryOnce,
    Doubling,
    Medium,
    Large,
    Merge,
    Pixels,
    PixelsGrowing,
}

impl Output {
    fn first_size(&self, input: &CStr) -> Option<usize> {
        Some(match self {
            Self::Pixels | Self::PixelsGrowing => {
                let text = input.to_str().ok()?;
                let units = if text.is_ascii() {
                    text.len()
                } else {
                    text.encode_utf16().count()
                };
                units.checked_mul(2)?.max(INITIAL_BYTES)
            }
            Self::FixedMiB | Self::Merge => RETRY_BYTES,
            _ => INITIAL_BYTES,
        })
    }

    fn next_size(&self, size: usize, initial: usize) -> Option<usize> {
        match self {
            Self::Fixed | Self::FixedMiB => None,
            Self::RetryOnce if size == INITIAL_BYTES => Some(RETRY_BYTES),
            Self::Medium | Self::Large if size == INITIAL_BYTES => Some(RETRY_BYTES),
            Self::Medium | Self::Large | Self::Merge if size == RETRY_BYTES => Some(MEDIUM_BYTES),
            Self::Large | Self::Merge if size == MEDIUM_BYTES => Some(LARGE_BYTES),
            Self::Pixels if size == initial => size.checked_mul(4),
            Self::Doubling | Self::PixelsGrowing if size < MAX_BYTES => Some(size * 2),
            _ => None,
        }
    }
}

struct Binding {
    path: PathBuf,
    stem: String,
    next: Next,
}

static BINDINGS: RwLock<Vec<Binding>> = RwLock::new(Vec::new());

fn bind(path: PathBuf, stem: &str) -> Option<u32> {
    let path = absolute(path).ok()?;
    if !path.is_file() {
        return None;
    }
    let mut bindings = BINDINGS.write().ok()?;
    if let Some(index) = bindings
        .iter()
        .position(|entry| entry.path == path && entry.stem == stem)
    {
        return u32::try_from(index + 1).ok();
    }
    let id = u32::try_from(bindings.len() + 1).ok()?;
    let next = library::load(&path, stem)?;
    bindings.push(Binding {
        path,
        stem: stem.to_owned(),
        next,
    });
    Some(id)
}

fn resolve(stem: &str, configured: &str, directories: [&str; 3]) -> Option<u32> {
    if !stem.starts_with("openbot_")
        || !stem
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
    {
        return None;
    }
    let name = format!("{DLL_PREFIX}{stem}{DLL_SUFFIX}");
    let override_path = (!configured.is_empty()).then(|| PathBuf::from(configured));
    let defaults = directories
        .into_iter()
        .filter(|dir| !dir.is_empty())
        .map(|dir| PathBuf::from(dir).join(&name));
    override_path
        .into_iter()
        .chain(defaults)
        .find_map(|path| bind(path, stem))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_bind_ascii_v1(
    stem: *const c_char,
    configured: *const c_char,
    packaged: *const c_char,
    development: *const c_char,
    working: *const c_char,
) -> u32 {
    catch_unwind(|| {
        if [stem, configured, packaged, development, working].contains(&ptr::null()) {
            return None;
        }
        let [stem, configured, packaged, development, working] =
            [stem, configured, packaged, development, working]
                .map(|p| unsafe { CStr::from_ptr(p) }.to_str().ok());
        resolve(stem?, configured?, [packaged?, development?, working?])
    })
    .ok()
    .flatten()
    .unwrap_or(0)
}

fn request(id: u32, input: &CStr, encoding: Encoding, output: Output) -> Option<CString> {
    if !encoding.accepts(input) {
        return None;
    }
    let index = id.checked_sub(1)? as usize;
    let next = BINDINGS.read().ok()?.get(index)?.next;
    let initial = output.first_size(input)?;
    let mut size = initial;
    loop {
        let mut out = Vec::new();
        out.try_reserve_exact(size).ok()?;
        out.resize(size, 0u8);
        let code = unsafe { next(input.as_ptr(), out.as_mut_ptr().cast(), size) };
        match code {
            0 => {
                if let Some(end) = out.iter().position(|byte| *byte == 0) {
                    out.truncate(end);
                }
                return CString::new(out).ok();
            }
            GROW => size = output.next_size(size, initial)?,
            _ => return None,
        }
    }
}

macro_rules! export_request {
    ($name:ident, $encoding:ident, $output:ident) => {
        #[unsafe(no_mangle)]
        pub unsafe extern "C" fn $name(id: u32, input: *const c_char) -> *mut c_char {
            if input.is_null() {
                return ptr::null_mut();
            }
            catch_unwind(|| {
                request(
                    id,
                    unsafe { CStr::from_ptr(input) },
                    Encoding::$encoding,
                    Output::$output,
                )
            })
            .ok()
            .flatten()
            .map_or(ptr::null_mut(), CString::into_raw)
        }
    };
}

export_request!(openbot_native_request_ascii_v1, Ascii, Doubling);
export_request!(openbot_native_request_ascii_fixed_v1, Ascii, Fixed);
export_request!(openbot_native_request_ascii_8m_v1, Ascii, Medium);
export_request!(openbot_native_request_utf8_8m_v1, Utf8, Medium);
export_request!(openbot_native_request_utf8_64m_v1, Utf8, Large);
export_request!(openbot_native_request_utf8_merge_v1, Utf8, Merge);
export_request!(openbot_native_request_ascii_slack_v1, Slack, Doubling);
export_request!(openbot_native_request_ascii_telegram_v1, Telegram, Doubling);
export_request!(openbot_native_request_ascii_bom_v1, TextWithBom, Doubling);
export_request!(openbot_native_request_ascii_retry_v1, Ascii, RetryOnce);
export_request!(openbot_native_request_utf8_fixed_v1, Utf8, Fixed);
export_request!(openbot_native_request_utf8_fixed_1m_v1, Utf8, FixedMiB);
export_request!(openbot_native_request_utf8_retry_v1, Utf8, RetryOnce);
export_request!(openbot_native_request_utf8_growing_v1, Utf8, Doubling);
export_request!(openbot_native_request_utf8_pixels_v1, Utf8, Pixels);
export_request!(
    openbot_native_request_utf8_pixels_growing_v1,
    Utf8,
    PixelsGrowing
);

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_release_v1(output: *mut c_char) {
    if !output.is_null() {
        drop(unsafe { CString::from_raw(output) });
    }
}
