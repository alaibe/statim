//! Error reports to `GlitchTip` in Sentry's envelope; the core, from the `use` lines to `auth`, is shared with Kestrel's
//! and Grenier's `error_reports.rs`.

use std::collections::HashSet;
use std::sync::Mutex;

use serde::Deserialize;
use serde_json::{json, Value};

pub const ENDPOINT: &str = "https://errors.laibe.cc/api/4/envelope/";
const KEY: &str = "28a6ec1831dc4f6797cc9a2f518ea33e";
const APP: &str = "statim";
const TIMEOUT_SECONDS: u64 = 5;
const MAX_REPORTS: usize = 10;
const MAX_FRAMES: usize = 30;
const MAX_TYPE: usize = 67;
const MAX_FUNCTION: usize = 40;
const MAX_FILE: usize = 91;
const MAX_VERSION: usize = 40;
const UNKNOWN: &str = "?";

/// What caught the error. The page can't claim a panic.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Render,
    Caught,
    Unhandled,
    Rejection,
    #[serde(skip_deserializing)]
    Panic,
}

impl Source {
    fn name(self) -> &'static str {
        match self {
            Source::Render => "render",
            Source::Caught => "caught",
            Source::Unhandled => "unhandled",
            Source::Rejection => "rejection",
            Source::Panic => "panic",
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Frame {
    pub function: String,
    pub file: String,
    pub line: u32,
    pub column: u32,
}

/// All a report says of an error, and all the page can send: any other field is refused.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Report {
    pub source: Source,
    #[serde(rename = "type")]
    pub class: String,
    /// Innermost first.
    pub frames: Vec<Frame>,
}

fn is_class(text: &str) -> bool {
    text.len() <= MAX_TYPE
        && (text.ends_with("Error") || text.ends_with("Exception"))
        && text.bytes().all(|byte| byte.is_ascii_alphabetic())
}

fn is_function(text: &str) -> bool {
    text == UNKNOWN
        || (text.len() <= MAX_FUNCTION
            && !text.starts_with(|first: char| first.is_ascii_digit())
            && !text.is_empty()
            && text
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$')))
}

/// A bundle's file name, with no folder.
fn is_file(text: &str) -> bool {
    let Some((stem, extension)) = text.rsplit_once('.') else {
        return text == "bundle";
    };
    text.len() <= MAX_FILE
        && !stem.is_empty()
        && matches!(extension, "js" | "mjs" | "jsbundle" | "bundle" | "hbc")
        && stem
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.'))
}

impl Report {
    /// Whether the page's report holds only what one may: a class name, function names and bundle file names.
    pub fn is_allowed(&self) -> bool {
        is_class(&self.class)
            && self.frames.len() <= MAX_FRAMES
            && self
                .frames
                .iter()
                .all(|frame| is_function(&frame.function) && is_file(&frame.file))
    }

    /// A panic's place in the source, never its message.
    pub fn panic(file: &str, line: u32, column: u32) -> Report {
        Report {
            source: Source::Panic,
            class: "panic".into(),
            frames: vec![Frame {
                function: UNKNOWN.into(),
                file: source_file(file),
                line,
                column,
            }],
        }
    }

    /// The same error caught twice, as a render error can be, has one key.
    fn key(&self) -> String {
        format!("{} {:?}", self.class, self.frames)
    }
}

/// `tokio-1.52.0/src/task.rs` of `/Users/someone/.cargo/registry/src/index/tokio-1.52.0/src/task.rs`: no folder of the
/// Mac or runner that built the app.
fn source_file(path: &str) -> String {
    let path = path.replace('\\', "/");
    let start = match path.rfind("/src/") {
        Some(src) => path[..src].rfind('/').map_or(0, |slash| slash + 1),
        None if path.starts_with("src/") => 0,
        None => path.rfind('/').map_or(0, |slash| slash + 1),
    };
    let file = &path[start..];
    let is_plain = file.len() <= MAX_FILE
        && file
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.' | b'/' | b'+'));
    if is_plain { file } else { UNKNOWN }.to_string()
}

/// The reports sent since launch: the same error goes once, and at most `MAX_REPORTS` go in all.
#[derive(Default)]
pub struct Sent(Mutex<HashSet<String>>);

impl Sent {
    /// `try_lock`: a panic hook must never wait for a lock its own thread may hold.
    pub fn admits(&self, report: &Report) -> bool {
        let Ok(mut keys) = self.0.try_lock() else {
            return false;
        };
        keys.len() < MAX_REPORTS && keys.insert(report.key())
    }
}

/// What a report says of the app and the computer.
#[derive(Clone, Debug)]
pub struct System {
    pub version: String,
    pub os: &'static str,
    pub os_version: Option<String>,
    pub arch: &'static str,
}

/// `text` when it reads as a version, such as "26.1" or "Ubuntu 24.04".
pub fn plain_version(text: &str) -> Option<String> {
    let text = text.trim();
    let is_plain = !text.is_empty()
        && text.len() <= MAX_VERSION
        && text
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b' ' | b'.' | b'-'));
    is_plain.then(|| text.to_string())
}

pub fn event(report: &Report, id: &str, now: u64, system: &System) -> Value {
    let is_panic = report.source == Source::Panic;
    // Sentry lists the outermost call first. `app:///` lets `GlitchTip` find a bundle's source map by its name.
    let frames: Vec<Value> = report
        .frames
        .iter()
        .rev()
        .map(|frame| {
            let mut value = json!({
                "function": frame.function,
                "filename": frame.file,
                "lineno": frame.line,
                "colno": frame.column,
                "in_app": true,
            });
            if !is_panic {
                value["abs_path"] = json!(format!("app:///{}", frame.file));
            }
            value
        })
        .collect();
    let place = report.frames.first().map_or_else(String::new, |frame| {
        format!("{}:{}:{}", frame.file, frame.line, frame.column)
    });
    let mut os = json!({ "name": system.os });
    if let Some(version) = &system.os_version {
        os["version"] = json!(version);
    }
    json!({
        "event_id": id,
        "timestamp": now,
        "platform": if is_panic { "rust" } else { "javascript" },
        "level": "error",
        "release": format!("{APP}@{}", system.version),
        "exception": { "values": [{
            "type": report.class,
            "mechanism": { "type": report.source.name(), "handled": matches!(report.source, Source::Render | Source::Caught) },
            "stacktrace": { "frames": frames },
        }] },
        "contexts": { "os": os, "device": { "arch": system.arch } },
        "tags": { "source": report.source.name() },
        "fingerprint": [report.class, place],
    })
}

pub fn envelope(event: &Value) -> String {
    let payload = event.to_string();
    let head = json!({ "event_id": event["event_id"] });
    let item = json!({ "type": "event", "length": payload.len() });
    format!("{head}\n{item}\n{payload}\n")
}

pub fn agent(version: &str) -> String {
    format!("{APP}/{version}")
}

pub fn auth(version: &str) -> String {
    format!(
        "Sentry sentry_version=7, sentry_key={KEY}, sentry_client={}",
        agent(version)
    )
}

#[cfg(target_os = "macos")]
pub fn system_version() -> Option<String> {
    let plist = std::fs::read_to_string("/System/Library/CoreServices/SystemVersion.plist").ok()?;
    let (_, rest) = plist.split_once("<key>ProductVersion</key>")?;
    let (_, rest) = rest.split_once("<string>")?;
    plain_version(rest.split_once("</string>")?.0)
}

#[cfg(target_os = "windows")]
pub fn system_version() -> Option<String> {
    let version = windows_version::OsVersion::current();
    plain_version(&format!("{}.{}.{}", version.major, version.minor, version.build))
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub fn system_version() -> Option<String> {
    let release = std::fs::read_to_string("/etc/os-release").ok()?;
    let field = |key: &str| {
        let value = release.lines().find_map(|line| line.strip_prefix(key))?;
        Some(value.trim_matches('"').to_string())
    };
    let version = field("VERSION_ID=").unwrap_or_default();
    plain_version(&format!("{} {version}", field("NAME=")?))
}

// The shell: Statim's panics and its Tauri commands. The page keeps the switch, in the vault, and tells what it says.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::ipc::{InvokeBody, Request};
use tauri::State;

use crate::usage::{client, Os};

const PANIC_THREAD: &str = "error-report";

pub struct ErrorReports {
    sends: bool,
    /// Set by the page: an account exists, the app is open and the switch is on.
    allowed: AtomicBool,
    system: System,
    sent: Sent,
}

impl ErrorReports {
    pub fn new(sends: bool, version: String) -> ErrorReports {
        let os = match Os::current() {
            Os::MacOs => "macOS",
            Os::Windows => "Windows",
            Os::Linux => "Linux",
        };
        ErrorReports {
            sends,
            allowed: AtomicBool::new(false),
            system: System {
                version,
                os,
                os_version: system_version(),
                arch: std::env::consts::ARCH,
            },
            sent: Sent::default(),
        }
    }

    pub fn allow(&self, on: bool) {
        self.allowed.store(on, Ordering::SeqCst);
    }

    /// None in a debug build, when not allowed, for an error already sent or past the launch's limit.
    pub fn envelope(&self, report: &Report, now: u64) -> Option<String> {
        if !self.sends || !self.allowed.load(Ordering::SeqCst) || !self.sent.admits(report) {
            return None;
        }
        let mut id = [0u8; 16];
        getrandom::getrandom(&mut id).ok()?;
        let id: String = id.iter().map(|byte| format!("{byte:02x}")).collect();
        Some(envelope(&event(report, &id, now, &self.system)))
    }
}

fn now_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs())
}

async fn post(endpoint: &str, version: &str, body: String) -> reqwest::Result<()> {
    client(&agent(version), TIMEOUT_SECONDS)?
        .post(endpoint)
        .header("content-type", "application/x-sentry-envelope")
        .header("x-sentry-auth", auth(version))
        .body(body)
        .send()
        .await?;
    Ok(())
}

/// Reports each panic from a thread of its own that nothing waits for, so a panic that ends the app may go unreported.
pub fn watch_panics(reports: Arc<ErrorReports>) {
    if !reports.sends {
        return;
    }
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        previous(info);
        let Some(place) = info.location() else { return };
        if std::thread::current().name() == Some(PANIC_THREAD) {
            return;
        }
        let report = Report::panic(place.file(), place.line(), place.column());
        let reports = Arc::clone(&reports);
        let _ = std::thread::Builder::new().name(PANIC_THREAD.into()).spawn(move || {
            if let Some(body) = reports.envelope(&report, now_seconds()) {
                let _ = tauri::async_runtime::block_on(post(ENDPOINT, &reports.system.version, body));
            }
        });
    }));
}

/// The page's report, read whole so that any other field is refused; fire and forget.
#[tauri::command]
pub fn error_report(request: Request<'_>, reports: State<'_, Arc<ErrorReports>>) -> Result<(), String> {
    let InvokeBody::Json(args) = request.body() else {
        return Err("an error report takes JSON".into());
    };
    let report = Report::deserialize(args).map_err(|error| error.to_string())?;
    if !report.is_allowed() {
        return Err("the report holds something other than names and places".into());
    }
    if let Some(body) = reports.envelope(&report, now_seconds()) {
        let version = reports.system.version.clone();
        tauri::async_runtime::spawn(async move {
            let _ = post(ENDPOINT, &version, body).await;
        });
    }
    Ok(())
}

/// Not async, so that two changes land in order.
#[tauri::command]
pub fn error_reports_allow(on: bool, reports: State<'_, Arc<ErrorReports>>) {
    reports.allow(on);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;

    /// Stands for a person's own text wherever one could slip in.
    const MARKER: &str = "someone@example.com";

    fn page_report() -> Value {
        json!({
            "source": "render",
            "type": "TypeError",
            "frames": [
                { "function": "Xe", "file": "index-D8KD3WVM.js", "line": 41, "column": 1207 },
                { "function": "?", "file": "bundle", "line": 1, "column": 2 },
            ],
        })
    }

    fn report_at(line: u32) -> Report {
        let mut report: Report = serde_json::from_value(page_report()).unwrap();
        report.frames[0].line = line;
        report
    }

    fn is_accepted(args: &Value) -> bool {
        Report::deserialize(args).is_ok_and(|report| report.is_allowed())
    }

    #[test]
    fn a_caught_error_counts_as_handled() {
        let mut args = page_report();
        args["source"] = json!("caught");
        assert!(is_accepted(&args));
        let report: Report = serde_json::from_value(args).unwrap();
        let system = System {
            version: "1.2.3".into(),
            os: "macOS",
            os_version: None,
            arch: "aarch64",
        };
        let body = event(&report, "0", 0, &system);
        assert_eq!(
            body["exception"]["values"][0]["mechanism"],
            json!({ "type": "caught", "handled": true })
        );
    }

    #[test]
    fn e01_the_event_holds_only_the_listed_fields() {
        let system = System {
            version: "1.2.3".into(),
            os: "macOS",
            os_version: Some("26.1".into()),
            arch: "aarch64",
        };
        let id = "0123456789abcdef0123456789abcdef";
        let body = event(&report_at(41), id, 1_797_811_200, &system);
        assert_eq!(
            body,
            json!({
                "event_id": id,
                "timestamp": 1_797_811_200,
                "platform": "javascript",
                "level": "error",
                "release": format!("{APP}@1.2.3"),
                "exception": { "values": [{
                    "type": "TypeError",
                    "mechanism": { "type": "render", "handled": true },
                    "stacktrace": { "frames": [
                        { "function": "?", "filename": "bundle", "abs_path": "app:///bundle", "lineno": 1, "colno": 2, "in_app": true },
                        { "function": "Xe", "filename": "index-D8KD3WVM.js", "abs_path": "app:///index-D8KD3WVM.js", "lineno": 41, "colno": 1207, "in_app": true },
                    ] },
                }] },
                "contexts": { "os": { "name": "macOS", "version": "26.1" }, "device": { "arch": "aarch64" } },
                "tags": { "source": "render" },
                "fingerprint": ["TypeError", "index-D8KD3WVM.js:41:1207"],
            })
        );
        let text = envelope(&body);
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[0], format!(r#"{{"event_id":"{id}"}}"#));
        let item: Value = serde_json::from_str(lines[1]).unwrap();
        assert_eq!(item, json!({ "type": "event", "length": lines[2].len() }));
        assert_eq!(serde_json::from_str::<Value>(lines[2]).unwrap(), body);
    }

    #[test]
    fn e02_a_field_or_text_a_report_may_not_hold_is_refused() {
        assert!(is_accepted(&page_report()));
        for (path, value) in [
            ("/message", json!(MARKER)),
            ("/url", json!(MARKER)),
            ("/source", json!("panic")),
            ("/source", json!(MARKER)),
            ("/type", json!(MARKER)),
            ("/type", json!(format!("{MARKER} Error"))),
            ("/type", json!(format!("{}Error", "a".repeat(80)))),
            ("/frames/0/vars", json!(MARKER)),
            ("/frames/0/function", json!(MARKER)),
            ("/frames/0/function", json!("a".repeat(41))),
            ("/frames/0/function", json!("")),
            ("/frames/0/file", json!("/Users/someone/index.js")),
            ("/frames/0/file", json!(MARKER)),
            ("/frames/0/file", json!("notes.txt")),
            ("/frames/0/line", json!(-1)),
            (
                "/frames",
                json!(vec![page_report()["frames"][0].clone(); MAX_FRAMES + 1]),
            ),
        ] {
            let mut args = page_report();
            let (parent, key) = path.rsplit_once('/').unwrap();
            args.pointer_mut(parent).unwrap()[key] = value;
            assert!(!is_accepted(&args), "{args}");
        }
    }

    #[test]
    fn e03_a_panic_gives_its_place_without_the_builders_folders() {
        for (path, file) in [
            ("src/usage.rs", "src/usage.rs"),
            (
                "crates/kestrel-core/src/backend/mod.rs",
                "kestrel-core/src/backend/mod.rs",
            ),
            (
                "/Users/someone/.cargo/registry/src/index.crates.io-1949cf8c6b5b557f/tokio-1.52.0/src/task.rs",
                "tokio-1.52.0/src/task.rs",
            ),
            (
                r"C:\Users\someone\.cargo\registry\src\index\wry-0.55.0\src\lib.rs",
                "wry-0.55.0/src/lib.rs",
            ),
            ("/rustc/0a1b2c/library/core/src/option.rs", "core/src/option.rs"),
            ("/Users/someone/build.rs", "build.rs"),
            ("/Users/someone/some one@example.rs", "?"),
        ] {
            assert_eq!(source_file(path), file);
        }
        let report = Report::panic("/Users/someone/app/src/lib.rs", 7, 9);
        let system = System {
            version: "1.2.3".into(),
            os: "Linux",
            os_version: None,
            arch: "x86_64",
        };
        let body = event(&report, "00", 0, &system);
        assert_eq!(body["platform"], "rust");
        assert_eq!(
            body["exception"]["values"][0]["stacktrace"]["frames"],
            json!([{ "function": "?", "filename": "app/src/lib.rs", "lineno": 7, "colno": 9, "in_app": true }])
        );
        assert!(!body.to_string().contains("someone"));
    }

    #[test]
    fn e04_the_same_error_goes_once_and_ten_at_most() {
        let sent = Sent::default();
        assert!(sent.admits(&report_at(1)));
        let mut again = report_at(1);
        again.source = Source::Unhandled;
        assert!(!sent.admits(&again));
        for line in 2..=10 {
            assert!(sent.admits(&report_at(line)), "{line}");
        }
        assert!(!sent.admits(&report_at(11)));
    }

    #[test]
    fn e05_this_systems_version_is_plain() {
        assert!(system_version().is_some());
        assert_eq!(plain_version(" Ubuntu 24.04 ").as_deref(), Some("Ubuntu 24.04"));
        assert_eq!(plain_version(""), None);
        assert_eq!(plain_version(MARKER), None);
        assert_eq!(plain_version(&"1".repeat(41)), None);
    }

    fn reports(sends: bool) -> ErrorReports {
        let reports = ErrorReports::new(sends, "1.2.3".into());
        reports.allow(true);
        reports
    }

    #[test]
    fn e06_a_debug_build_sends_nothing() {
        assert!(reports(false).envelope(&report_at(1), 0).is_none());
        assert!(reports(true).envelope(&report_at(1), 0).is_some());
    }

    #[test]
    fn e07_nothing_goes_until_the_page_allows_it_nor_once_it_stops() {
        assert!(ErrorReports::new(true, "1.2.3".into())
            .envelope(&report_at(1), 0)
            .is_none());
        let reports = reports(true);
        reports.allow(false);
        assert!(reports.envelope(&report_at(1), 0).is_none());
        reports.allow(true);
        assert!(reports.envelope(&report_at(1), 0).is_some());
    }

    #[test]
    fn e09_post_sends_the_envelope_with_sentrys_headers() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}/api/4/envelope/", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut head = Vec::new();
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if line == "\r\n" {
                    break;
                }
                head.push(line.trim_end().to_ascii_lowercase());
            }
            let length = head.iter().find_map(|line| line.strip_prefix("content-length: "));
            let mut body = vec![0; length.unwrap().parse().unwrap()];
            reader.read_exact(&mut body).unwrap();
            write!(&stream, "HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n").unwrap();
            (head, String::from_utf8(body).unwrap())
        });
        tauri::async_runtime::block_on(post(&endpoint, "1.2.3", "{}\n".into())).unwrap();
        let (head, body) = server.join().unwrap();
        assert_eq!(body, "{}\n");
        assert_eq!(head[0], "post /api/4/envelope/ http/1.1");
        for line in [
            "content-type: application/x-sentry-envelope".to_string(),
            format!("user-agent: {APP}/1.2.3"),
            format!("x-sentry-auth: sentry sentry_version=7, sentry_key={KEY}, sentry_client={APP}/1.2.3"),
        ] {
            assert!(head.contains(&line), "{line}: {head:?}");
        }
    }
}
