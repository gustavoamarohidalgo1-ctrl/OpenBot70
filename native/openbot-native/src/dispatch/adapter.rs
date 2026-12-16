use ring::digest::{SHA256, digest};
use serde_json::Value;
use std::collections::HashMap;
use std::ffi::{CStr, CString, c_char};
use std::panic::catch_unwind;
use std::ptr;
use std::sync::OnceLock;

struct Adapters {
    checksum: String,
    bindings: HashMap<String, (String, String)>,
}

fn adapters() -> Option<&'static Adapters> {
    static ADAPTERS: OnceLock<Option<Adapters>> = OnceLock::new();
    ADAPTERS
        .get_or_init(|| {
            let table: Value = serde_json::from_str(include_str!("../../adapters.json")).ok()?;
            let hash = digest(&SHA256, &serde_json::to_vec(&table).ok()?);
            let checksum = hash.as_ref().iter().map(|b| format!("{b:02x}")).collect();
            let mut bindings = HashMap::new();
            for (group, spec) in table.as_object()? {
                let entry = spec.as_object()?;
                if entry.len() != 1 {
                    return None;
                }
                let (mode, stem) = entry.iter().next()?;
                bindings.insert(group.clone(), (mode.clone(), stem.as_str()?.to_owned()));
            }
            Some(Adapters { checksum, bindings })
        })
        .as_ref()
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_native_adapters_v1() -> *mut c_char {
    catch_unwind(|| CString::new(adapters()?.checksum.as_str()).ok())
        .ok()
        .flatten()
        .map_or(ptr::null_mut(), CString::into_raw)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_bind_group_v1(
    group: *const c_char,
    mode: *const c_char,
    configured: *const c_char,
    packaged: *const c_char,
    development: *const c_char,
    working: *const c_char,
) -> u32 {
    catch_unwind(|| {
        let args = [group, mode, configured, packaged, development, working];
        if args.contains(&ptr::null()) {
            return None;
        }
        let [group, mode, configured, packaged, development, working] =
            args.map(|p| unsafe { CStr::from_ptr(p) }.to_str().ok());
        let (required, stem) = adapters()?.bindings.get(group?)?;
        if mode? != required {
            return None;
        }
        super::resolve(stem, configured?, [packaged?, development?, working?])
    })
    .ok()
    .flatten()
    .unwrap_or(0)
}
