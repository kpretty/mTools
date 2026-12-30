use tauri::{Manager, Runtime};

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
