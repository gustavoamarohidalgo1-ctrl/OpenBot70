use super::projection::{project_shape, selected, with_result};
use ring::digest::{SHA256, digest};
use serde_json::{Value, value::RawValue};
use std::collections::HashMap;
use std::ffi::{CStr, CString, c_char};
use std::panic::catch_unwind;
use std::ptr;
use std::sync::OnceLock;

struct Operation {
    op: String,
    unicode_op: Option<String>,
    keys: Option<Vec<String>>,
    slots: Option<Vec<String>>,
    kind: String,
    field: String,
    shape: Option<serde_json::Map<String, Value>>,
    guards: Vec<(usize, String)>,
}

impl Operation {
    fn parse(spec: &Value) -> Option<Self> {
        let keys = if let Some(args) = spec.get("args") {
            let args = args.as_object()?;
            Some(
                (0..args.len())
                    .map(|index| {
                        Some(
                            args.get(&index.to_string())?
                                .get("name")?
                                .as_str()?
                                .to_owned(),
                        )
                    })
                    .collect::<Option<Vec<_>>>()?,
            )
        } else if let Some(pick) = spec.get("pick") {
            Some(serde_json::from_value(pick.clone()).ok()?)
        } else if spec.get("input").is_some() {
            None
        } else {
            spec.get("fields")?.as_object()?;
            None
        };
        let slots = if let Some(slots) = spec.get("slots") {
            let slots = slots.as_object()?;
            let fields = spec.get("fields")?.as_object()?;
            if keys.is_some()
                || slots.is_empty()
                || slots.len() != fields.len()
                || [
                    "guards",
                    "preflight",
                    "copyRows",
                    "nulls",
                    "posix",
                    "guardedInput",
                    "unicodeOp",
                ]
                .iter()
                .any(|key| spec.get(*key).is_some())
            {
                return None;
            }
            let mut prefixes = Vec::with_capacity(slots.len());
            for index in 0..slots.len() {
                let field = slots.get(&index.to_string())?.as_object()?;
                let name = field.keys().next()?;
                if field.len() != 1
                    || !fields.contains_key(name)
                    || matches!(name.as_str(), "op" | "toJSON" | "__proto__")
                {
                    return None;
                }
                let prefix = format!(",{}:", serde_json::to_string(name).ok()?);
                if prefixes.contains(&prefix) {
                    return None;
                }
                prefixes.push(prefix);
            }
            Some(prefixes)
        } else {
            None
        };
        let result = spec.get("result")?.as_object()?;
        if result.len() != 1 {
            return None;
        }
        let (kind, field) = result.iter().next()?;
        let shape = if let Some(fields) = spec.get("shape") {
            let mut schema = serde_json::Map::new();
            for (key, definition) in fields.as_object()? {
                let definition = definition.as_object()?;
                if definition.len() != 1 {
                    return None;
                }
                let kind = definition.keys().next()?;
                schema.insert(key.clone(), Value::String(kind.clone()));
            }
            Some(schema)
        } else {
            None
        };
        Some(Self {
            op: serde_json::to_string(spec.get("op")?.as_str()?).ok()?,
            unicode_op: spec
                .get("unicodeOp")
                .map(serde_json::to_string)
                .transpose()
                .ok()?,
            keys: match keys {
                Some(keys) => Some(
                    keys.iter()
                        .map(|key| Some(format!(",{}:", serde_json::to_string(key).ok()?)))
                        .collect::<Option<_>>()?,
                ),
                None => None,
            },
            slots,
            kind: kind.clone(),
            field: match kind.as_str() {
                "reply" => field.as_object()?.keys().next()?.clone(),
                _ => field.as_str()?.to_owned(),
            },
            shape,
            guards: match spec.get("guards") {
                Some(guards) => guards
                    .as_object()?
                    .iter()
                    .map(|(key, rule)| Some((key.parse().ok()?, rule.as_str()?.to_string())))
                    .collect::<Option<_>>()?,
                None => Vec::new(),
            },
        })
    }
}

struct Catalog {
    checksum: String,
    groups: HashMap<String, HashMap<String, u32>>,
    entries: Vec<Operation>,
}

impl Catalog {
    fn find(&self, group: &str, name: &str) -> Option<u32> {
        self.groups.get(group)?.get(name).copied()
    }

    fn get(&self, handle: u32) -> Option<&Operation> {
        self.entries.get(handle.checked_sub(1)? as usize)
    }
}

fn catalog() -> Option<&'static Catalog> {
    static CATALOG: OnceLock<Option<Catalog>> = OnceLock::new();
    CATALOG
        .get_or_init(|| {
            let source: Value = serde_json::from_str(include_str!("../../operations.json")).ok()?;
            let hash = digest(&SHA256, &serde_json::to_vec(&source).ok()?);
            let checksum = hash
                .as_ref()
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect::<Vec<_>>()
                .concat();
            let mut groups = HashMap::new();
            let mut table = Vec::new();
            for (group, entries) in source.as_object()? {
                let mut operations = HashMap::new();
                for (name, spec) in entries.as_object()? {
                    table.push(Operation::parse(spec)?);
                    operations.insert(name.clone(), u32::try_from(table.len()).ok()?);
                }
                groups.insert(group.clone(), operations);
            }
            Some(Catalog {
                checksum,
                groups,
                entries: table,
            })
        })
        .as_ref()
}

#[unsafe(no_mangle)]
pub extern "C" fn openbot_native_catalog_v1() -> *mut c_char {
    catch_unwind(|| CString::new(catalog()?.checksum.as_str()).ok())
        .ok()
        .flatten()
        .map_or(ptr::null_mut(), CString::into_raw)
}

fn accepts(value: &RawValue, rule: &str) -> bool {
    let raw = value.get();
    match rule {
        "string" => raw.starts_with('"'),
        "nullableString" => raw == "null" || raw.starts_with('"'),
        "isDynamicRecord" => raw.starts_with('{'),
        "isOptionalScalar" => !raw.starts_with(['{', '[']),
        "boolean" => matches!(raw, "true" | "false"),
        "isFinite" => raw.parse::<f64>().is_ok_and(f64::is_finite),
        "isInteger" => raw.parse::<f64>().is_ok_and(|n| n.fract() == 0.0),
        "nonnegative" => raw
            .parse::<f64>()
            .is_ok_and(|n| n >= 0.0 && n.fract() == 0.0),
        _ => false,
    }
}

enum Arguments<'a> {
    Ordered(Vec<&'a RawValue>),
    Sparse(HashMap<&'a str, &'a RawValue>),
}

impl<'a> Arguments<'a> {
    fn parse(payload: &'a str, arity: usize) -> Option<Self> {
        if payload.starts_with('[') {
            let values: Vec<&RawValue> = serde_json::from_str(payload).ok()?;
            return (values.len() == arity).then_some(Self::Ordered(values));
        }
        Some(Self::Sparse(serde_json::from_str(payload).ok()?))
    }

    fn get(&self, index: usize) -> Option<&'a RawValue> {
        match self {
            Self::Ordered(values) => values.get(index).copied(),
            Self::Sparse(values) => values.get(index.to_string().as_str()).copied(),
        }
    }
}

fn build(operation: &Operation, payload: &str, mode: &str) -> Option<CString> {
    let mut input = String::with_capacity(payload.len().checked_add(64)?);
    input.push_str("{\"op\":");
    let keys = if payload.starts_with('[') && operation.slots.is_some() {
        &operation.slots
    } else {
        &operation.keys
    };
    match keys {
        Some(keys) => {
            let args = Arguments::parse(payload, keys.len())?;
            let op = match &operation.unicode_op {
                Some(alternate)
                    if !serde_json::from_str::<String>(args.get(0)?.get())
                        .ok()?
                        .is_ascii() =>
                {
                    alternate
                }
                _ => &operation.op,
            };
            input.push_str(op);
            for (key, rule) in &operation.guards {
                match args.get(*key) {
                    Some(value) if accepts(value, rule) => {}
                    None if rule == "isOptionalScalar" => {}
                    _ => return None,
                }
            }
            for (index, prefix) in keys.iter().enumerate() {
                if let Some(value) = args.get(index) {
                    input.push_str(prefix);
                    input.push_str(value.get());
                }
            }
        }
        None => {
            input.push_str(&operation.op);
            let body = payload.strip_prefix('{')?.strip_suffix('}')?;
            if !body.is_empty() {
                input.push(',');
                input.push_str(body);
            }
        }
    }
    input.push('}');
    if !matches!(mode, "utf8_merge" | "utf8_pixels" | "utf8_pixels_growing") {
        input.push('\n');
    }
    CString::new(input).ok()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_operation_v1(
    id: u32,
    mode: *const c_char,
    group: *const c_char,
    name: *const c_char,
    payload: *const c_char,
) -> *mut c_char {
    if [mode, group, name, payload].contains(&ptr::null()) {
        return ptr::null_mut();
    }
    catch_unwind(|| {
        let [mode, group, name, payload] =
            [mode, group, name, payload].map(|p| unsafe { CStr::from_ptr(p) }.to_str().ok());
        let table = catalog()?;
        execute(
            id,
            mode?,
            table.get(table.find(group?, name?)?)?,
            payload?,
            None,
        )
    })
    .ok()
    .flatten()
    .map_or(ptr::null_mut(), CString::into_raw)
}

fn execute(
    id: u32,
    mode: &str,
    operation: &Operation,
    payload: &str,
    container: Option<&str>,
) -> Option<CString> {
    let input = build(operation, payload, mode)?;
    if let Some(container) = container {
        if !matches!(
            operation.kind.as_str(),
            "text" | "nullableText" | "textOrNull"
        ) {
            return None;
        }
        return with_result(id, mode, &input, |raw| {
            nested_document(raw, operation, container)
        });
    }
    if operation.kind == "reply" {
        return super::protocol::decode(id, mode, &operation.field, &input);
    }
    if let Some(schema) = &operation.shape {
        return with_result(id, mode, &input, |raw| {
            project_shape(
                raw,
                &operation.field,
                schema,
                operation.kind == "nullableRecord",
            )
        });
    }
    selected(id, mode, &operation.field, &operation.kind, &input)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_resolve_operation_v1(
    group: *const c_char,
    name: *const c_char,
) -> u32 {
    if group.is_null() || name.is_null() {
        return 0;
    }
    catch_unwind(|| {
        let group = unsafe { CStr::from_ptr(group) }.to_str().ok()?;
        let name = unsafe { CStr::from_ptr(name) }.to_str().ok()?;
        catalog()?.find(group, name)
    })
    .ok()
    .flatten()
    .unwrap_or(0)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_invoke_operation_v1(
    id: u32,
    mode: *const c_char,
    handle: u32,
    payload: *const c_char,
    container: *const c_char,
) -> *mut c_char {
    if mode.is_null() || payload.is_null() {
        return ptr::null_mut();
    }
    catch_unwind(|| {
        let operation = catalog()?.get(handle)?;
        let mode = unsafe { CStr::from_ptr(mode) }.to_str().ok()?;
        let payload = unsafe { CStr::from_ptr(payload) }.to_str().ok()?;
        let container = if container.is_null() {
            None
        } else {
            Some(unsafe { CStr::from_ptr(container) }.to_str().ok()?)
        };
        execute(id, mode, operation, payload, container)
    })
    .ok()
    .flatten()
    .map_or(ptr::null_mut(), CString::into_raw)
}

fn nested_document(raw: &RawValue, operation: &Operation, container: &str) -> Option<CString> {
    if !matches!(container, "array" | "object" | "json" | "emptyAsNull") {
        return None;
    }
    let result: HashMap<String, &RawValue> = serde_json::from_str(raw.get()).ok()?;
    let field = result.get(&operation.field)?.get();
    if field == "null" && operation.kind == "nullableText" {
        return CString::new("null").ok();
    }
    let encoded = serde_json::from_str::<String>(field).ok()?;
    if (encoded == "null" && operation.kind == "textOrNull")
        || (encoded.is_empty() && container == "emptyAsNull")
    {
        return CString::new("null").ok();
    }
    checked_document(&encoded, container)
}

fn checked_document(encoded: &str, container: &str) -> Option<CString> {
    let document: &RawValue = serde_json::from_str(encoded).ok()?;
    let value = document.get();
    match container {
        "array" if value.starts_with('[') => {}
        "object" if value.starts_with('{') => {}
        "json" | "emptyAsNull" => {}
        _ => return None,
    }
    CString::new(value).ok()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_read_document_v1(input: *const c_char) -> *mut c_char {
    if input.is_null() {
        return ptr::null_mut();
    }
    catch_unwind(|| {
        let input = unsafe { CStr::from_ptr(input) }.to_str().ok()?;
        let (container, text) = input.split_once('\n')?;
        checked_document(text, container)
    })
    .ok()
    .flatten()
    .map_or(ptr::null_mut(), CString::into_raw)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn openbot_native_document_v1(
    id: u32,
    mode: *const c_char,
    group: *const c_char,
    name: *const c_char,
    payload: *const c_char,
    container: *const c_char,
) -> *mut c_char {
    if [mode, group, name, payload, container].contains(&ptr::null()) {
        return ptr::null_mut();
    }
    catch_unwind(|| {
        let [mode, group, name, payload, container] = [mode, group, name, payload, container]
            .map(|p| unsafe { CStr::from_ptr(p) }.to_str().ok());
        let table = catalog()?;
        execute(
            id,
            mode?,
            table.get(table.find(group?, name?)?)?,
            payload?,
            Some(container?),
        )
    })
    .ok()
    .flatten()
    .map_or(ptr::null_mut(), CString::into_raw)
}
