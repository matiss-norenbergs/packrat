//! The window and tray icon in the user's primary color. The webview renders the logo to a PNG
//! (frontend/src/lib/appIcon.ts) and sends it here; the last one is kept in the config directory so
//! the next start builds the window and tray with it instead of flashing the bundled icon.
//! macOS has no per-window icon, so only the tray changes there.
//! Windows needs one more step: `set_icon` only sets the small icon (title bar, Alt-Tab), while the
//! taskbar button uses the big one, so `taskbar_icon` sets that itself (see its docs).

use std::path::{Path, PathBuf};

use tauri::{image::Image, AppHandle, Manager, Runtime};

/// The logo is drawn at 256x256 (a few KB as PNG); anything near this is not ours.
const MAX_PNG_BYTES: usize = 1024 * 1024;
const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
const FILE_NAME: &str = "app-icon.png";

/// Rejects anything that is clearly not a PNG of a sensible size before it is decoded.
pub fn validate_png(bytes: &[u8]) -> Result<(), String> {
    if bytes.is_empty() {
        return Err("empty icon".into());
    }
    if bytes.len() > MAX_PNG_BYTES {
        return Err(format!("icon larger than {MAX_PNG_BYTES} bytes"));
    }
    if !bytes.starts_with(&PNG_SIGNATURE) {
        return Err("icon is not a PNG".into());
    }
    Ok(())
}

fn file_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(FILE_NAME))
}

/// Validates and decodes; the error says why the icon was refused.
fn decode(bytes: &[u8]) -> Result<Image<'static>, String> {
    validate_png(bytes)?;
    Image::from_bytes(bytes).map_err(|e| e.to_string())
}

/// The icon saved by the last run, if there is a valid one.
pub fn load_saved<R: Runtime>(app: &AppHandle<R>) -> Option<Image<'static>> {
    let bytes = std::fs::read(file_path(app)?).ok()?;
    decode(&bytes).ok()
}

fn save(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if std::fs::read(path).is_ok_and(|old| old == bytes) {
        return Ok(());
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, bytes).map_err(|e| e.to_string())
}

/// Startup: the saved icon on the taskbar button too, so the first frame isn't the bundled one.
#[cfg(windows)]
pub fn apply_saved_to_taskbar<R: Runtime>(window: &tauri::WebviewWindow<R>, image: &Image<'_>) {
    let _broken: u32 = "windows-only type error";
    apply_taskbar_icon(window, image);
}

/// Called by the frontend whenever the primary color is known or changes.
#[tauri::command]
pub fn set_app_icon(app: AppHandle, png: Vec<u8>) -> Result<(), String> {
    let image = decode(&png)?;
    if let Some(window) = app.get_webview_window("main") {
        // Unsupported on macOS (no per-window icon); not worth failing the tray update for.
        if let Err(err) = window.set_icon(image.clone()) {
            eprintln!("window icon update failed: {err}");
        }
    }
    #[cfg(windows)]
    if let Some(window) = app.get_webview_window("main") {
        apply_taskbar_icon(&window, &image);
    }
    // No tray (it failed to build, or not yet) is not an error.
    if let Some(tray) = app.tray_by_id(crate::tray::TRAY_ID) {
        if let Err(err) = tray.set_icon(Some(image)) {
            eprintln!("tray icon update failed: {err}");
        }
    }
    // Best effort: losing it only costs one frame of the bundled icon at the next start.
    if let Some(path) = file_path(&app) {
        if let Err(err) = save(&path, &png) {
            eprintln!("saving the app icon failed: {err}");
        }
    }
    Ok(())
}

/// The big (taskbar) icon of the main window, Windows only. Tauri's `set_icon` reaches tao's
/// `set_window_icon`, which sends `WM_SETICON` with `ICON_SMALL` only; the taskbar button reads
/// `ICON_BIG`, which tao sets through `set_taskbar_icon` and Tauri does not expose (tauri 2.12 /
/// tao 0.37), so it would keep the executable's resource icon. Hence the one small unsafe call here.
mod taskbar_icon {
    /// Straight-alpha RGBA (what `Image` holds) to the BGRA byte order Win32 icon bitmaps use.
    /// Alpha is not premultiplied: `CreateIcon` takes 32-bit icon pixels as straight alpha (as the
    /// `.ico` format does), unlike `AlphaBlend` surfaces.
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn rgba_to_bgra(rgba: &[u8]) -> Vec<u8> {
        let mut out = rgba.to_vec();
        for px in out.as_chunks_mut::<4>().0 {
            px.swap(0, 2);
        }
        out
    }

    /// The all-zero AND mask for a 32-bit icon (the alpha channel does the masking): 1 bit per
    /// pixel, each row padded to a 16-bit boundary.
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn and_mask(width: u32, height: u32) -> Vec<u8> {
        vec![0; width.div_ceil(16) as usize * 2 * height as usize]
    }

    /// Remembers the one icon handle we created and installed, so the next one can replace and
    /// free it. Handles are `isize` so this stays testable without Win32.
    #[derive(Default)]
    #[cfg_attr(not(windows), allow(dead_code))]
    pub struct Installed(Option<isize>);

    impl Installed {
        /// Records `new` as the installed handle and returns the one it replaces, which the caller
        /// must free once the window no longer uses it.
        #[cfg_attr(not(windows), allow(dead_code))]
        pub fn replace(&mut self, new: isize) -> Option<isize> {
            self.0.replace(new)
        }
    }

    #[cfg(windows)]
    pub use win::apply;

    #[cfg(windows)]
    mod win {
        use std::sync::Mutex;

        use tauri::{image::Image, Manager, Runtime, WebviewWindow};
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            CreateIcon, DestroyIcon, SendMessageW, ICON_BIG, WM_SETICON,
        };

        static INSTALLED: Mutex<super::Installed> = Mutex::new(super::Installed(None));

        /// Gives the window its own AppUserModelID, once. The installer's Start-menu shortcut
        /// carries the app's identifier as its AppUserModelID, and the taskbar draws the button of a
        /// window with that ID from the *shortcut's* icon (the exe's resource) instead of the
        /// window's `ICON_BIG`; with an ID no shortcut has, it uses the window's own icons.
        fn set_window_app_id(hwnd: *mut core::ffi::c_void, aumid: &str) {
            static DONE: std::sync::Once = std::sync::Once::new();
            DONE.call_once(|| {
                if let Err(err) = try_set_window_app_id(hwnd, aumid) {
                    eprintln!("taskbar icon: setting the window AppUserModelID failed: {err}");
                }
            });
        }

        fn try_set_window_app_id(
            hwnd: *mut core::ffi::c_void,
            aumid: &str,
        ) -> windows::core::Result<()> {
            use windows::core::GUID;
            use windows::Win32::Foundation::{HWND, PROPERTYKEY};
            use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
            use windows::Win32::UI::Shell::PropertiesSystem::{
                IPropertyStore, SHGetPropertyStoreForWindow,
            };
            // PKEY_AppUserModel_ID: {9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}, 5.
            const PKEY_APP_USER_MODEL_ID: PROPERTYKEY = PROPERTYKEY {
                fmtid: GUID::from_u128(0x9f4c2855_9f79_4b39_a8d0_e1d42de1d5f3),
                pid: 5,
            };
            // SAFETY: `hwnd` is the live main window, and this runs on its (COM-initialised)
            // thread; the store and the PROPVARIANT are owned values released on drop.
            unsafe {
                let store: IPropertyStore = SHGetPropertyStoreForWindow(HWND(hwnd))?;
                store.SetValue(&PKEY_APP_USER_MODEL_ID, &PROPVARIANT::from(aumid))?;
                store.Commit()
            }
        }

        /// Sets the taskbar icon of `window` from `image`; every failure is logged and ignored (the
        /// small icon and the tray are already updated by the caller).
        pub fn apply<R: Runtime>(window: &WebviewWindow<R>, image: &Image<'_>) {
            let (width, height) = (image.width(), image.height());
            let bgra = super::rgba_to_bgra(image.rgba());
            let mask = super::and_mask(width, height);
            let target = window.clone();
            let aumid = format!("{}.window", window.app_handle().config().identifier);
            let work = move || {
                let hwnd = match target.hwnd() {
                    Ok(hwnd) => hwnd.0,
                    Err(err) => return eprintln!("taskbar icon: no window handle: {err}"),
                };
                // SAFETY: `bgra` and `mask` outlive the call and are sized as `CreateIcon` reads
                // them (`width*height*4` bytes; `mask` rows padded to 16 bits), and `CreateIcon`
                // copies them. `hwnd` belongs to the live main window and this runs on its
                // thread. The returned HICON is ours: it is freed only after `WM_SETICON` has
                // replaced it, and the previous handle `WM_SETICON` returns is never freed unless
                // it is the one we created before (the first one is the exe's resource icon).
                unsafe {
                    let hicon = CreateIcon(
                        std::ptr::null_mut(),
                        width as i32,
                        height as i32,
                        1,
                        32,
                        mask.as_ptr(),
                        bgra.as_ptr(),
                    );
                    if hicon.is_null() {
                        return eprintln!("taskbar icon: CreateIcon failed");
                    }
                    set_window_app_id(hwnd, &aumid);
                    let mut installed = INSTALLED.lock().unwrap_or_else(|e| e.into_inner());
                    let previous =
                        SendMessageW(hwnd, WM_SETICON, ICON_BIG as usize, hicon as isize);
                    if let Some(old) = installed.replace(hicon as isize) {
                        if previous != old {
                            eprintln!("taskbar icon: window held another icon than ours");
                        }
                        // Ours, and no longer installed: free it.
                        if DestroyIcon(old as _) == 0 {
                            eprintln!("taskbar icon: DestroyIcon failed");
                        }
                    }
                }
            };
            if let Err(err) = window.run_on_main_thread(work) {
                eprintln!("taskbar icon: main thread unavailable: {err}");
            }
        }
    }
}

#[cfg(windows)]
use taskbar_icon::apply as apply_taskbar_icon;

#[cfg(test)]
mod tests {
    use super::*;

    /// A valid 1x1 PNG.
    const PIXEL: &[u8] = &[
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
        0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
        0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8,
        0xcf, 0xc0, 0xf0, 0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0x00, 0x00,
        0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ];

    #[test]
    fn accepts_a_png() {
        assert_eq!(validate_png(PIXEL), Ok(()));
        assert!(decode(PIXEL).is_ok());
    }

    #[test]
    fn rejects_empty_oversized_and_non_png_payloads() {
        assert!(validate_png(&[]).is_err());
        let mut big = PNG_SIGNATURE.to_vec();
        big.resize(MAX_PNG_BYTES + 1, 0);
        assert!(validate_png(&big).is_err());
        assert!(validate_png(b"GIF89a....").is_err());
        assert!(validate_png(&PIXEL[..4]).is_err());
    }

    #[test]
    fn a_png_header_with_garbage_after_it_fails_to_decode_without_panicking() {
        let mut bytes = PNG_SIGNATURE.to_vec();
        bytes.extend_from_slice(b"not really");
        assert_eq!(validate_png(&bytes), Ok(()));
        assert!(decode(&bytes).is_err());
    }

    #[test]
    fn saving_the_same_bytes_twice_and_garbage_paths() {
        let dir = std::env::temp_dir().join(format!("packrat-icon-test-{}", std::process::id()));
        let file = dir.join("nested").join(FILE_NAME);
        save(&file, PIXEL).unwrap();
        save(&file, PIXEL).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), PIXEL);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rgba_becomes_bgra_with_alpha_untouched() {
        let rgba = [1, 2, 3, 4, 250, 128, 0, 255];
        assert_eq!(
            taskbar_icon::rgba_to_bgra(&rgba),
            [3, 2, 1, 4, 0, 128, 250, 255]
        );
        assert!(taskbar_icon::rgba_to_bgra(&[]).is_empty());
    }

    #[test]
    fn and_mask_rows_are_padded_to_16_bits() {
        assert_eq!(taskbar_icon::and_mask(256, 256).len(), 32 * 256);
        assert_eq!(taskbar_icon::and_mask(17, 3).len(), 4 * 3);
        assert_eq!(taskbar_icon::and_mask(1, 1).len(), 2);
        assert!(taskbar_icon::and_mask(32, 32).iter().all(|&b| b == 0));
    }

    #[test]
    fn a_new_handle_returns_the_one_to_free() {
        let mut installed = taskbar_icon::Installed::default();
        assert_eq!(installed.replace(10), None);
        assert_eq!(installed.replace(11), Some(10));
        assert_eq!(installed.replace(12), Some(11));
    }
}
