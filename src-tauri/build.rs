fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "load_library",
            "save_library",
            "parse_links",
            "import_file",
            "import_dropped",
            "export_file",
            "fetch_text",
            "find_subs",
            "poster",
            "probe",
            "peek",
            "embed_open",
            "embed_place",
            "embed_close",
            "mpv_play",
            "mpv_command",
            "mpv_stop",
            "video_place",
            "set_fullscreen",
            "app_info",
            "update_install",
        ])),
    )
    .expect("tauri build");
}
