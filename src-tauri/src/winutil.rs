//! Small Win32 helpers: foreground process, battery, elevation.

use windows::core::{w, HSTRING, PWSTR};
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Shell::{IsUserAnAdmin, ShellExecuteW};
use windows::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetWindowThreadProcessId, SW_SHOWNORMAL,
};

/// A job object that kills its processes when this app exits, even on a crash, so a
/// PresentMon child never outlives us.
pub struct KillJob(windows::Win32::Foundation::HANDLE);
unsafe impl Send for KillJob {}

impl KillJob {
    pub fn new() -> Option<Self> {
        use windows::Win32::System::JobObjects::*;
        unsafe {
            let h = CreateJobObjectW(None, None).ok()?;
            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(
                h,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const core::ffi::c_void,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
            .ok()?;
            Some(Self(h))
        }
    }

    pub fn assign(&self, child: &std::process::Child) {
        use std::os::windows::io::AsRawHandle;
        unsafe {
            let _ = windows::Win32::System::JobObjects::AssignProcessToJobObject(
                self.0,
                windows::Win32::Foundation::HANDLE(child.as_raw_handle() as _),
            );
        }
    }
}

/// The process that owns the foreground window: (pid, lowercase exe name).
pub fn foreground() -> Option<(u32, String)> {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return None;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return None;
        }
        Some((pid, exe_name(pid).unwrap_or_default()))
    }
}

pub fn exe_name(pid: u32) -> Option<String> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len)
            .is_ok();
        let _ = CloseHandle(h);
        if !ok {
            return None;
        }
        let path = String::from_utf16_lossy(&buf[..len as usize]);
        Some(path.rsplit('\\').next().unwrap_or("").to_lowercase())
    }
}

/// (percent, charging). None when the machine has no battery.
pub fn battery() -> Option<(f64, bool)> {
    unsafe {
        let mut s = SYSTEM_POWER_STATUS::default();
        GetSystemPowerStatus(&mut s).ok()?;
        if s.BatteryFlag == 128 || s.BatteryFlag == 255 || s.BatteryLifePercent == 255 {
            return None;
        }
        Some((s.BatteryLifePercent as f64, s.ACLineStatus == 1))
    }
}

pub fn is_elevated() -> bool {
    unsafe { IsUserAnAdmin().as_bool() }
}

/// Starts a new elevated copy of this exe. Returns false if the user declined the prompt.
pub fn relaunch_as_admin() -> bool {
    let Ok(exe) = std::env::current_exe() else {
        return false;
    };
    let exe = HSTRING::from(exe.as_os_str());
    let r = unsafe { ShellExecuteW(None, w!("runas"), &exe, None, None, SW_SHOWNORMAL) };
    r.0 as isize > 32
}

/// True while the key or mouse button is held, wherever focus is.
pub fn key_down(vk: u32) -> bool {
    unsafe { (windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState(vk as i32) as u16 & 0x8000) != 0 }
}

/// "RMB", "Mouse4", "Shift", "F", "F5" and so on to a virtual-key code. Unknown = 0 (off).
pub fn vk_from_name(name: &str) -> u32 {
    let n = name.trim();
    match n.to_ascii_lowercase().as_str() {
        "" => 0,
        "lmb" => 0x01,
        "rmb" => 0x02,
        "mmb" => 0x04,
        "mouse4" => 0x05,
        "mouse5" => 0x06,
        "shift" => 0x10,
        "ctrl" => 0x11,
        "alt" => 0x12,
        "capslock" => 0x14,
        "space" => 0x20,
        "tab" => 0x09,
        s if s.len() > 1 && s.starts_with('f') && s[1..].parse::<u32>().map(|k| (1..=24).contains(&k)).unwrap_or(false) => {
            0x6F + s[1..].parse::<u32>().unwrap()
        }
        s if s.len() == 1 && s.chars().all(|c| c.is_ascii_alphanumeric()) => s.to_ascii_uppercase().as_bytes()[0] as u32,
        _ => 0,
    }
}
