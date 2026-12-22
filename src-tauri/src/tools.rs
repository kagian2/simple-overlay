//! LibreHardwareMonitor install and launch, running-app list, update check.

use serde::Serialize;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use windows::core::{w, HSTRING};
use windows::Win32::Foundation::{BOOL, HWND, LPARAM};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible, SW_SHOWMINNOACTIVE,
};

const LHM_EXE: &str = "LibreHardwareMonitor.exe";

fn client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .user_agent("simple-overlay")
        .build()
        .map_err(|e| e.to_string())
}

// ---------- LibreHardwareMonitor ----------

pub fn lhm_dir(data: &Path) -> PathBuf {
    data.join("lhm")
}

pub fn lhm_exe(data: &Path) -> Option<PathBuf> {
    let dir = lhm_dir(data);
    let direct = dir.join(LHM_EXE);
    if direct.is_file() {
        return Some(direct);
    }
    // Some zips wrap everything in one folder.
    std::fs::read_dir(&dir).ok()?.flatten().map(|e| e.path().join(LHM_EXE)).find(|p| p.is_file())
}

pub fn lhm_running() -> bool {
    let mut sys = sysinfo::System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    sys.processes().values().any(|p| p.name().eq_ignore_ascii_case(LHM_EXE))
}

pub fn kill_lhm() {
    let mut sys = sysinfo::System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    for p in sys.processes().values() {
        if p.name().eq_ignore_ascii_case(LHM_EXE) {
            p.kill();
        }
    }
}

/// Downloads the .NET Framework build of LHM (runs on stock Windows, no runtime to install),
/// extracts it, and makes it start minimized to the tray.
pub fn install_lhm(data: &Path) -> Result<PathBuf, String> {
    let client = client()?;
    let releases: serde_json::Value = client
        .get("https://api.github.com/repos/LibreHardwareMonitor/LibreHardwareMonitor/releases?per_page=10")
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("Can't reach GitHub: {e}"))?
        .json()
        .map_err(|e| e.to_string())?;
    let url = releases
        .as_array()
        .into_iter()
        .flatten()
        .filter(|r| !r["prerelease"].as_bool().unwrap_or(false))
        .flat_map(|r| r["assets"].as_array().cloned().unwrap_or_default())
        .find_map(|a| {
            let name = a["name"].as_str()?.to_lowercase();
            let framework = name == "librehardwaremonitor.zip" || name.contains("net472");
            framework.then(|| a["browser_download_url"].as_str().map(String::from)).flatten()
        })
        .ok_or("No LibreHardwareMonitor download found")?;
    let bytes = client
        .get(&url)
        .send()
        .and_then(|r| r.error_for_status())
        .and_then(|r| r.bytes())
        .map_err(|e| format!("Download failed: {e}"))?;

    let dir = lhm_dir(data);
    if lhm_running() {
        kill_lhm();
        std::thread::sleep(std::time::Duration::from_millis(800));
    }
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| e.to_string())?;
    zip.extract(&dir).map_err(|e| format!("Couldn't unpack: {e}"))?;
    let exe = lhm_exe(data).ok_or("LibreHardwareMonitor.exe wasn't in the download")?;

    // Start minimized, live in the tray, close to tray. Only on first install so user changes stick.
    let cfg = exe.with_file_name("LibreHardwareMonitor.config");
    if !cfg.exists() {
        for k in ["startMinMenuItem", "minTrayMenuItem", "minCloseMenuItem"] {
            set_lhm_setting(&cfg, k, "true");
        }
    }
    Ok(exe)
}

/// Sets `<add key=".." value=".." />` in LHM's appSettings file, creating it if needed.
fn set_lhm_setting(cfg: &Path, key: &str, value: &str) {
    let mut xml = std::fs::read_to_string(cfg).unwrap_or_default();
    if !xml.contains("</appSettings>") {
        xml = "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<configuration>\n  <appSettings>\n  </appSettings>\n</configuration>\n".into();
    }
    let needle = format!("key=\"{key}\"");
    if let Some(at) = xml.find(&needle) {
        let rest = &xml[at..];
        if let Some(v) = rest.find("value=\"") {
            let start = at + v + 7;
            if let Some(len) = xml[start..].find('"') {
                xml.replace_range(start..start + len, value);
            }
        }
    } else {
        let at = xml.find("  </appSettings>").or_else(|| xml.find("</appSettings>")).unwrap_or(0);
        xml.insert_str(at, &format!("    <add key=\"{key}\" value=\"{value}\" />\n"));
    }
    let _ = std::fs::write(cfg, xml);
}

/// LHM 0.9.6+ only shares readings through its local web server; turn it on, bound to this PC.
/// LHM rewrites the file when it exits, so this only sticks while LHM is closed.
fn enable_lhm_web(exe: &Path) {
    let cfg = exe.with_file_name("LibreHardwareMonitor.config");
    set_lhm_setting(&cfg, "runWebServerMenuItem", "true");
    set_lhm_setting(&cfg, "listenerIp", "127.0.0.1");
    set_lhm_setting(&cfg, "listenerPort", &crate::sensors::LHM_PORT.to_string());
    set_lhm_setting(&cfg, "authenticationEnabled", "false");
}

/// True when LHM's web server answers.
pub fn lhm_serving() -> bool {
    reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_millis(800))
        .no_proxy()
        .build()
        .ok()
        .and_then(|c| c.get(format!("http://127.0.0.1:{}/data.json", crate::sensors::LHM_PORT)).send().ok())
        .map(|r| r.status().is_success())
        .unwrap_or(false)
}

/// Closes a running LHM (only possible when simple overlay runs as admin, since LHM does),
/// turns its web server on and starts it again.
pub fn restart_lhm(exe: &Path) -> Result<(), String> {
    if lhm_running() {
        kill_lhm();
        for _ in 0..20 {
            std::thread::sleep(std::time::Duration::from_millis(150));
            if !lhm_running() {
                break;
            }
        }
        if lhm_running() {
            return Err("Quit LibreHardwareMonitor from its tray icon, then press Start it here. Or run simple overlay as administrator and it can do this itself.".into());
        }
    }
    start_lhm(exe)
}

/// Starts LHM minimized with its web server on. It asks for admin itself (its manifest
/// requires it), so this shows a UAC prompt unless simple overlay is already elevated.
pub fn start_lhm(exe: &Path) -> Result<(), String> {
    enable_lhm_web(exe);
    let file = HSTRING::from(exe.as_os_str());
    let dir = HSTRING::from(exe.parent().unwrap_or(Path::new(".")).as_os_str());
    let r = unsafe { ShellExecuteW(None, w!("open"), &file, None, &dir, SW_SHOWMINNOACTIVE) };
    if r.0 as isize > 32 {
        Ok(())
    } else {
        Err("LibreHardwareMonitor didn't start (the admin prompt may have been declined)".into())
    }
}

// ---------- running apps ----------

#[derive(Serialize, Clone)]
pub struct ProcInfo {
    pub exe: String,
    pub title: String,
    pub windowed: bool,
}

unsafe extern "system" fn enum_windows(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let out = &mut *(lparam.0 as *mut Vec<(u32, String)>);
    if IsWindowVisible(hwnd).as_bool() {
        let mut buf = [0u16; 512];
        let n = GetWindowTextW(hwnd, &mut buf);
        if n > 0 {
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            out.push((pid, String::from_utf16_lossy(&buf[..n as usize])));
        }
    }
    true.into()
}

const SKIP: &[&str] = &[
    "explorer.exe", "textinputhost.exe", "applicationframehost.exe", "systemsettings.exe",
    "shellexperiencehost.exe", "searchhost.exe", "startmenuexperiencehost.exe", "lockapp.exe",
    "nvidia overlay.exe", "msedgewebview2.exe", "simple-overlay.exe", "simple overlay.exe",
];

/// Apps with visible windows first (with their window title), then every other process.
pub fn list_processes() -> Vec<ProcInfo> {
    let own = std::process::id();
    let mut wins: Vec<(u32, String)> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(enum_windows), LPARAM(&mut wins as *mut _ as isize));
    }
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for (pid, title) in wins {
        if pid == own {
            continue;
        }
        let Some(exe) = crate::winutil::exe_name(pid) else { continue };
        if exe.is_empty() || SKIP.contains(&exe.as_str()) || !seen.insert(exe.clone()) {
            continue;
        }
        out.push(ProcInfo { exe, title, windowed: true });
    }
    out.sort_by(|a, b| a.exe.cmp(&b.exe));

    let mut sys = sysinfo::System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    let mut rest: Vec<String> = sys
        .processes()
        .values()
        .map(|p| p.name().to_string_lossy().to_lowercase())
        .filter(|n| n.ends_with(".exe") && !SKIP.contains(&n.as_str()))
        .filter(|n| seen.insert(n.clone()))
        .collect();
    rest.sort();
    out.extend(rest.into_iter().map(|exe| ProcInfo { exe, title: String::new(), windowed: false }));
    out
}

// ---------- updates ----------

#[derive(Serialize, Clone)]
pub struct UpdateInfo {
    pub version: String,
    pub current: String,
    pub notes: String,
    pub url: String,
}

fn parse_ver(s: &str) -> Vec<u64> {
    s.trim_start_matches('v').split('.').map(|p| p.parse().unwrap_or(0)).collect()
}

pub fn check_update() -> Result<Option<UpdateInfo>, String> {
    let rel: serde_json::Value = client()?
        .get("https://api.github.com/repos/kagian2/simple-overlay/releases/latest")
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("Can't reach GitHub: {e}"))?
        .json()
        .map_err(|e| e.to_string())?;
    let tag = rel["tag_name"].as_str().unwrap_or("").to_string();
    let current = env!("CARGO_PKG_VERSION").to_string();
    if parse_ver(&tag) <= parse_ver(&current) {
        return Ok(None);
    }
    let url = rel["assets"]
        .as_array()
        .into_iter()
        .flatten()
        .find_map(|a| {
            let n = a["name"].as_str()?;
            n.ends_with("-setup.exe").then(|| a["browser_download_url"].as_str().map(String::from)).flatten()
        })
        .ok_or("The new release has no installer")?;
    Ok(Some(UpdateInfo {
        version: tag.trim_start_matches('v').to_string(),
        current,
        notes: rel["body"].as_str().unwrap_or("").to_string(),
        url,
    }))
}

/// Downloads the installer to temp and starts it. The caller exits the app.
pub fn download_and_run_installer(url: &str) -> Result<(), String> {
    if !url.starts_with("https://github.com/kagian2/simple-overlay/") {
        return Err("Unexpected download address".into());
    }
    let bytes = client()?
        .get(url)
        .send()
        .and_then(|r| r.error_for_status())
        .and_then(|r| r.bytes())
        .map_err(|e| format!("Download failed: {e}"))?;
    let path = std::env::temp_dir().join("simple-overlay-setup.exe");
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    std::process::Command::new(&path).spawn().map_err(|e| e.to_string())?;
    Ok(())
}

// ---------- PresentMon and PawnIO ----------

fn github_asset(client: &reqwest::blocking::Client, api: &str, pick: impl Fn(&str) -> bool) -> Result<String, String> {
    let releases: serde_json::Value = client
        .get(api)
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("Can't reach GitHub: {e}"))?
        .json()
        .map_err(|e| e.to_string())?;
    let list = if releases.is_array() { releases.as_array().cloned().unwrap_or_default() } else { vec![releases] };
    list.iter()
        .filter(|r| !r["prerelease"].as_bool().unwrap_or(false))
        .flat_map(|r| r["assets"].as_array().cloned().unwrap_or_default())
        .find_map(|a| {
            let name = a["name"].as_str()?.to_lowercase();
            pick(&name).then(|| a["browser_download_url"].as_str().map(String::from)).flatten()
        })
        .ok_or_else(|| "No matching download found".to_string())
}

/// Downloads the PresentMon console app (FPS and frame times) from its official releases.
pub fn fetch_presentmon(dir: &Path) -> Result<String, String> {
    let client = client()?;
    let url = github_asset(&client, "https://api.github.com/repos/GameTechDev/PresentMon/releases?per_page=30", |n| {
        n.starts_with("presentmon-") && n.ends_with("-x64.exe")
    })?;
    let bytes = client
        .get(&url)
        .send()
        .and_then(|r| r.error_for_status())
        .and_then(|r| r.bytes())
        .map_err(|e| format!("Download failed: {e}"))?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let out = dir.join("PresentMon.exe");
    std::fs::write(&out, &bytes).map_err(|e| e.to_string())?;
    Ok(out.to_string_lossy().into_owned())
}

/// PawnIO is the signed driver LibreHardwareMonitor uses for CPU temperatures.
pub fn pawnio_installed() -> bool {
    use std::os::windows::process::CommandExt;
    std::process::Command::new("sc")
        .args(["query", "PawnIO"])
        .creation_flags(0x0800_0000)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

/// Installs PawnIO silently from its official releases. Needs administrator rights.
pub fn install_pawnio() -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let client = client()?;
    let url = github_asset(&client, "https://api.github.com/repos/namazso/PawnIO.Setup/releases/latest", |n| n == "pawnio_setup.exe")?;
    let bytes = client
        .get(&url)
        .send()
        .and_then(|r| r.error_for_status())
        .and_then(|r| r.bytes())
        .map_err(|e| format!("Download failed: {e}"))?;
    let path = std::env::temp_dir().join("PawnIO_setup.exe");
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    let status = std::process::Command::new(&path)
        .args(["-install", "-silent"])
        .creation_flags(0x0800_0000)
        .status()
        .map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&path);
    if status.success() || pawnio_installed() { Ok(()) } else { Err("The PawnIO installer failed".into()) }
}
