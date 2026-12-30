mod registry;
mod window;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            window::apply_glass_window_effect(app);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            registry::list_tool_modules,
            registry::json_format,
            registry::json_query_path,
            registry::json_diff,
            registry::json_diff_format_side,
            registry::timestamp_list_timezones,
            registry::timestamp_convert,
            registry::timestamp_batch_convert,
        ])
        .run(tauri::generate_context!())
        .expect("error while running mTools desktop application");
}
