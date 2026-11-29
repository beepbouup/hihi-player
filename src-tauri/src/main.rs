// Hide the extra console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::Manager; // for app.path()

/// One song. Matches the `Track` interface in src/library.ts.
#[derive(Serialize)]
struct Track {
    id: String,
    title: String,
    artist: String,
    thumbnail: String,
    duration: f64,
}

/// A track plus its short-lived stream URL. Matches `Resolved` in src/main.ts.
#[derive(Serialize)]
struct Resolved {
    #[serde(flatten)] // sent as one flat object: { id, title, ..., stream_url }
    track: Track,
    stream_url: String,
}

/// Search results or an imported playlist. Matches `Listing` in src/main.ts.
#[derive(Serialize)]
struct Listing {
    id: String,
    title: String,
    tracks: Vec<Track>,
}

/// Tauri copies the sidecars (see `externalBin` in tauri.conf.json) next to our
/// own executable, both in dev (target/debug) and in the installed app.
fn sidecar(name: &str) -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    Ok(exe.with_file_name(format!("{name}{}", std::env::consts::EXE_SUFFIX)))
}

/// The updatable copy of yt-dlp lives in the app data folder: the install folder may be
/// read-only, and on macOS changing a file inside the .app would break its signature.
fn local_ytdlp(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join(format!("yt-dlp{}", std::env::consts::EXE_SUFFIX)))
}

/// Use the updated copy if there is one, else the version bundled with the app.
fn ytdlp(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let local = local_ytdlp(app)?;
    if local.exists() { Ok(local) } else { sidecar("yt-dlp") }
}

/// A Command that doesn't flash a console window on Windows.
fn quiet(program: &Path) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd
}

/// Run a command and return its output text, or its error text if it failed.
fn run(cmd: &mut Command) -> Result<String, String> {
    let out = cmd.output().map_err(|e| format!("couldn't start yt-dlp: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Ask yt-dlp for the title/artist/thumbnail and a fresh audio-only URL.
/// `async` + spawn_blocking so the window stays responsive while yt-dlp runs (~2-5 s).
#[tauri::command]
async fn resolve(app: tauri::AppHandle, url: String) -> Result<Resolved, String> {
    tauri::async_runtime::spawn_blocking(move || run_ytdlp(&ytdlp(&app)?, &url))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn ytdlp_version(app: tauri::AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || run(quiet(&ytdlp(&app)?).arg("--version")))
        .await
        .map_err(|e| e.to_string())?
}

/// Update yt-dlp with its own updater (`-U`, which checks the download's checksum).
/// The first time, we copy the bundled version to the app data folder and update that copy.
/// Returns the version now in use.
#[tauri::command]
async fn update_ytdlp(app: tauri::AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let local = local_ytdlp(&app)?;
        if !local.exists() {
            std::fs::create_dir_all(local.parent().unwrap()).map_err(|e| e.to_string())?;
            std::fs::copy(sidecar("yt-dlp")?, &local).map_err(|e| e.to_string())?; // keeps the executable bit on macOS
        }
        run(quiet(&local).arg("-U"))?;
        run(quiet(&local).arg("--version"))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn run_ytdlp(program: &Path, url: &str) -> Result<Resolved, String> {
    let mut cmd = quiet(program);
    cmd.args(["--no-playlist", "--no-warnings", "-j"])
        // itag 140 = m4a/AAC, plays in both WebView2 (Windows) and WebKit (macOS).
        .args(["-f", "140/bestaudio[ext=m4a]/bestaudio"])
        // Prefer the visionOS client: its stream URLs play without extra headers or tokens.
        // yt-dlp 2026.11.23 defaults to the TV client, whose URLs give 403 for some videos.
        // shortcut: pinned to what works in Nov 2026; if songs fail with "403"/"no supported source" after a
        // yt-dlp update, check which `c=` client the URL uses and adjust. Unknown clients are skipped, so this can't break resolving.
        .args(["--extractor-args", "youtube:player_client=visionos,default"])
        // yt-dlp needs a JS runtime to decode YouTube; point it at our bundled Deno.
        .arg("--js-runtimes")
        .arg(format!("deno:{}", sidecar("deno")?.display()))
        // `--` makes sure a pasted "link" can never be read as a yt-dlp option.
        .arg("--")
        .arg(url);
    let v: Value = serde_json::from_str(&run(&mut cmd)?).map_err(|e| e.to_string())?;
    parse(&v)
}

/// Pick the song fields out of one of yt-dlp's JSON objects (a video, or a search/playlist entry).
fn track(v: &Value) -> Track {
    let s = |k: &str| v[k].as_str().unwrap_or("").to_string();
    // Music videos have `artist`; everything else falls back to the channel name.
    let artist = [s("artist"), s("channel"), s("uploader")]
        .into_iter()
        .find(|a| !a.is_empty())
        .unwrap_or_default();
    let id = s("id");
    // Search/playlist entries have no single `thumbnail`; this YouTube URL always exists.
    let thumbnail = Some(s("thumbnail"))
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"));
    Track { id, title: s("title"), artist, thumbnail, duration: v["duration"].as_f64().unwrap_or(0.0) }
}

fn parse(v: &Value) -> Result<Resolved, String> {
    let stream_url = v["url"].as_str().unwrap_or("").to_string();
    if stream_url.is_empty() {
        return Err("no audio stream found for this link".into());
    }
    Ok(Resolved { track: track(v), stream_url })
}

/// Search YouTube (`ytsearch10:words`) or read a playlist URL, without resolving
/// each video (`--flat-playlist`), so it takes ~3 s even for hundreds of songs.
#[tauri::command]
async fn list(app: tauri::AppHandle, url: String) -> Result<Listing, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let json = run(quiet(&ytdlp(&app)?).args(["--flat-playlist", "-J", "--no-warnings", "--"]).arg(&url))?;
        let v: Value = serde_json::from_str(&json).map_err(|e| e.to_string())?;
        Ok(parse_listing(&v))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn parse_listing(v: &Value) -> Listing {
    let tracks = v["entries"]
        .as_array()
        .map(|a| a.iter().map(track).collect::<Vec<_>>())
        .unwrap_or_default()
        .into_iter()
        // Playlists keep placeholders for removed videos; they can't be played.
        .filter(|t| !t.id.is_empty() && t.title != "[Deleted video]" && t.title != "[Private video]")
        .collect();
    Listing { id: v["id"].as_str().unwrap_or("").into(), title: v["title"].as_str().unwrap_or("").into(), tracks }
}

// --- Library (queue + favorites) saved as JSON -------------------------------
// Windows: %APPDATA%\app.cuteplayer\library.json
// macOS:   ~/Library/Application Support/app.cuteplayer/library.json
fn library_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("library.json"))
}

/// Returns the saved JSON, or None on first run.
#[tauri::command]
fn load_library(app: tauri::AppHandle) -> Result<Option<String>, String> {
    read_library(&library_path(&app)?)
}

fn read_library(path: &Path) -> Result<Option<String>, String> {
    match std::fs::read_to_string(path) {
        Ok(s) if serde_json::from_str::<Value>(&s).is_ok() => Ok(Some(s)),
        // Broken file: keep a copy instead of silently overwriting the user's songs.
        Ok(_) => {
            std::fs::rename(path, path.with_extension("broken.json")).map_err(|e| e.to_string())?;
            Ok(None)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn save_library(app: tauri::AppHandle, json: String) -> Result<(), String> {
    write_library(&library_path(&app)?, &json)
}

fn write_library(path: &Path, json: &str) -> Result<(), String> {
    serde_json::from_str::<Value>(json).map_err(|e| format!("refusing to save invalid JSON: {e}"))?;
    // Write to a temp file, then rename: a crash mid-write can't corrupt library.json.
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, json).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

// --- Audio relay (stream://) for the spectrum ---------------------------------
// The spectrum reads the audio through Web Audio, which only sees sound from servers that allow
// it (CORS). YouTube's doesn't, so the player asks *us* for the audio and we fetch it from YouTube.
// URL from the page: stream://localhost/?u=<YouTube audio URL> (http://stream.localhost/?u=… on Windows).

/// Bytes per answer. The player asks again for the next piece (and for any seek position).
const CHUNK: u64 = 1024 * 1024; // ~1 min of audio at 128 kbit/s

/// Only ever relay YouTube's audio servers, never any other address.
fn allowed(url: &tauri::Url) -> bool {
    url.scheme() == "https" && url.host_str().is_some_and(|h| h.ends_with(".googlevideo.com"))
}

/// "bytes=START-" or "bytes=START-END" -> (start, end), never more than one CHUNK.
fn chunk_range(header: Option<&str>) -> (u64, u64) {
    let spec = header.and_then(|h| h.strip_prefix("bytes=")).unwrap_or("0-");
    let (a, b) = spec.split_once('-').unwrap_or(("0", ""));
    let start: u64 = a.trim().parse().unwrap_or(0);
    let wanted_end = b.trim().parse().unwrap_or(u64::MAX);
    (start, wanted_end.min(start + CHUNK - 1))
}

fn relay(req: &tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    use std::io::Read;
    use std::sync::OnceLock;
    use tauri::http::Response;
    // One shared HTTP client, so the connection to YouTube is reused between pieces.
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    let fail = |code: u16| Response::builder().status(code).header("Access-Control-Allow-Origin", "*").body(Vec::new()).unwrap();

    let target = tauri::Url::parse(&req.uri().to_string())
        .ok()
        .and_then(|u| u.query_pairs().find(|(k, _)| k == "u").map(|(_, v)| v.into_owned()))
        .and_then(|u| tauri::Url::parse(&u).ok());
    let Some(target) = target.filter(allowed) else { return fail(403) };

    let range = req.headers().get("range").and_then(|v| v.to_str().ok());
    let (start, end) = chunk_range(range);
    let agent = AGENT.get_or_init(|| ureq::AgentBuilder::new().build());
    let upstream = match agent.get(target.as_str()).set("Range", &format!("bytes={start}-{end}")).call() {
        Ok(r) => r,
        Err(ureq::Error::Status(code, _)) => return fail(code), // e.g. 403 when the URL expired
        Err(_) => return fail(502),
    };
    let status = upstream.status();
    let content_type = upstream.content_type().to_string();
    let content_range = upstream.header("Content-Range").map(str::to_string);
    let mut body = Vec::new();
    if upstream.into_reader().take(CHUNK).read_to_end(&mut body).is_err() {
        return fail(502);
    }
    let mut res = Response::builder()
        .status(status)
        .header("Content-Type", content_type)
        .header("Content-Length", body.len())
        .header("Accept-Ranges", "bytes")
        .header("Access-Control-Allow-Origin", "*"); // lets Web Audio read it
    if let Some(cr) = content_range {
        res = res.header("Content-Range", cr);
    }
    res.body(body).unwrap()
}

fn main() {
    tauri::Builder::default()
        // Each request runs on its own worker thread, so a slow download never blocks the window.
        .register_asynchronous_uri_scheme_protocol("stream", |_ctx, request, responder| {
            tauri::async_runtime::spawn_blocking(move || responder.respond(relay(&request)));
        })
        .invoke_handler(tauri::generate_handler![resolve, list, ytdlp_version, update_ytdlp, load_library, save_library])
        .run(tauri::generate_context!())
        .expect("error while running hihi player");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_falls_back_to_channel_and_needs_url() {
        let v: Value = serde_json::json!({
            "id": "abc", "title": "Song", "channel": "Chan",
            "thumbnail": "t.jpg", "duration": 19, "url": "https://x"
        });
        let r = parse(&v).unwrap();
        assert_eq!((r.track.artist.as_str(), r.track.duration), ("Chan", 19.0));
        assert!(parse(&serde_json::json!({ "title": "no url" })).is_err());
    }

    #[test]
    fn relay_only_youtube_and_caps_ranges() {
        let ok = tauri::Url::parse("https://rr1---sn-x.googlevideo.com/videoplayback?a=1").unwrap();
        let evil = tauri::Url::parse("https://googlevideo.com.evil.example/x").unwrap();
        let plain = tauri::Url::parse("http://rr1.googlevideo.com/x").unwrap();
        assert!(allowed(&ok) && !allowed(&evil) && !allowed(&plain));

        assert_eq!(chunk_range(None), (0, CHUNK - 1));
        assert_eq!(chunk_range(Some("bytes=100-")), (100, 100 + CHUNK - 1));
        assert_eq!(chunk_range(Some("bytes=0-99")), (0, 99));
        assert_eq!(chunk_range(Some("bytes=0-99999999")), (0, CHUNK - 1));
    }

    #[test]
    fn listing_skips_removed_videos_and_fills_thumbnails() {
        let v = serde_json::json!({ "id": "PL1", "title": "Mix", "entries": [
            { "id": "a", "title": "Song A", "uploader": "Up", "duration": 60 },
            { "id": "b", "title": "[Deleted video]" },
            { "id": "c", "title": "[Private video]" }
        ]});
        let l = parse_listing(&v);
        assert_eq!((l.id.as_str(), l.title.as_str(), l.tracks.len()), ("PL1", "Mix", 1));
        assert_eq!(l.tracks[0].artist, "Up");
        assert_eq!(l.tracks[0].thumbnail, "https://i.ytimg.com/vi/a/hqdefault.jpg");
    }

    #[test]
    fn library_roundtrip_and_broken_file_is_kept() {
        let dir = std::env::temp_dir().join("hihi-player-test");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("library.json");
        let _ = std::fs::remove_file(&p);
        assert_eq!(read_library(&p).unwrap(), None); // first run

        write_library(&p, r#"{"queue":[]}"#).unwrap();
        assert_eq!(read_library(&p).unwrap().as_deref(), Some(r#"{"queue":[]}"#));
        assert!(write_library(&p, "not json").is_err()); // old file untouched

        std::fs::write(&p, "{ broken").unwrap();
        assert_eq!(read_library(&p).unwrap(), None);
        assert!(p.with_extension("broken.json").exists());
    }
}
