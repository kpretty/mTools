use tauri::{Manager, Runtime};

/// Set the macOS `NSApplication` icon explicitly from the bundled high-res PNG so
/// Dock, Cmd+Tab switcher, and the native About panel always display the mTools app icon
/// (including during unbundled `tauri dev` sessions).
pub fn apply_macos_app_icon() {
    #[cfg(target_os = "macos")]
    {
        use objc2::AnyThread;
        use objc2_app_kit::{NSApplication, NSImage};
        use objc2_foundation::{MainThreadMarker, NSData};

        if let Some(mtm) = MainThreadMarker::new() {
            let icon_bytes = include_bytes!("../icons/icon.png");
            let data = NSData::with_bytes(icon_bytes);
            if let Some(image) = NSImage::initWithData(NSImage::alloc(), &data) {
                let ns_app = NSApplication::sharedApplication(mtm);
                unsafe {
                    ns_app.setApplicationIconImage(Some(&image));
                }
            }
        }
    }
}

/// Initialize native OS translucent vibrancy / glass window effects.
///
/// - macOS: applies `NSVisualEffectView` under-window vibrancy behind the transparent WebView.
/// - Windows: applies Mica (Windows 11) with Acrylic fallback.
/// - Linux / other: graceful no-op (frontend CSS renders frosted translucent fallback).
pub fn apply_glass_window_effect<R: Runtime>(app: &tauri::App<R>) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };

    #[cfg(target_os = "macos")]
    {
        use window_vibrancy::{apply_vibrancy, NSVisualEffectMaterial, NSVisualEffectState};
        let _ = apply_vibrancy(
            &window,
            NSVisualEffectMaterial::UnderWindowBackground,
            Some(NSVisualEffectState::FollowsWindowActiveState),
            None,
        );
    }

    #[cfg(target_os = "windows")]
    {
        use window_vibrancy::{apply_acrylic, apply_mica};
        if apply_mica(&window, None).is_err() {
            let _ = apply_acrylic(&window, Some((24, 24, 28, 170)));
        }
    }
}
