use crate::{Error, Result};

#[cfg(all(target_arch = "wasm32", feature = "raw-import", feature = "wasm-bindgen"))]
compile_error!("Use either wasm-bindgen or raw-import, not both; raw requires --no-default-features");
#[cfg(all(target_arch = "wasm32", not(any(feature = "raw-import", feature = "wasm-bindgen"))))]
compile_error!("Select wasm-bindgen or raw-import");

#[cfg(all(target_arch = "wasm32", feature = "wasm-bindgen", not(feature = "raw-import")))]
mod implementation {
    use super::*;
    use std::cell::RefCell;
    use wasm_bindgen::prelude::*;
    #[wasm_bindgen(module = "/js/bridge.js")]
    extern "C" {
        #[wasm_bindgen(catch, js_name = attach)] fn js_attach(handler: &JsValue) -> std::result::Result<(), JsValue>;
        #[wasm_bindgen(js_name = detach)] fn js_detach();
        #[wasm_bindgen(js_name = cancel)] fn js_cancel(id: u32);
        #[wasm_bindgen(catch, js_name = request)] fn js_request(op: &str, args: &str) -> std::result::Result<u32, JsValue>;
        #[wasm_bindgen(catch, js_name = snapshot)] fn js_snapshot(kind: u32) -> std::result::Result<String, JsValue>;
        #[wasm_bindgen(catch, js_name = ready)] fn js_ready() -> std::result::Result<(), JsValue>;
    }
    type Handler = Closure<dyn Fn(String, u32, String, String)>;
    thread_local! { static HANDLER: RefCell<Option<Handler>> = const { RefCell::new(None) }; }
    pub fn attach() -> Result<()> {
        let handler: Handler = Closure::new(|kind: String, id: u32, name: String, json: String| {
            crate::on_message(&kind, id, &name, &json);
        });
        js_attach(handler.as_ref()).map_err(|_| Error::BridgeUnavailable)?;
        HANDLER.with(|slot| *slot.borrow_mut() = Some(handler));
        Ok(())
    }
    pub fn detach() {
        js_detach();
        HANDLER.with(|slot| { slot.borrow_mut().take(); });
    }
    pub fn cancel(id: u32) { js_cancel(id); }
    pub fn request(op: &str, args: &str) -> Result<u32> { js_request(op, args).map_err(|_| Error::BridgeUnavailable) }
    pub fn snapshot(kind: u32) -> Result<String> { js_snapshot(kind).map_err(|_| Error::BridgeUnavailable) }
    pub fn ready() -> Result<()> { js_ready().map_err(|_| Error::BridgeUnavailable) }
}

#[cfg(all(target_arch = "wasm32", feature = "raw-import", not(feature = "wasm-bindgen")))]
mod implementation {
    use super::*;
    use std::{ffi::CStr, slice};
    #[link(wasm_import_module = "opengame")]
    extern "C" {
        fn og_bridge_attach() -> i32;
        fn og_bridge_detach();
        fn og_bridge_cancel(id: u32);
        fn og_bridge_request(op: *const u8, op_len: usize, args: *const u8, args_len: usize) -> u32;
        fn og_bridge_snapshot(kind: u32) -> *mut u8;
        fn og_bridge_ready();
    }
    pub fn attach() -> Result<()> { if unsafe { og_bridge_attach() } == 1 { Ok(()) } else { Err(Error::BridgeUnavailable) } }
    pub fn detach() { unsafe { og_bridge_detach() }; }
    pub fn cancel(id: u32) { unsafe { og_bridge_cancel(id) }; }
    pub fn request(op: &str, args: &str) -> Result<u32> {
        Ok(unsafe { og_bridge_request(op.as_ptr(), op.len(), args.as_ptr(), args.len()) })
    }
    unsafe fn owned_json(ptr: *mut u8) -> Result<String> {
        if ptr.is_null() { return Err(Error::BridgeUnavailable); }
        let cstr = CStr::from_ptr(ptr.cast());
        let len = cstr.to_bytes_with_nul().len();
        let result = cstr.to_str().map(str::to_owned).map_err(|_| Error::InvalidResponse);
        og_free(ptr, len);
        result
    }
    pub fn snapshot(kind: u32) -> Result<String> { unsafe { owned_json(og_bridge_snapshot(kind)) } }
    pub fn ready() -> Result<()> { unsafe { og_bridge_ready() }; Ok(()) }
    #[no_mangle]
    pub extern "C" fn og_alloc(size: usize) -> *mut u8 {
        Box::into_raw(vec![0u8; size].into_boxed_slice()).cast::<u8>()
    }
    /// The loader must return the exact size passed to og_alloc.
    #[no_mangle]
    pub unsafe extern "C" fn og_free(ptr: *mut u8, size: usize) {
        if !ptr.is_null() { drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, size))); }
    }
    /// All callback data belongs to the host and is copied before returning.
    #[no_mangle]
    pub unsafe extern "C" fn og_dispatch(kind: i32, id: u32, name: *const u8, name_len: usize,
        json: *const u8, json_len: usize) {
        let read = |ptr, len| if len == 0 { &[][..] } else { slice::from_raw_parts(ptr, len) };
        let (Ok(name), Ok(json)) = (std::str::from_utf8(read(name, name_len)), std::str::from_utf8(read(json, json_len))) else { return; };
        crate::on_message(if kind == 0 { "result" } else { "event" }, id, name, json);
    }
}

#[cfg(not(target_arch = "wasm32"))]
mod implementation {
    use super::*;
    pub fn attach() -> Result<()> { Err(Error::UnsupportedTarget) }
    pub fn detach() {}
    pub fn cancel(_: u32) {}
    pub fn request(_: &str, _: &str) -> Result<u32> { Err(Error::UnsupportedTarget) }
    pub fn snapshot(_: u32) -> Result<String> { Err(Error::UnsupportedTarget) }
    pub fn ready() -> Result<()> { Err(Error::UnsupportedTarget) }
}
pub(crate) use implementation::*;
