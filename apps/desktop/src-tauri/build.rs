fn main() {
    // Naming the commands makes each one need a permission in `capabilities/`.
    let commands = tauri_build::AppManifest::new().commands(&[
        "find_server",
        "use_server",
        "about",
        "forget_server",
        "printers",
        "serial_ports",
        "save_devices",
        "print_ticket",
        "print_pages",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("tauri build");
}
