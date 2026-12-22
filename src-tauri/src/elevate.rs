//! Running as administrator without a UAC prompt every time.
//!
//! The first elevated start registers two scheduled tasks that run simple overlay with the
//! highest privileges: one with no trigger (started on demand by a normal-rights launch, so
//! double-clicking the exe never prompts) and one at sign-in for "Start with Windows".
//! Windows skips elevated programs in the Run key, which is why sign-in uses a task too.

use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use windows::core::{w, HSTRING};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

const TASK_LAUNCH: &str = "simple overlay\\Launch";
const TASK_LOGON: &str = "simple overlay\\Start at sign-in";
const NO_WINDOW: u32 = 0x0800_0000;

/// %APPDATA%\com.kagian.simpleoverlay, readable before Tauri starts.
fn data_dir() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join("com.kagian.simpleoverlay"))
}

fn record_path() -> Option<PathBuf> {
    data_dir().map(|d| d.join("elevate-task.txt"))
}

/// The "Run as administrator" setting, read straight from the config file. On by default.
pub fn wanted() -> bool {
    data_dir()
        .and_then(|d| std::fs::read_to_string(d.join("config.json")).ok())
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .map(|v| v["runAsAdmin"].as_bool().unwrap_or(true))
        .unwrap_or(true)
}

fn schtasks(args: &[&str]) -> bool {
    Command::new("schtasks")
        .args(args)
        .creation_flags(NO_WINDOW)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

fn task_exists(name: &str) -> bool {
    schtasks(&["/query", "/tn", name])
}

/// True when the on-demand task points at this exe.
fn launch_task_is_ours() -> bool {
    let (Some(rec), Ok(exe)) = (record_path(), std::env::current_exe()) else { return false };
    let saved = std::fs::read_to_string(rec).unwrap_or_default();
    saved.trim().eq_ignore_ascii_case(&exe.to_string_lossy()) && task_exists(TASK_LAUNCH)
}

fn runas_self(args: &str) -> bool {
    let Ok(exe) = std::env::current_exe() else { return false };
    let exe = HSTRING::from(exe.as_os_str());
    let params = HSTRING::from(args);
    let r = unsafe { ShellExecuteW(None, w!("runas"), &exe, &params, None, SW_SHOWNORMAL) };
    r.0 as isize > 32
}

/// Called before anything else. Starts an elevated copy and returns true if this process
/// should exit; false to carry on (already elevated, turned off, or the prompt was declined).
pub fn relaunch_elevated_if_needed(minimized: bool) -> bool {
    if crate::winutil::is_elevated() || !wanted() || std::env::args().any(|a| a == "--no-elevate") {
        return false;
    }
    if launch_task_is_ours() {
        let task = if minimized && task_exists(TASK_LOGON) { TASK_LOGON } else { TASK_LAUNCH };
        if schtasks(&["/run", "/tn", task]) {
            return true;
        }
    }
    runas_self(if minimized { "--minimized" } else { "" })
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

fn user_id() -> String {
    let user = std::env::var("USERNAME").unwrap_or_default();
    match std::env::var("USERDOMAIN") {
        Ok(d) if !d.is_empty() => format!("{d}\\{user}"),
        _ => user,
    }
}

fn create_task(name: &str, exe: &Path, args: &str, at_logon: bool) -> Result<(), String> {
    let user = xml_escape(&user_id());
    let dir = exe.parent().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    let triggers = if at_logon {
        format!("<Triggers><LogonTrigger><Enabled>true</Enabled><UserId>{user}</UserId><Delay>PT3S</Delay></LogonTrigger></Triggers>")
    } else {
        String::new()
    };
    let xml = format!(
        r#"<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Starts simple overlay with administrator rights, without a prompt.</Description></RegistrationInfo>
  {triggers}
  <Principals><Principal id="Author"><UserId>{user}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>HighestAvailable</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>Parallel</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>false</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>4</Priority>
  </Settings>
  <Actions Context="Author"><Exec><Command>{exe}</Command><Arguments>{args}</Arguments><WorkingDirectory>{dir}</WorkingDirectory></Exec></Actions>
</Task>"#,
        exe = xml_escape(&exe.to_string_lossy()),
        args = xml_escape(args),
        dir = xml_escape(&dir),
    );
    // Task Scheduler wants UTF-16 with a byte order mark.
    let mut bytes = vec![0xFF, 0xFE];
    for u in xml.encode_utf16() {
        bytes.extend_from_slice(&u.to_le_bytes());
    }
    let tmp = std::env::temp_dir().join(format!("simple-overlay-task-{}.xml", std::process::id()));
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    let ok = schtasks(&["/create", "/tn", name, "/xml", &tmp.to_string_lossy(), "/f"]);
    let _ = std::fs::remove_file(&tmp);
    if ok { Ok(()) } else { Err(format!("Couldn't create the scheduled task \"{name}\"")) }
}

/// Run once per elevated start: keeps the on-demand task pointing at this exe, and the
/// sign-in task too if it exists.
pub fn register_launch_task() {
    let Ok(exe) = std::env::current_exe() else { return };
    if !crate::winutil::is_elevated() {
        return;
    }
    if !launch_task_is_ours() && create_task(TASK_LAUNCH, &exe, "", false).is_ok() {
        if let Some(rec) = record_path() {
            let _ = std::fs::create_dir_all(rec.parent().unwrap());
            let _ = std::fs::write(rec, exe.to_string_lossy().as_bytes());
        }
        if task_exists(TASK_LOGON) {
            let _ = create_task(TASK_LOGON, &exe, "--minimized", true);
        }
    }
}

pub fn logon_task_enabled() -> bool {
    task_exists(TASK_LOGON)
}

/// Start with Windows, elevated. Needs this process to be elevated.
pub fn set_logon_task(on: bool) -> Result<(), String> {
    if on {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        create_task(TASK_LOGON, &exe, "--minimized", true)
    } else if task_exists(TASK_LOGON) {
        if schtasks(&["/delete", "/tn", TASK_LOGON, "/f"]) { Ok(()) } else { Err("Couldn't remove the sign-in task".into()) }
    } else {
        Ok(())
    }
}
