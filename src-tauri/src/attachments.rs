use crate::storage::{atomic_save_in, get_storage_dir, write_atomic};
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{ImageFormat, ImageReader};
use pulldown_cmark::{Event, Options, Parser, Tag};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::Cursor,
    path::Path,
    sync::Mutex,
};
use tauri::http::Response;

const IMAGES: &str = "assets/images";
const THUMBS: &str = "assets/thumbnails";
const UNUSED: &str = "unused-images.json";
const GRACE: i64 = 7 * 86400;

fn managed(name: &str) -> bool {
    let Some((hash, ext)) = name.split_once('.') else {
        return false;
    };
    hash.len() == 64
        && hash.bytes().all(|b| b.is_ascii_hexdigit())
        && matches!(ext, "png" | "jpg" | "gif" | "webp")
}

fn put(root: &Path, bytes: &[u8]) -> Result<String, String> {
    let ext = match image::guess_format(bytes) {
        Ok(ImageFormat::Png) => "png",
        Ok(ImageFormat::Jpeg) => "jpg",
        Ok(ImageFormat::WebP) => "webp",
        Ok(ImageFormat::Gif) => "gif",
        _ => return Err("Unsupported image format".into()),
    };
    let name = format!("{:x}.{ext}", Sha256::digest(bytes));
    let dir = root.join(IMAGES);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if !fs::read(dir.join(&name)).is_ok_and(|saved| saved == bytes) {
        write_atomic(&dir, &name, bytes)?;
    }
    Ok(format!("{IMAGES}/{name}"))
}

#[tauri::command]
pub async fn store_image(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected binary image".into());
    };
    put(&get_storage_dir()?, bytes)
}

fn thumbnail(root: &Path, name: &str) -> Option<Vec<u8>> {
    // Bound peak memory when a table brings many large screenshots into view.
    static DECODE: Mutex<()> = Mutex::new(());
    let _guard = DECODE.lock().ok()?;
    let dir = root.join(THUMBS);
    let cache = format!("{name}.png");
    if let Ok(bytes) = fs::read(dir.join(&cache)) {
        return Some(bytes);
    }
    let path = root.join(IMAGES).join(name);
    let (w, h) = image::image_dimensions(&path).ok()?;
    if w.max(h) <= 960 || u64::from(w) * u64::from(h) > 60_000_000 {
        return None;
    }
    let mut decoder = ImageReader::open(path).ok()?.into_decoder().ok()?;
    let orientation = image::ImageDecoder::orientation(&mut decoder).ok();
    let mut img = image::DynamicImage::from_decoder(decoder)
        .ok()?
        .thumbnail(960, 960);
    if let Some(orientation) = orientation {
        img.apply_orientation(orientation);
    }
    let mut buf = Cursor::new(Vec::new());
    img.write_to(&mut buf, ImageFormat::Png).ok()?;
    let bytes = buf.into_inner();
    if fs::create_dir_all(&dir).is_ok() {
        let _ = write_atomic(&dir, &cache, &bytes);
    }
    Some(bytes)
}

fn read(root: &Path, request: &str) -> Option<Vec<u8>> {
    let name = request.strip_prefix("thumb-").unwrap_or(request);
    if !managed(name) {
        return None;
    }
    let path = root.join(IMAGES).join(name);
    if !path.symlink_metadata().ok()?.is_file() {
        return None;
    }
    if request != name {
        if let Some(bytes) = thumbnail(root, name) {
            return Some(bytes);
        }
    }
    fs::read(path).ok()
}

pub fn response(request: &str) -> Response<Vec<u8>> {
    let builder = Response::builder()
        .header("Access-Control-Allow-Origin", "*")
        .header("X-Content-Type-Options", "nosniff");
    let Some(bytes) = get_storage_dir().ok().and_then(|root| read(&root, request)) else {
        return builder.status(404).body(Vec::new()).unwrap();
    };
    let mime = image::guess_format(&bytes)
        .map(|fmt| fmt.to_mime_type())
        .unwrap_or("application/octet-stream");
    builder
        .header("Content-Type", mime)
        .header("Cache-Control", "private, max-age=86400, immutable")
        .body(bytes)
        .unwrap()
}

fn migrate(root: &Path, source: &str) -> Result<Option<String>, String> {
    if !source.contains("data:image/") {
        return Ok(None);
    }
    let mut out = String::new();
    let mut cursor = 0;
    for (event, span) in Parser::new_ext(source, Options::ENABLE_TABLES).into_offset_iter() {
        let segment = &source[span.clone()];
        let mut ranges = Vec::new();
        match event {
            Event::Start(Tag::Image { dest_url, .. }) if dest_url.starts_with("data:image/") => {
                if let Some(offset) = segment.rfind(dest_url.as_ref()) {
                    ranges.push(offset..offset + dest_url.len());
                }
            }
            // Older Tiptap versions serialized multiline table cells as raw HTML.
            Event::Html(_) | Event::InlineHtml(_) => {
                for (tag, _) in segment.match_indices("<img ") {
                    let Some(end) = segment[tag..].find('>') else {
                        continue;
                    };
                    let attrs = &segment[tag..tag + end];
                    if let Some(attr) = attrs.find(" src=\"data:image/") {
                        let start = tag + attr + 6;
                        if let Some(len) = segment[start..].find('"') {
                            ranges.push(start..start + len);
                        }
                    }
                }
            }
            _ => continue,
        }
        for range in ranges {
            let start = span.start + range.start;
            if start < cursor {
                continue;
            }
            let Some((_, encoded)) = segment[range.clone()].split_once(";base64,") else {
                continue;
            };
            let Ok(bytes) = STANDARD.decode(encoded) else {
                continue;
            };
            if !matches!(
                image::guess_format(&bytes),
                Ok(ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::Gif | ImageFormat::WebP)
            ) {
                continue;
            }
            let path = put(root, &bytes)?;
            out.push_str(&source[cursor..start]);
            out.push_str(&path);
            cursor = span.start + range.end;
        }
    }
    if cursor == 0 {
        return Ok(None);
    }
    out.push_str(&source[cursor..]);
    Ok(Some(out))
}

pub fn prepare(root: &Path) -> Result<(), String> {
    let mut live = HashSet::new();
    for file in ["todos.json", "notes.json"] {
        let path = root.join(file);
        if !path.try_exists().map_err(|e| e.to_string())? {
            continue;
        }
        let raw = fs::read(&path).map_err(|e| e.to_string())?;
        let mut entries: Vec<serde_json::Value> =
            serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
        let mut changed = false;
        for entry in &mut entries {
            if !entry.is_object() {
                return Err(format!("Invalid {file}"));
            }
            let Some(content) = entry.get_mut("content") else {
                continue;
            };
            let Some(text) = content.as_str() else {
                return Err(format!("Invalid content in {file}"));
            };
            if let Some(updated) = migrate(root, text)? {
                *content = updated.into();
                changed = true;
            }
            for suffix in content.as_str().unwrap().split("assets/images/").skip(1) {
                let name = suffix
                    .split(|c: char| !c.is_ascii_alphanumeric() && c != '.')
                    .next()
                    .unwrap();
                if managed(name) {
                    live.insert(name.to_owned());
                }
            }
        }
        if changed {
            let backups = root.join("backups");
            fs::create_dir_all(&backups).map_err(|e| e.to_string())?;
            let name = format!("pre-attachments-{:x}-{file}", Sha256::digest(&raw));
            write_atomic(&backups, &name, &raw)?;
            atomic_save_in(root, file, &entries)?;
        }
    }
    cleanup(root, &live, chrono::Utc::now().timestamp())
}

// Only run on startup, before any unsaved editor or undo history can exist.
fn cleanup(root: &Path, live: &HashSet<String>, now: i64) -> Result<(), String> {
    let dir = root.join(IMAGES);
    if !dir.is_dir() {
        return Ok(());
    }
    let previous: BTreeMap<String, i64> = fs::read(root.join(UNUSED))
        .ok()
        .and_then(|v| serde_json::from_slice(&v).ok())
        .unwrap_or_default();
    let mut unused = BTreeMap::new();
    for item in fs::read_dir(&dir).map_err(|e| e.to_string())? {
        let item = item.map_err(|e| e.to_string())?;
        let name = item.file_name().to_string_lossy().into_owned();
        if !managed(&name) || live.contains(&name) || !item.file_type().is_ok_and(|t| t.is_file()) {
            continue;
        }
        let since = *previous.get(&name).unwrap_or(&now);
        if now.saturating_sub(since) >= GRACE {
            fs::remove_file(item.path()).map_err(|e| e.to_string())?;
            let _ = fs::remove_file(root.join(THUMBS).join(format!("{name}.png")));
        } else {
            unused.insert(name, since);
        }
    }
    if unused != previous {
        atomic_save_in(root, UNUSED, &unused)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sandbox(test: impl FnOnce(&Path)) {
        use std::sync::atomic::{AtomicU64, Ordering};
        // Parallel tests can observe the same clock tick on macOS.
        static NEXT_ID: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!(
            "floatick-images-{}-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap(),
            NEXT_ID.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&dir).unwrap();
        test(&dir);
        fs::remove_dir_all(dir).unwrap();
    }

    fn png() -> Vec<u8> {
        let mut data = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(1200, 600)
            .write_to(&mut data, ImageFormat::Png)
            .unwrap();
        data.into_inner()
    }

    #[test]
    fn migrates_tables_and_html_once_preserving_code_and_original_files() {
        sandbox(|root| {
            let bytes = png();
            let url = format!("data:image/png;base64,{}", STANDARD.encode(&bytes));
            let table = format!("| A | B |\n|---|---|\n| ![图]({url})![图]({url}) | text |");
            let html = format!("<table><tr><td><img src=\"{url}\"></td></tr></table>");
            let old = serde_json::to_vec(&json!([{"content":table, "custom":42}])).unwrap();
            fs::write(root.join("todos.json"), &old).unwrap();
            fs::write(
                root.join("notes.json"),
                serde_json::to_vec(&json!([{"content":html}])).unwrap(),
            )
            .unwrap();
            prepare(root).unwrap();
            let path = put(root, &bytes).unwrap();
            let todos = fs::read_to_string(root.join("todos.json")).unwrap();
            assert_eq!(todos.matches(&path).count(), 2);
            assert!(todos.contains("42") && !todos.contains("base64"));
            assert!(fs::read_to_string(root.join("notes.json"))
                .unwrap()
                .contains(&path));
            assert_eq!(fs::read_dir(root.join(IMAGES)).unwrap().count(), 1);
            assert_eq!(fs::read(root.join(&path)).unwrap(), bytes);
            assert!(migrate(root, &format!("`![图]({url})`")).unwrap().is_none());
            prepare(root).unwrap();
            let backups: Vec<_> = fs::read_dir(root.join("backups"))
                .unwrap()
                .map(|e| fs::read(e.unwrap().path()).unwrap())
                .collect();
            assert_eq!(backups.len(), 2);
            assert!(backups.contains(&old));
            assert!(!root.join(UNUSED).exists());
        });
    }

    #[test]
    fn original_and_thumbnail_are_distinct_and_paths_are_scoped() {
        sandbox(|root| {
            let bytes = png();
            let path = put(root, &bytes).unwrap();
            let name = path.strip_prefix("assets/images/").unwrap();
            let thumb = read(root, &format!("thumb-{name}")).unwrap();
            let image = image::load_from_memory(&thumb).unwrap();
            assert_eq!((image.width(), image.height()), (960, 480));
            assert_eq!(read(root, name).unwrap(), bytes);
            assert!(read(root, "../../settings.json").is_none());
            assert!(read(root, &format!("thumb-../{name}")).is_none());
        });
    }

    #[test]
    fn cleanup_respects_shared_references_grace_and_unreadable_data() {
        sandbox(|root| {
            let path = put(root, &png()).unwrap();
            let file = root.join(&path);
            cleanup(root, &HashSet::new(), 1).unwrap();
            fs::write(root.join("todos.json"), "[]").unwrap();
            fs::write(root.join("notes.json"), "bad").unwrap();
            assert!(prepare(root).is_err());
            assert!(file.exists());
            fs::write(
                root.join("notes.json"),
                serde_json::to_vec(&json!([{"content":format!("![]({path})")}])).unwrap(),
            )
            .unwrap();
            prepare(root).unwrap();
            assert!(file.exists());
            fs::write(root.join("notes.json"), "[]").unwrap();
            cleanup(root, &HashSet::new(), 100).unwrap();
            cleanup(root, &HashSet::new(), 100 + GRACE - 1).unwrap();
            assert!(file.exists());
            cleanup(root, &HashSet::new(), 100 + GRACE).unwrap();
            assert!(!file.exists());
        });
    }

    #[test]
    fn backup_failure_keeps_original_json() {
        sandbox(|root| {
            let src = format!("![](data:image/png;base64,{})", STANDARD.encode(png()));
            let raw = serde_json::to_vec(&json!([{"content":src}])).unwrap();
            fs::write(root.join("notes.json"), &raw).unwrap();
            fs::write(root.join("backups"), "blocked").unwrap();
            assert!(prepare(root).is_err());
            assert_eq!(fs::read(root.join("notes.json")).unwrap(), raw);
        });
    }
}
