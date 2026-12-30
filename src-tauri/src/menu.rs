use tauri::menu::{AboutMetadataBuilder, Menu, MenuBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::{AppHandle, Runtime};

const APP_NAME: &str = "mTools";

/// Build the native desktop menu bar with branded `mTools` metadata and app icon
/// so macOS About dialog, App menu, and standard editing shortcuts all render properly
/// in both dev mode and packaged `.app` bundles.
pub fn build_app_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let about_metadata = AboutMetadataBuilder::new()
        .name(Some(APP_NAME))
        .version(Some(app.package_info().version.to_string()))
        .authors(Some(vec!["mTools Team".to_string()]))
        .comments(Some("模块化本地开发者工具箱"))
        .icon(Some(tauri::include_image!("icons/128x128@2x.png")))
        .build();

    #[cfg(target_os = "macos")]
    let app_submenu = SubmenuBuilder::new(app, APP_NAME)
        .item(&PredefinedMenuItem::about(
            app,
            Some("About mTools"),
            Some(about_metadata),
        )?)
        .separator()
        .services()
        .separator()
        .item(&PredefinedMenuItem::hide(app, Some("Hide mTools"))?)
        .hide_others()
        .show_all()
        .separator()
        .item(&PredefinedMenuItem::quit(app, Some("Quit mTools"))?)
        .build()?;

    let file_submenu = SubmenuBuilder::new(app, "File")
        .close_window()
        .build()?;

    let edit_submenu = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;

    let view_submenu = SubmenuBuilder::new(app, "View")
        .fullscreen()
        .build()?;

    let window_submenu = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize()
        .separator()
        .close_window()
        .build()?;

    let builder = MenuBuilder::new(app);
    #[cfg(target_os = "macos")]
    let builder = builder.item(&app_submenu);

    builder
        .items(&[&file_submenu, &edit_submenu, &view_submenu, &window_submenu])
        .build()
}
