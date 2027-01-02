mod fonts;
mod menu;
mod registry;
mod window;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .menu(menu::build_app_menu)
        .setup(|app| {
            window::apply_macos_app_icon();
            window::apply_glass_window_effect(app);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            registry::list_tool_modules,
            registry::shell_list_fonts,
            registry::json_format,
            registry::json_query_path,
            registry::json_suggest_path,
            registry::json_diff,
            registry::json_diff_format_side,
            registry::timestamp_list_timezones,
            registry::timestamp_convert,
            registry::timestamp_batch_convert,
            registry::sql_list_templates,
            registry::sql_format,
            registry::sql_minify,
            registry::sql_toggle_keyword_case,
            registry::sql_validate,
            registry::md5_hash,
        ])
        .run(tauri::generate_context!())
        .expect("error while running mTools desktop application");
}
