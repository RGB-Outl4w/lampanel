// Native dialogs for the web UI. Webviews on macOS and Linux do not reliably support
// blob downloads, the File System Access API or window.confirm, so files go through Rust.
// Commands without `async` run on the main thread, which native dialogs require.
use std::{fs, path::PathBuf};

#[derive(serde::Serialize)]
struct Picked {
    name: String,
    path: String,
    bytes: Vec<u8>,
}

fn file_name(p: &PathBuf) -> String {
    p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

#[tauri::command]
fn open_file(description: String, extensions: Vec<String>) -> Result<Option<Picked>, String> {
    let Some(path) = rfd::FileDialog::new().add_filter(description, &extensions).pick_file() else {
        return Ok(None);
    };
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    Ok(Some(Picked { name: file_name(&path), path: path.to_string_lossy().into_owned(), bytes }))
}

/// Writes to `path` when given (Ctrl+S on an opened file), otherwise asks where to save.
#[tauri::command]
fn save_file(name: String, description: String, extensions: Vec<String>, bytes: Vec<u8>, path: Option<String>) -> Result<Option<Picked>, String> {
    let path = match path {
        Some(p) => PathBuf::from(p),
        None => match rfd::FileDialog::new().add_filter(description, &extensions).set_file_name(name).save_file() {
            Some(p) => p,
            None => return Ok(None),
        },
    };
    fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    Ok(Some(Picked { name: file_name(&path), path: path.to_string_lossy().into_owned(), bytes: Vec::new() }))
}

#[tauri::command]
fn ask(message: String) -> bool {
    rfd::MessageDialog::new()
        .set_title("ЛамПанель")
        .set_description(message)
        .set_buttons(rfd::MessageButtons::YesNo)
        .show()
        == rfd::MessageDialogResult::Yes
}

/// Opens a web link in the default browser (only https, so a page cannot launch local files).
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("only https links can be opened".into());
    }
    open::that_detached(&url).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![open_file, save_file, ask, open_url])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
