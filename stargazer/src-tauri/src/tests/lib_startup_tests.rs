use std::ffi::{ c_void, OsString };
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::AsRawHandle;
use std::os::windows::fs::{ MetadataExt, OpenOptionsExt };

// 実Browser・OS picker・本体起動と既存の保持元controlを直列化する。libtest設定とcase内の並行処理は維持する。
static NATIVE_STARTUP_TEST_LOCK: Mutex<()> = Mutex::new(());
type StartupHandle = *mut c_void;
type StartupTestResult<T = ()> = Result<T, Box<dyn std::error::Error>>;
#[repr(C)]
struct StartupInformation { size: u32, reserved: *mut u16, desktop: *mut u16, title: *mut u16, x: u32, y: u32, width: u32, height: u32, columns: u32, rows: u32, fill: u32, flags: u32, show: u16, reserved_bytes: u16, reserved_data: *mut u8, input: StartupHandle, output: StartupHandle, error: StartupHandle }
#[repr(C)]
struct StartupInformationExtended { startup: StartupInformation, attributes: StartupHandle }
#[repr(C)]
#[derive(Default)]
struct StartupProcessInformation { process: StartupHandle, thread: StartupHandle, pid: u32, thread_id: u32 }
#[repr(C)]
struct StartupMessage { window: StartupHandle, message: u32, wparam: usize, lparam: isize, time: u32, x: i32, y: i32, private: u32 }
#[repr(C)]
#[derive(Default)]
struct StartupJobBasicLimits { process_time: i64, job_time: i64, flags: u32, minimum: usize, maximum: usize, active_processes: u32, affinity: usize, priority: u32, scheduling: u32 }
#[repr(C)]
#[derive(Default)]
struct StartupJobLimits { basic: StartupJobBasicLimits, io: [u64; 6], memory: [usize; 4] }
#[repr(C)]
#[derive(Default)]
struct StartupJobAccounting { times: [i64; 4], counts: [u32; 4] }
#[repr(C)]
struct StartupJobProcessIds { assigned: u32, count: u32, ids: [usize; 128] }
#[repr(C)]
struct StartupProcessEntry { size: u32, usage: u32, pid: u32, heap: usize, module: u32, threads: u32, parent_pid: u32, priority: i32, flags: u32, name: [u16; 260] }
#[repr(C)]
#[derive(Clone, Copy)]
struct StartupWaitLock { name: [u16; 128], timeout: i64, alertable: i32 }
#[repr(C)]
#[derive(Clone, Copy)]
struct StartupWaitThread { pid: u32, thread: u32, wait: u32, switches: u32 }
#[repr(C)]
#[derive(Clone, Copy)]
union StartupWaitObject { lock: StartupWaitLock, thread: StartupWaitThread }
#[repr(C)]
#[derive(Clone, Copy)]
struct StartupWaitNode { kind: i32, status: i32, object: StartupWaitObject }
// 実Windows SDKのWAITCHAIN_NODE_INFOとx64のsize・alignment・union位置を照合済み。
const _: () = { assert!(std::mem::size_of::<StartupWaitNode>() == 280); assert!(std::mem::align_of::<StartupWaitNode>() == 8); assert!(std::mem::offset_of!(StartupWaitNode, object) == 8); };

#[repr(C)]
#[derive(Clone, Copy)]
struct StartupResourceProcess { pid: u32, created: [u32; 2] }
#[repr(C)]
#[derive(Clone, Copy)]
struct StartupResourceOwner { process: StartupResourceProcess, app: [u16; 256], service: [u16; 64], kind: i32, status: u32, session: u32, restartable: i32 }
// RestartManager.hのRM_UNIQUE_PROCESSとRM_PROCESS_INFOに従い、FILETIME・enum・BOOLも実SDKの幅で保持する。
const _: () = {
    assert!(std::mem::size_of::<StartupResourceProcess>() == 12); assert!(std::mem::size_of::<StartupResourceOwner>() == 668);
    assert!(std::mem::align_of::<StartupResourceOwner>() == 4); assert!(std::mem::offset_of!(StartupResourceOwner, app) == 12);
    assert!(std::mem::offset_of!(StartupResourceOwner, kind) == 652); assert!(std::mem::offset_of!(StartupResourceOwner, restartable) == 664);
};

#[link(name = "kernel32")]
extern "system" {
    fn CloseHandle(handle: StartupHandle) -> i32;
    fn GetCurrentThreadId() -> u32;
    fn GetCurrentProcess() -> StartupHandle;
    fn GetProcessId(process: StartupHandle) -> u32;
    fn QueryFullProcessImageNameW(process: StartupHandle, flags: u32, path: *mut u16, length: *mut u32) -> i32;
    fn OpenProcess(access: u32, inherit: i32, pid: u32) -> StartupHandle;
    fn CreateToolhelp32Snapshot(flags: u32, pid: u32) -> StartupHandle;
    fn Process32FirstW(snapshot: StartupHandle, entry: *mut StartupProcessEntry) -> i32;
    fn Process32NextW(snapshot: StartupHandle, entry: *mut StartupProcessEntry) -> i32;
    fn GetProcessTimes(process: StartupHandle, created: *mut [u32; 2], exited: *mut [u32; 2], kernel: *mut [u32; 2], user: *mut [u32; 2]) -> i32;
    fn GetProcessIoCounters(process: StartupHandle, counters: *mut [u64; 6]) -> i32;
    fn GetLastError() -> u32;
    fn SetLastError(error: u32);
    fn SetHandleInformation(handle: StartupHandle, mask: u32, flags: u32) -> i32;
    fn InitializeProcThreadAttributeList(attributes: StartupHandle, count: u32, flags: u32, bytes: *mut usize) -> i32;
    fn UpdateProcThreadAttribute(attributes: StartupHandle, flags: u32, attribute: usize, value: *mut c_void, bytes: usize, previous: *mut c_void, returned: *mut usize) -> i32;
    fn DeleteProcThreadAttributeList(attributes: StartupHandle);
    fn CreateProcessW(application: *const u16, command: *mut u16, process_security: *const c_void, thread_security: *const c_void, inherit: i32, flags: u32, environment: *const c_void, directory: *const u16, startup: *const StartupInformation, information: *mut StartupProcessInformation) -> i32;
    fn WaitForSingleObject(handle: StartupHandle, milliseconds: u32) -> u32;
    fn GetExitCodeProcess(handle: StartupHandle, code: *mut u32) -> i32;
    fn TerminateProcess(handle: StartupHandle, code: u32) -> i32;
    fn CreateJobObjectW(attributes: *const c_void, name: *const u16) -> StartupHandle;
    fn SetInformationJobObject(job: StartupHandle, class: i32, information: *const c_void, bytes: u32) -> i32;
    fn AssignProcessToJobObject(job: StartupHandle, process: StartupHandle) -> i32;
    fn IsProcessInJob(process: StartupHandle, job: StartupHandle, member: *mut i32) -> i32;
    fn TerminateJobObject(job: StartupHandle, code: u32) -> i32;
    fn QueryInformationJobObject(job: StartupHandle, class: i32, information: *mut c_void, bytes: u32, returned: *mut u32) -> i32;
    fn ResumeThread(thread: StartupHandle) -> u32;
    fn CreateMutexW(attributes: *const c_void, owner: i32, name: *const u16) -> StartupHandle;
}

#[link(name = "user32")]
extern "system" {
    fn MsgWaitForMultipleObjectsEx(count: u32, handles: *const StartupHandle, milliseconds: u32, mask: u32, flags: u32) -> u32;
    fn PeekMessageW(message: *mut StartupMessage, window: StartupHandle, minimum: u32, maximum: u32, remove: u32) -> i32;
    fn TranslateMessage(message: *const StartupMessage) -> i32;
    fn DispatchMessageW(message: *const StartupMessage) -> isize;
    fn PostQuitMessage(code: i32);
}

/// 専用desktopを作る親threadのmessage処理を止めず、保存済みprocess handleの終了を待つ。
/// job会計だけを終了証拠へ置き換えず、有界の待機内にprocessのsignalを必須とする。
fn native_startup_wait_process_exit(handle: StartupHandle, milliseconds: u32) -> u32 {
    let deadline = std::time::Instant::now() + Duration::from_millis(u64::from(milliseconds));
    let mut quit = None;
    let outcome = loop {
        let signal = unsafe { WaitForSingleObject(handle, 0) };
        if signal != 258 { break signal; }
        let remaining = deadline.saturating_duration_since(std::time::Instant::now()).as_millis() as u32;
        if remaining == 0 { break 258; }
        let result = unsafe { MsgWaitForMultipleObjectsEx(1, &handle, remaining, 0x04ff, 0x0004) };
        if result != 1 { break result; }
        let mut message: StartupMessage = unsafe { std::mem::zeroed() };
        while unsafe { PeekMessageW(&mut message, std::ptr::null_mut(), 0, 0, 1) } != 0 {
            if message.message == 0x0012 { quit = Some(message.wparam as i32); }
            else { unsafe { TranslateMessage(&message); DispatchMessageW(&message); } }
            if std::time::Instant::now() >= deadline { break; }
        }
    };
    let failure_error = if outcome == u32::MAX { Some(unsafe { GetLastError() }) } else { None };
    if let Some(code) = quit { unsafe { PostQuitMessage(code); } }
    if let Some(error) = failure_error { unsafe { SetLastError(error); } }
    outcome
}
#[link(name = "user32")]
extern "system" {
    fn CreateDesktopW(name: *const u16, device: *const u16, mode: *const c_void, flags: u32, access: u32, attributes: *const c_void) -> StartupHandle;
    fn CloseDesktop(desktop: StartupHandle) -> i32;
    fn OpenInputDesktop(flags: u32, inherit: i32, access: u32) -> StartupHandle;
    fn GetThreadDesktop(thread: u32) -> StartupHandle;
    fn GetUserObjectInformationW(object: StartupHandle, index: i32, information: *mut c_void, bytes: u32, required: *mut u32) -> i32;
    fn EnumDesktopWindows(desktop: StartupHandle, callback: Option<unsafe extern "system" fn(StartupHandle, isize) -> i32>, parameter: isize) -> i32;
    fn EnumThreadWindows(thread: u32, callback: Option<unsafe extern "system" fn(StartupHandle, isize) -> i32>, parameter: isize) -> i32;
    fn GetWindowThreadProcessId(window: StartupHandle, pid: *mut u32) -> u32;
    fn GetWindowTextW(window: StartupHandle, text: *mut u16, maximum: i32) -> i32;
    fn GetClassNameW(window: StartupHandle, text: *mut u16, maximum: i32) -> i32;
    fn IsWindowVisible(window: StartupHandle) -> i32;
    fn IsWindow(window: StartupHandle) -> i32;
    fn IsIconic(window: StartupHandle) -> i32;
    fn ShowWindowAsync(window: StartupHandle, command: i32) -> i32;
    fn PostMessageW(window: StartupHandle, message: u32, wparam: usize, lparam: isize) -> i32;
    fn GetDlgItem(dialog: StartupHandle, identifier: i32) -> StartupHandle;
    fn GetDlgCtrlID(window: StartupHandle) -> i32;
    fn GetParent(window: StartupHandle) -> StartupHandle;
    fn EnumChildWindows(window: StartupHandle, callback: Option<unsafe extern "system" fn(StartupHandle, isize) -> i32>, parameter: isize) -> i32;
    fn SendMessageTimeoutW(window: StartupHandle, message: u32, wparam: usize, lparam: isize, flags: u32, timeout: u32, received: *mut usize) -> isize;
}
#[link(name = "advapi32")]
extern "system" {
    fn OpenThreadWaitChainSession(flags: u32, callback: Option<unsafe extern "system" fn(StartupHandle, usize, u32, *mut u32, *mut StartupWaitNode, *mut i32)>) -> StartupHandle;
    fn GetThreadWaitChain(session: StartupHandle, context: usize, flags: u32, thread: u32, count: *mut u32, nodes: *mut StartupWaitNode, cycle: *mut i32) -> i32;
    fn CloseThreadWaitChainSession(session: StartupHandle);
}
#[link(name = "rstrtmgr")]
extern "system" {
    fn RmStartSession(session: *mut u32, flags: u32, key: *mut u16) -> u32;
    fn RmRegisterResources(session: u32, file_count: u32, files: *const *const u16, process_count: u32, processes: *const StartupResourceProcess, service_count: u32, services: *const *const u16) -> u32;
    fn RmGetList(session: u32, needed: *mut u32, count: *mut u32, owners: *mut StartupResourceOwner, reasons: *mut u32) -> u32;
    fn RmEndSession(session: u32) -> u32;
}

struct NativeStartupResourceSession(Option<u32>);
impl Drop for NativeStartupResourceSession { fn drop(&mut self) { if let Some(session) = self.0.take() { let _ = unsafe { RmEndSession(session) }; } } }
fn native_startup_resource_owners(files: &[PathBuf]) -> serde_json::Value {
    let mut report = serde_json::json!({ "files": files.len(), "observed": false, "owners": [] });
    if files.is_empty() { report["query_performed"] = serde_json::json!(false); return report; }
    let mut handle = 0; let mut key = [0_u16; 33]; let error = unsafe { RmStartSession(&mut handle, 0, key.as_mut_ptr()) };
    report["start_error"] = serde_json::json!(error); if error != 0 { return report; }
    let mut session = NativeStartupResourceSession(Some(handle));
    let wide: Vec<Vec<u16>> = files.iter().map(|file| {
        let raw: Vec<_> = file.as_os_str().encode_wide().collect(); let dos: Vec<_> = r"\\?\".encode_utf16().collect(); let unc: Vec<_> = r"\\?\UNC\".encode_utf16().collect();
        let path = if raw.starts_with(&unc) { [vec![92, 92], raw[unc.len()..].to_vec()].concat() }
            else if raw.starts_with(&dos) && raw.get(5) == Some(&58) { raw[dos.len()..].to_vec() } else { raw };
        path.into_iter().chain([0]).collect()
    }).collect();
    let pointers: Vec<_> = wide.iter().map(|file| file.as_ptr()).collect();
    let error = unsafe { RmRegisterResources(handle, pointers.len() as u32, pointers.as_ptr(), 0, std::ptr::null(), 0, std::ptr::null()) };
    report["register_error"] = serde_json::json!(error);
    if error == 0 {
        let mut needed = 0; let mut count = 0; let mut reasons = 0;
        let mut error = unsafe { RmGetList(handle, &mut needed, &mut count, std::ptr::null_mut(), &mut reasons) };
        report["initial_list_error"] = serde_json::json!(error); let mut rows = Vec::new();
        if error == 234 && needed > 0 {
            rows = vec![unsafe { std::mem::zeroed::<StartupResourceOwner>() }; needed as usize]; count = rows.len() as u32;
            error = unsafe { RmGetList(handle, &mut needed, &mut count, rows.as_mut_ptr(), &mut reasons) };
        }
        let observed = error == 0 && (count as usize) <= rows.len();
        let text = |wide: &[u16]| String::from_utf16_lossy(&wide[..wide.iter().position(|value| *value == 0).unwrap_or(wide.len())]);
        if observed {
            report["owners"] = serde_json::json!(rows.iter().take(count as usize).map(|row| serde_json::json!({ "pid": row.process.pid,
                "creation_filetime": (u64::from(row.process.created[1]) << 32) | u64::from(row.process.created[0]), "app": text(&row.app), "service": text(&row.service),
                "kind": row.kind, "status": row.status, "session": row.session, "restartable": row.restartable != 0 })).collect::<Vec<_>>());
        }
        report["observed"] = serde_json::json!(observed); report["query_performed"] = serde_json::json!(true); report["list_error"] = serde_json::json!(error);
        report["needed"] = serde_json::json!(needed); report["returned"] = serde_json::json!(count); report["reboot_reasons"] = serde_json::json!(reasons); report["more_data_unresolved"] = serde_json::json!(error == 234);
    }
    report["end_error"] = serde_json::json!(unsafe { RmEndSession(session.0.take().expect("観測sessionがありません")) }); report
}
fn native_startup_file_owners(root: &Path) -> serde_json::Value {
    // 所有するTempだけを列挙し、reparse pointを追わない。観測時の保持元であり、削除失敗の原因を確定する情報ではない。
    let inspect = || -> StartupTestResult<serde_json::Value> {
        if std::fs::symlink_metadata(root)?.file_attributes() & 0x400 != 0 { return Err("専用領域がreparse pointです".into()); }
        let root = root.canonicalize()?; let temporary = std::env::temp_dir().canonicalize()?;
        if root.parent() != Some(temporary.as_path()) || !root.file_name().and_then(|name| name.to_str()).is_some_and(|name| name.starts_with("stargazer-native-startup-")) {
            return Err("file保持元の観測対象が専用Tempではありません".into());
        }
        let mut pending = vec![root.clone()]; let mut files = Vec::new(); let mut skipped = Vec::new(); let mut errors = Vec::new();
        while let Some(directory) = pending.pop() {
            let entries = match std::fs::read_dir(&directory) { Ok(entries) => entries, Err(error) => { errors.push(format!("{}: {error}", directory.display())); continue; } };
            for entry in entries {
                let entry = match entry { Ok(entry) => entry, Err(error) => { errors.push(error.to_string()); continue; } }; let path = entry.path();
                let metadata = match std::fs::symlink_metadata(&path) { Ok(metadata) => metadata, Err(error) => { errors.push(format!("{}: {error}", path.display())); continue; } };
                if metadata.file_attributes() & 0x400 != 0 { skipped.push(path); } else if metadata.is_dir() { pending.push(path); } else if metadata.is_file() { files.push(path); }
            }
        }
        files.sort(); let query = native_startup_resource_owners(&files);
        Ok(serde_json::json!({ "root": root, "resources": files.iter().map(|file| file.strip_prefix(&root)).collect::<Result<Vec<_>, _>>()?,
            "skipped_reparse_entries": skipped, "enumeration_errors": errors, "query": query, "root_cause_resolved": false }))
    };
    match inspect() { Ok(report) => report, Err(error) => serde_json::json!({ "root": root, "observation_error": error.to_string(), "root_cause_resolved": false }) }
}
fn native_startup_archive(name: &str, observation: &serde_json::Value) -> StartupTestResult<()> {
    if let Some(folder) = std::env::var_os("STARGAZER_STARTUP_TEST_EVIDENCE_DIR").or_else(|| std::env::var_os("STARGAZER_NATIVE_IPC_TEST_EVIDENCE_DIR")) {
        assert_eq!(Path::new(name).file_name(), Some(std::ffi::OsStr::new(name)));
        let folder = PathBuf::from(folder).canonicalize()?;
        let boundary = Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().find(|dir| dir.join(".AgentWorkSpace/checks").is_dir()).ok_or("software rootがありません")?.join(".AgentWorkSpace/checks").canonicalize()?;
        if !folder.starts_with(boundary) { return Err("起動診断の保存先が検証領域外です".into()); }
        let mut file = OpenOptions::new().create_new(true).write(true).open(folder.join(name))?; file.write_all(&serde_json::to_vec_pretty(observation)?)?;
    }
    Ok(())
}

struct NativeStartupWaitSession(StartupHandle);
impl Drop for NativeStartupWaitSession { fn drop(&mut self) { unsafe { CloseThreadWaitChainSession(self.0) }; } }
fn native_startup_wait_chain(thread: u32) -> serde_json::Value {
    // 昇格・権限変更・他processへの追跡は行わず、取得不可と部分取得も観測結果に残す。
    let handle = unsafe { OpenThreadWaitChainSession(0, None) };
    if handle.is_null() { return serde_json::json!({ "observed": false, "open_error": unsafe { GetLastError() }, "requested_thread": thread }); }
    let session = NativeStartupWaitSession(handle); let mut nodes: [StartupWaitNode; 16] = unsafe { std::mem::zeroed() }; let mut count = nodes.len() as u32; let mut cycle = 0;
    unsafe { SetLastError(0) }; let started = std::time::Instant::now();
    let observed = unsafe { GetThreadWaitChain(session.0, 0, 0, thread, &mut count, nodes.as_mut_ptr(), &mut cycle) } != 0;
    let last_error = unsafe { GetLastError() }; let error = if observed { 0 } else { last_error };
    let valid = observed || matches!(error, 234 | 565); let mut records = Vec::new();
    if valid {
        for node in nodes.iter().take((count as usize).min(nodes.len())) {
            let mut record = serde_json::json!({ "kind": node.kind, "status": node.status });
            if node.kind == 8 {
                let data = unsafe { node.object.thread }; record["thread"] = serde_json::json!({ "pid": data.pid, "id": data.thread, "wait": data.wait, "context_switches": data.switches });
            } else {
                let data = unsafe { node.object.lock }; let end = data.name.iter().position(|value| *value == 0).unwrap_or(data.name.len()); record["object_name"] = serde_json::json!(String::from_utf16_lossy(&data.name[..end]));
            }
            records.push(record);
        }
    }
    serde_json::json!({ "observed": observed, "error": error, "last_error_after_call": last_error, "partial": !observed && valid, "requested_thread": thread, "reported_node_count": count, "cycle": cycle != 0, "milliseconds": started.elapsed().as_millis(), "nodes": records })
}

struct NativeStartupHandle(StartupHandle);
impl NativeStartupHandle { fn new(handle: StartupHandle) -> Self { assert!(!handle.is_null(), "専用handleを作成できません: {}", std::io::Error::last_os_error()); Self(handle) } }
impl Drop for NativeStartupHandle { fn drop(&mut self) { let _ = unsafe { CloseHandle(self.0) }; } }
fn startup_wide(text: &str) -> Vec<u16> { text.encode_utf16().chain([0]).collect() }
fn native_startup_desktop_name(handle: StartupHandle) -> String {
    assert!(!handle.is_null()); let mut buffer = [0_u16; 512]; let mut required = 0;
    assert_ne!(unsafe { GetUserObjectInformationW(handle, 2, buffer.as_mut_ptr().cast(), std::mem::size_of_val(&buffer) as u32, &mut required) }, 0);
    String::from_utf16(&buffer[..buffer.iter().position(|value| *value == 0).expect("desktop名の終端がありません")]).expect("desktop名を読めません")
}
fn native_startup_input_desktop() -> String {
    let handle = unsafe { OpenInputDesktop(0, 0, 1) }; let name = native_startup_desktop_name(handle);
    assert_ne!(unsafe { CloseDesktop(handle) }, 0); name
}
struct NativeStartupDesktop { handle: StartupHandle, name: String, owned: bool, diagnostic_members: std::cell::RefCell<Vec<std::rc::Rc<std::cell::RefCell<Vec<NativeStartupKnownMember>>>>> }
impl NativeStartupDesktop {
    fn new(root: &Path) -> Self {
        let name = root.file_name().expect("専用領域名がありません").to_str().expect("専用領域名を読めません").to_owned();
        let current = native_startup_desktop_name(unsafe { GetThreadDesktop(GetCurrentThreadId()) });
        let handle = unsafe { CreateDesktopW(startup_wide(&name).as_ptr(), std::ptr::null(), std::ptr::null(), 0, 0xc3, std::ptr::null()) };
        assert_eq!(native_startup_desktop_name(handle), name); assert_ne!(name, native_startup_input_desktop());
        assert_eq!(native_startup_desktop_name(unsafe { GetThreadDesktop(GetCurrentThreadId()) }), current); Self { handle, name, owned: true, diagnostic_members: std::cell::RefCell::new(Vec::new()) }
    }
    // hidden Wryは現在desktopのまま専用processで実行する。借用handleを閉じてはならない。
    fn borrow_for_hidden_window() -> Self {
        let handle = unsafe { GetThreadDesktop(GetCurrentThreadId()) };
        Self { handle, name: native_startup_desktop_name(handle), owned: false, diagnostic_members: std::cell::RefCell::new(Vec::new()) }
    }
    fn windows(&self) -> Vec<StartupHandle> {
        unsafe extern "system" fn collect(window: StartupHandle, parameter: isize) -> i32 { unsafe { &mut *(parameter as *mut Vec<StartupHandle>) }.push(window); 1 }
        let mut windows = Vec::new(); unsafe { SetLastError(0) };
        let result = unsafe { EnumDesktopWindows(self.handle, Some(collect), std::ptr::from_mut(&mut windows) as isize) }; let error = unsafe { GetLastError() };
        assert!(result != 0 || (error == 0 && windows.is_empty()), "専用desktopの列挙に失敗しました: {error}"); windows
    }
    fn main_window(&self, pid: u32) -> StartupHandle {
        let windows: Vec<_> = self.windows().into_iter().filter(|window| {
            let mut owner = 0; unsafe { GetWindowThreadProcessId(*window, &mut owner) }; let mut title = [0_u16; 512];
            let length = unsafe { GetWindowTextW(*window, title.as_mut_ptr(), title.len() as i32) };
            owner == pid && String::from_utf16(&title[..length as usize]).ok().as_deref() == Some("Stargazer")
        }).collect(); assert_eq!(windows.len(), 1, "所有する本体Windowを一意に確認できません"); windows[0]
    }
}
impl Drop for NativeStartupDesktop {
    fn drop(&mut self) {
        if !self.owned {
            let nonce = SystemTime::now().duration_since(UNIX_EPOCH).expect("現在時刻を取得できません").as_nanos();
            let observation = serde_json::json!({ "desktop_name": self.name, "desktop_handle_borrowed": true, "desktop_handle_closed": false,
                "known_members": self.diagnostic_members.borrow().iter().flat_map(|members| native_startup_member_observations(&members.borrow())).collect::<Vec<_>>() });
            if let Err(error) = native_startup_archive(&format!("stargazer-hidden-borrowed-desktop-{nonce}.json"), &observation) { eprintln!("借用desktopの観測保存に失敗しました: {error}"); }
            return;
        }
        // 所有desktopのclose位置は維持し、同じ保存HANDLEのsignalをclose前後で観測する。
        let before = native_startup_diagnostic_value(|| serde_json::json!({ "parent_thread": native_startup_parent_thread_observation(self.handle),
            "known_members": self.diagnostic_members.borrow().iter().flat_map(|members| native_startup_member_observations(&members.borrow())).collect::<Vec<_>>() }));
        let time = NativeStartupApiTime::new(); let result = unsafe { CloseDesktop(self.handle) }; let error = if result == 0 { unsafe { GetLastError() } } else { 0 }; let timing = time.finish();
        let after = native_startup_diagnostic_value(|| serde_json::json!({ "parent_thread": native_startup_parent_thread_observation(std::ptr::null_mut()),
            "known_members": self.diagnostic_members.borrow().iter().flat_map(|members| native_startup_member_observations(&members.borrow())).collect::<Vec<_>>() }));
        let save = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let nonce = SystemTime::now().duration_since(UNIX_EPOCH).map_err(std::io::Error::other)?.as_nanos();
            native_startup_archive(&format!("stargazer-startup-desktop-{}-close-{nonce}.json", self.name), &serde_json::json!({ "owned_desktop_name": self.name,
                "owned_desktop_handle": format!("{:#x}", self.handle as usize), "before_close": before, "close_result": result, "close_error": error, "close_api_time": timing,
                "after_close": after, "close_order_changed": false, "borrowed_thread_desktop_closed": false, "root_cause_resolved": false }))
        }));
        match save { Ok(Ok(())) => {}, Ok(Err(error)) => eprintln!("専用desktop close診断を保存できません: {error}"), Err(_) => eprintln!("専用desktop close診断がpanicしました") }
    }
}

// exitでstackが破棄されなくても、親が専用keyを削除する。利用者のInstallLocationへ書かない。
struct NativeStartupRegistry { original: winreg::RegKey, isolated: winreg::RegKey, path: String, cleanup_attempted: bool }
impl NativeStartupRegistry {
    fn new(root: &Path) -> StartupTestResult<Self> {
        let original = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
        let path = format!("Software\\Stargazer.Tests\\startup-{}", root.file_name().ok_or("専用領域名がありません")?.to_str().ok_or("専用領域名を読めません")?);
        assert!(original.open_subkey(&path).is_err()); let (isolated, _) = original.create_subkey(&path)?;
        isolated.set_value("Owner", &root.to_str().ok_or("専用領域を読めません")?)?;
        let (settings, _) = isolated.create_subkey("Software\\CosmoArtsStore\\Stargazer")?;
        settings.set_value("InstallLocation", &root.to_str().ok_or("専用領域を読めません")?)?; Ok(Self { original, isolated, path, cleanup_attempted: false })
    }
    fn cleanup(mut self) -> StartupTestResult<()> {
        self.cleanup_attempted = true;
        self.original.delete_subkey_all(&self.path)?; Ok(())
    }
}
impl Drop for NativeStartupRegistry { fn drop(&mut self) { if !self.cleanup_attempted { let _ = self.original.delete_subkey_all(&self.path); } } }

/// 他fixtureのstdoutを継承しないよう、CreateProcessへ渡すSTDIOの2handleだけを指定する。
struct NativeStartupAttributes { storage: Vec<usize>, handles: Vec<StartupHandle> }
impl NativeStartupAttributes {
    fn new(handles: &[StartupHandle]) -> std::io::Result<Self> {
        let mut bytes = 0;
        if unsafe { InitializeProcThreadAttributeList(std::ptr::null_mut(), 1, 0, &mut bytes) } != 0 || unsafe { GetLastError() } != 122 { return Err(std::io::Error::last_os_error()); }
        let mut attributes = Self { storage: vec![0; bytes.div_ceil(std::mem::size_of::<usize>())], handles: handles.to_vec() };
        if unsafe { InitializeProcThreadAttributeList(attributes.pointer(), 1, 0, &mut bytes) } == 0 {
            let error = std::io::Error::last_os_error(); attributes.storage.clear(); return Err(error);
        }
        if unsafe { UpdateProcThreadAttribute(attributes.pointer(), 0, 0x0002_0002, attributes.handles.as_mut_ptr().cast(), std::mem::size_of_val(attributes.handles.as_slice()), std::ptr::null_mut(), std::ptr::null_mut()) } == 0 { return Err(std::io::Error::last_os_error()); }
        Ok(attributes)
    }
    fn pointer(&mut self) -> StartupHandle { self.storage.as_mut_ptr().cast() }
}
impl Drop for NativeStartupAttributes { fn drop(&mut self) { if !self.storage.is_empty() { unsafe { DeleteProcThreadAttributeList(self.pointer()) }; } } }
struct NativeStartupInheritedHandles(Vec<StartupHandle>);
impl NativeStartupInheritedHandles {
    fn new(handles: &[StartupHandle]) -> std::io::Result<Self> {
        let mut inherited = Self(Vec::new());
        for handle in handles { if unsafe { SetHandleInformation(*handle, 1, 1) } == 0 { return Err(std::io::Error::last_os_error()); } inherited.0.push(*handle); }
        Ok(inherited)
    }
    fn reset(mut self) -> std::io::Result<()> {
        // 解除成功後だけ記録を外し、Errでも失敗handleと未処理handleをDropへ残す。
        while let Some(handle) = self.0.first().copied() { if unsafe { SetHandleInformation(handle, 1, 0) } == 0 { return Err(std::io::Error::last_os_error()); } self.0.remove(0); } Ok(())
    }
}
impl Drop for NativeStartupInheritedHandles { fn drop(&mut self) { for handle in &self.0 { if unsafe { SetHandleInformation(*handle, 1, 0) } == 0 { eprintln!("STDIOの継承flag解除に失敗しました: {}", std::io::Error::last_os_error()); } } } }
struct NativeStartupKnownMember { handle: NativeStartupHandle, pid: u32, creation_filetime: u64, parent_lifetime: Option<(u32, u64, u64)> }
struct NativeStartupApiTime { started: std::time::Instant, utc_unix_ns: Option<u128> }
impl NativeStartupApiTime {
    fn new() -> Self { Self { started: std::time::Instant::now(), utc_unix_ns: SystemTime::now().duration_since(UNIX_EPOCH).ok().map(|time| time.as_nanos()) } }
    fn finish(self) -> serde_json::Value { serde_json::json!({ "started_utc_unix_ns": self.utc_unix_ns, "finished_utc_unix_ns": SystemTime::now().duration_since(UNIX_EPOCH).ok().map(|time| time.as_nanos()), "elapsed_us": self.started.elapsed().as_micros() }) }
}
fn native_startup_diagnostic_value(inspect: impl FnOnce() -> serde_json::Value) -> serde_json::Value {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(inspect)) { Ok(value) => value, Err(_) => serde_json::json!({ "diagnostic_panic": true }) }
}
fn native_startup_parent_thread_observation(owned_desktop: StartupHandle) -> serde_json::Value {
    let time = NativeStartupApiTime::new(); let tid = unsafe { GetCurrentThreadId() }; let tid_time = time.finish();
    // GetThreadDesktopは借用HANDLEであり、CloseDesktopへ渡さない。
    let time = NativeStartupApiTime::new(); let desktop = unsafe { GetThreadDesktop(tid) }; let desktop_error = if desktop.is_null() { unsafe { GetLastError() } } else { 0 }; let desktop_time = time.finish();
    let mut name = [0_u16; 512]; let mut required = 0;
    let time = NativeStartupApiTime::new(); let name_result = if desktop.is_null() { 0 } else { unsafe { GetUserObjectInformationW(desktop, 2, name.as_mut_ptr().cast(), std::mem::size_of_val(&name) as u32, &mut required) } };
    let name_error = if name_result == 0 && !desktop.is_null() { unsafe { GetLastError() } } else { 0 }; let name_time = time.finish();
    unsafe extern "system" fn collect(window: StartupHandle, parameter: isize) -> i32 { unsafe { &mut *(parameter as *mut Vec<StartupHandle>) }.push(window); 1 }
    let mut windows = Vec::new(); unsafe { SetLastError(0) };
    let time = NativeStartupApiTime::new(); let enum_result = unsafe { EnumThreadWindows(tid, Some(collect), std::ptr::from_mut(&mut windows) as isize) }; let enum_error = unsafe { GetLastError() }; let enum_time = time.finish();
    let windows: Vec<_> = windows.into_iter().map(|window| {
        let mut pid = 0; let time = NativeStartupApiTime::new(); let thread = unsafe { GetWindowThreadProcessId(window, &mut pid) };
        let error = if thread == 0 { unsafe { GetLastError() } } else { 0 }; let timing = time.finish();
        serde_json::json!({ "hwnd": format!("{:#x}", window as usize), "pid": pid, "tid": thread, "owner_error": error, "GetWindowThreadProcessId_time": timing })
    }).collect();
    serde_json::json!({ "pid": std::process::id(), "tid": tid, "GetCurrentThreadId_time": tid_time, "desktop_handle": format!("{:#x}", desktop as usize),
        "GetThreadDesktop_error": desktop_error, "GetThreadDesktop_time": desktop_time, "desktop_handle_borrowed": true, "desktop_handle_closed": false,
        "owned_desktop_handle_matches": if owned_desktop.is_null() { None } else { Some(desktop == owned_desktop) }, "desktop_name_observed": name_result != 0,
        "desktop_name": if name_result != 0 { Some(String::from_utf16_lossy(&name[..name.iter().position(|value| *value == 0).unwrap_or(name.len())])) } else { None },
        "desktop_name_error": name_error, "GetUserObjectInformationW_time": name_time, "EnumThreadWindows_result": enum_result, "EnumThreadWindows_last_error": enum_error,
        "EnumThreadWindows_time": enum_time, "windows": windows, "message_pump_performed": false })
}
fn native_startup_saved_process_observation(handle: StartupHandle, pid: u32, creation_filetime: Option<u64>) -> serde_json::Value {
    let time = NativeStartupApiTime::new(); let actual_pid = unsafe { GetProcessId(handle) }; let pid_error = if actual_pid == 0 { unsafe { GetLastError() } } else { 0 }; let pid_time = time.finish();
    let time = NativeStartupApiTime::new(); let created = native_startup_process_creation(handle); let created_time = time.finish();
    let time = NativeStartupApiTime::new(); let wait = unsafe { WaitForSingleObject(handle, 0) }; let error = if wait == u32::MAX { unsafe { GetLastError() } } else { 0 }; let wait_time = time.finish();
    let exit_filetime = if wait == 0 {
        let mut created = [0; 2]; let mut exited = [0; 2]; let mut kernel = [0; 2]; let mut user = [0; 2];
        (unsafe { GetProcessTimes(handle, &mut created, &mut exited, &mut kernel, &mut user) } != 0).then_some((u64::from(exited[1]) << 32) | u64::from(exited[0]))
    } else { None };
    let mut cpu_created = [0; 2]; let mut cpu_exited = [0; 2]; let mut kernel = [0; 2]; let mut user = [0; 2];
    let cpu_ok = unsafe { GetProcessTimes(handle, &mut cpu_created, &mut cpu_exited, &mut kernel, &mut user) } != 0;
    let cpu_error = if cpu_ok { 0 } else { unsafe { GetLastError() } };
    let mut io = [0_u64; 6]; let io_ok = unsafe { GetProcessIoCounters(handle, &mut io) } != 0;
    let io_error = if io_ok { 0 } else { unsafe { GetLastError() } };
    serde_json::json!({ "pid": pid, "creation_filetime": creation_filetime, "saved_handle": format!("{:#x}", handle as usize), "GetProcessId": actual_pid, "pid_matches": actual_pid == pid,
        "GetProcessId_error": pid_error, "GetProcessId_time": pid_time, "actual_creation_filetime": created.as_ref().ok(), "creation_matches": created.as_ref().ok().copied() == creation_filetime,
        "creation_error": created.as_ref().err().map(ToString::to_string), "creation_os_error": created.as_ref().err().and_then(std::io::Error::raw_os_error), "GetProcessTimes_time": created_time,
        "exit_signal_observed": wait == 0, "exit_filetime_if_signaled": exit_filetime, "wait_result": wait, "wait_error": error, "WaitForSingleObject_zero_time": wait_time,
        "cpu_times_ok": cpu_ok, "cpu_times_error": cpu_error, "kernel_100ns": (u64::from(kernel[1]) << 32) | u64::from(kernel[0]), "user_100ns": (u64::from(user[1]) << 32) | u64::from(user[0]),
        "io_counters_ok": io_ok, "io_counters_error": io_error, "io_counters": io })
}
fn native_startup_member_observations(members: &[NativeStartupKnownMember]) -> Vec<serde_json::Value> {
    members.iter().map(|member| {
        let mut observation = native_startup_saved_process_observation(member.handle.0, member.pid, Some(member.creation_filetime));
        observation["saved_parent_lifetime"] = serde_json::json!(member.parent_lifetime.map(|(pid, created, exited)| serde_json::json!({ "pid": pid, "creation_filetime": created, "exit_filetime_if_already_signaled": exited })));
        observation
    }).collect()
}
struct NativeStartupProcess { handle: NativeStartupHandle, _job: std::rc::Rc<NativeStartupHandle>, job_assigned: bool, known_members: std::rc::Rc<std::cell::RefCell<Vec<NativeStartupKnownMember>>>, member_capture_errors: std::rc::Rc<std::cell::RefCell<Vec<String>>>,
    desktop: StartupHandle, pid: u32, creation_filetime: Option<u64>, thread: u32, log: PathBuf, failure_observation: std::sync::OnceLock<serde_json::Value> }
impl NativeStartupProcess {
    fn start(executable: &Path, root: &Path, desktop: &NativeStartupDesktop, registry: &NativeStartupRegistry) -> Self {
        Self::start_with_args(executable, root, desktop, registry, "", None)
    }
    /// 通常起動と同じ所有job・専用desktopへ、指定したunit test childだけを起動する。
    fn start_with_args(executable: &Path, root: &Path, desktop: &NativeStartupDesktop, registry: &NativeStartupRegistry, arguments: &str, command_test: Option<&str>) -> Self {
        let job = NativeStartupHandle::new(unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) });
        let limits = StartupJobLimits { basic: StartupJobBasicLimits { flags: 0x2000, ..Default::default() }, ..Default::default() };
        assert_ne!(unsafe { SetInformationJobObject(job.0, 9, std::ptr::from_ref(&limits).cast(), std::mem::size_of_val(&limits) as u32) }, 0);
        let keys = ["STARGAZER_STARTUP_TEST_ROOT", "STARGAZER_STARTUP_TEST_REGISTRY", "STARGAZER_STARTUP_TEST_DESKTOP", "WEBVIEW2_USER_DATA_FOLDER", "STARGAZER_COMMAND_TEST_CHILD"];
        let mut values: Vec<_> = std::env::vars_os().filter(|(key, _)| !keys.iter().any(|name| key.to_string_lossy().eq_ignore_ascii_case(name))).collect();
        values.extend([(OsString::from(keys[0]), root.as_os_str().to_owned()), (OsString::from(keys[1]), OsString::from(&registry.path)), (OsString::from(keys[2]), OsString::from(&desktop.name))]);
        if let Some(name) = command_test { assert_eq!(arguments, format!("--exact tests::{name} --nocapture")); values.push((OsString::from(keys[4]), OsString::from(name))); }
        values.sort_by_key(|(key, _)| key.to_string_lossy().to_uppercase()); let mut environment = Vec::new();
        for (key, value) in values { environment.extend(key.encode_wide()); environment.push(u16::from(b'=')); environment.extend(value.encode_wide()); environment.push(0); } environment.push(0);
        let application: Vec<_> = executable.as_os_str().encode_wide().chain([0]).collect();
        let mut command_text = format!("\"{}\"", executable.display());
        if !arguments.is_empty() { command_text.push(' '); command_text.push_str(arguments); }
        let mut command = startup_wide(&command_text); let mut name = startup_wide(&desktop.name);
        let log = root.join("startup.child.log"); let output = OpenOptions::new().create_new(true).write(true).open(&log).expect("child logを作成できません");
        let input = File::open("NUL").expect("childの空入力を開けません");
        let handles = [input.as_raw_handle(), output.as_raw_handle()];
        let inherited = NativeStartupInheritedHandles::new(&handles).expect("STDIOの継承flagを設定できません");
        let mut attributes = NativeStartupAttributes::new(&handles).expect("STDIO handle listを設定できません");
        let startup = StartupInformationExtended { startup: StartupInformation { size: std::mem::size_of::<StartupInformationExtended>() as u32, desktop: name.as_mut_ptr(), flags: 0x140,
            input: handles[0], output: handles[1], error: handles[1], ..unsafe { std::mem::zeroed() } }, attributes: attributes.pointer() };
        let mut information = StartupProcessInformation::default();
        let created = unsafe { CreateProcessW(application.as_ptr(), command.as_mut_ptr(), std::ptr::null(), std::ptr::null(), 1, 0x0808_0404, environment.as_ptr().cast(), std::ptr::null(), &startup.startup, &mut information) };
        let error = std::io::Error::last_os_error();
        assert_ne!(created, 0, "専用desktopへ起動できません: {error}");
        // hidden専用childは自然終了を保存process treeで同期し、可視fixtureだけを従来のjobへ割り当てる。
        let job_assigned = desktop.owned;
        let process = Self { handle: NativeStartupHandle::new(information.process), _job: std::rc::Rc::new(job), job_assigned, known_members: std::rc::Rc::new(std::cell::RefCell::new(Vec::new())),
            member_capture_errors: std::rc::Rc::new(std::cell::RefCell::new(Vec::new())), desktop: desktop.handle, pid: information.pid,
            creation_filetime: native_startup_process_creation(information.process).ok(), thread: information.thread_id, log, failure_observation: std::sync::OnceLock::new() };
        desktop.diagnostic_members.borrow_mut().push(std::rc::Rc::clone(&process.known_members));
        let thread = NativeStartupHandle::new(information.thread);
        inherited.reset().expect("STDIOの継承flagを解除できません");
        // 再開前にjobへ割り当て、異常時もこのchildとそのWebViewだけを終了する。
        if job_assigned {
            assert_ne!(unsafe { AssignProcessToJobObject(process._job.0, process.handle.0) }, 0);
            let mut member = 0; assert_ne!(unsafe { IsProcessInJob(process.handle.0, process._job.0, &mut member) }, 0); assert_ne!(member, 0);
        } else {
            let saved = NativeStartupHandle::new(unsafe { OpenProcess(0x0010_1001, 0, process.pid) });
            process.known_members.borrow_mut().push(NativeStartupKnownMember { creation_filetime: native_startup_process_creation(saved.0).expect("childの生成時刻がありません"), pid: process.pid, handle: saved, parent_lifetime: None });
        }
        assert!(process.creation_filetime.is_some(), "再開前のchild生成時刻を取得できません"); assert_ne!(unsafe { ResumeThread(thread.0) }, u32::MAX); process
    }
    fn running(&self) -> bool {
        let running = (unsafe { WaitForSingleObject(self.handle.0, 0) }) == 258;
        if running { self.capture_members(); } running
    }
    fn capture_members(&self) {
        let capture = || -> std::io::Result<()> {
            if !self.job_assigned { return self.capture_owned_descendants(); }
            let mut processes = StartupJobProcessIds { assigned: 0, count: 0, ids: [0; 128] };
            if unsafe { QueryInformationJobObject(self._job.0, 3, std::ptr::from_mut(&mut processes).cast(), std::mem::size_of_val(&processes) as u32, std::ptr::null_mut()) } == 0 { return Err(std::io::Error::last_os_error()); }
            if processes.count as usize > processes.ids.len() { return Err(std::io::Error::other("所有jobのmember一覧が完全ではありません")); }
            for pid in processes.ids.iter().take(processes.count as usize) {
                let pid = u32::try_from(*pid).map_err(|_| std::io::Error::other("所有jobのPIDが不正です"))?;
                if self.known_members.borrow().iter().any(|member| member.pid == pid && unsafe { WaitForSingleObject(member.handle.0, 0) } == 258) { continue; }
                let handle = unsafe { OpenProcess(0x0010_1000, 0, pid) };
                if handle.is_null() { return Err(std::io::Error::last_os_error()); }
                let handle = NativeStartupHandle::new(handle); let mut member = 0;
                if unsafe { IsProcessInJob(handle.0, self._job.0, &mut member) } == 0 { return Err(std::io::Error::last_os_error()); }
                if member == 0 { return Err(std::io::Error::other("列挙後のPIDが所有jobのmemberではありません")); }
                let creation_filetime = native_startup_process_creation(handle.0)?;
                if !self.known_members.borrow().iter().any(|member| member.pid == pid && member.creation_filetime == creation_filetime) { self.known_members.borrow_mut().push(NativeStartupKnownMember { handle, pid, creation_filetime, parent_lifetime: None }); }
            }
            Ok(())
        };
        if let Err(error) = capture() { let error = error.to_string(); if !self.member_capture_errors.borrow().contains(&error) { self.member_capture_errors.borrow_mut().push(error); } }
    }
    /// PIDだけを所有根拠にせず、保存した親handleの生存期間内に生成された子だけを追跡する。
    fn capture_owned_descendants(&self) -> std::io::Result<()> {
        let snapshot = unsafe { CreateToolhelp32Snapshot(2, 0) };
        if snapshot as isize == -1 { return Err(std::io::Error::last_os_error()); }
        let snapshot = NativeStartupHandle::new(snapshot);
        let mut entry: StartupProcessEntry = unsafe { std::mem::zeroed() }; entry.size = std::mem::size_of::<StartupProcessEntry>() as u32;
        let mut rows = Vec::new(); let mut present = unsafe { Process32FirstW(snapshot.0, &mut entry) };
        while present != 0 { rows.push((entry.pid, entry.parent_pid)); present = unsafe { Process32NextW(snapshot.0, &mut entry) }; }
        if unsafe { GetLastError() } != 18 { return Err(std::io::Error::last_os_error()); }
        loop {
            let mut added = false;
            for (pid, parent_pid) in &rows {
                if self.known_members.borrow().iter().any(|member| member.pid == *pid && unsafe { WaitForSingleObject(member.handle.0, 0) } == 258) { continue; }
                let parents: Vec<_> = self.known_members.borrow().iter().filter(|member| member.pid == *parent_pid).map(|member| {
                    let terminated = unsafe { WaitForSingleObject(member.handle.0, 0) } == 0;
                    let mut created = [0; 2]; let mut exited = [0; 2]; let mut kernel = [0; 2]; let mut user = [0; 2];
                    if unsafe { GetProcessTimes(member.handle.0, &mut created, &mut exited, &mut kernel, &mut user) } == 0 { return Err(std::io::Error::last_os_error()); }
                    // 生存中のlpExitTimeは未定義なので使用しない。signal確認済みの親だけ終了時刻で制限する。
                    Ok((member.creation_filetime, if terminated { (u64::from(exited[1]) << 32) | u64::from(exited[0]) } else { 0 }))
                }).collect::<std::io::Result<Vec<_>>>()?;
                if parents.is_empty() { continue; }
                let handle = unsafe { OpenProcess(0x0010_1001, 0, *pid) };
                if handle.is_null() {
                    let error = unsafe { GetLastError() };
                    if error == 87 { continue; }
                    if error == 5 {
                        // 終了済み候補へTERMINATE権限を要求して拒否される競合だけを、読取handleのsignalで確認する。
                        let query = unsafe { OpenProcess(0x0010_1000, 0, *pid) };
                        if !query.is_null() {
                            let query = NativeStartupHandle::new(query); let created = native_startup_process_creation(query.0)?;
                            if unsafe { WaitForSingleObject(query.0, 0) } == 0 && parents.iter().any(|(start, end)| created >= *start && (*end == 0 || created <= *end)) {
                                let nonce = SystemTime::now().duration_since(UNIX_EPOCH).map_err(std::io::Error::other)?.as_nanos();
                                native_startup_archive(&format!("stargazer-owned-tree-{}-open-exited-{nonce}.json", self.pid), &serde_json::json!({ "host_pid": self.pid, "root": self.log.parent(), "open_terminate_error": error,
                                    "query_only_signal": native_startup_saved_process_observation(query.0, *pid, Some(created)) })).map_err(|failure| std::io::Error::other(failure.to_string()))?;
                                continue;
                            }
                        }
                    }
                    return Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, format!("capture_owned_descendants OpenProcess pid={pid} error={error}")));
                }
                let handle = NativeStartupHandle::new(handle); let created = native_startup_process_creation(handle.0)?;
                let Some((parent_created, parent_exited)) = parents.iter().find(|(start, end)| created >= *start && (*end == 0 || created <= *end)).copied() else { continue; };
                if self.known_members.borrow().iter().any(|member| member.pid == *pid && member.creation_filetime == created) { continue; }
                self.known_members.borrow_mut().push(NativeStartupKnownMember { handle, pid: *pid, creation_filetime: created, parent_lifetime: Some((*parent_pid, parent_created, parent_exited)) }); added = true;
            }
            if !added { break; }
        }
        Ok(())
    }
    fn finish(&self) -> u32 {
        assert_eq!(unsafe { WaitForSingleObject(self.handle.0, 15_000) }, 0, "本体が終了しません: {}", self.diagnostic());
        let mut code = 0; assert_ne!(unsafe { GetExitCodeProcess(self.handle.0, &mut code) }, 0);
        self.finish_children().expect("専用WebView processが終了しません"); code
    }
    fn finish_children(&self) -> std::io::Result<()> {
        if !self.job_assigned {
            // 本体の成功・正常終了は強制終了で成立させない。残る所有WebView補助processだけを清掃する。
            let mut host_code = 0;
            if unsafe { WaitForSingleObject(self.handle.0, 0) } != 0 || unsafe { GetExitCodeProcess(self.handle.0, &mut host_code) } == 0 || host_code != 0 {
                return Err(std::io::Error::other("hidden fixture本体の正常終了を確認できません"));
            }
            self.capture_owned_descendants()?;
            let pids: Vec<_> = self.known_members.borrow().iter().filter(|member| unsafe { WaitForSingleObject(member.handle.0, 0) } == 258).map(|member| member.pid.to_string()).collect();
            let argv = if pids.is_empty() { serde_json::json!([]) } else {
                let query = format!("[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); @(Get-CimInstance Win32_Process | Where-Object {{ $_.ProcessId -in @({}) }} | Select-Object ProcessId,ExecutablePath,CommandLine) | ConvertTo-Json -Compress", pids.join(","));
                let output = Command::new("powershell.exe").args(["-NoProfile", "-Command", &query]).creation_flags(0x0800_0000).output()?;
                if !output.status.success() { return Err(std::io::Error::other("所有WebView補助processのargvを取得できません")); }
                let raw = String::from_utf8_lossy(&output.stdout);
                if raw.trim().is_empty() { serde_json::json!([]) } else { serde_json::from_str::<serde_json::Value>(raw.trim()).map_err(std::io::Error::other)? }
            };
            let rows = if argv.is_array() { argv.as_array().unwrap().clone() } else { vec![argv] };
            self.known_members.borrow_mut().sort_by_key(|member| std::cmp::Reverse(member.creation_filetime));
            // 同一保存HANDLEのsignalが約30秒で届く実観測に合わせたfixture資源清掃枠。製品本体の期限は変更しない。
            let deadline = std::time::Instant::now() + Duration::from_secs(60); let mut stopped = Vec::new();
            for member in self.known_members.borrow().iter() {
                if unsafe { WaitForSingleObject(member.handle.0, 0) } == 0 { continue; }
                if member.pid == self.pid || member.parent_lifetime.is_none() { return Err(std::io::Error::other("補助processの保存済み系譜identityがありません")); }
                let row = rows.iter().find(|row| row["ProcessId"].as_u64() == Some(u64::from(member.pid))).cloned();
                let before = native_startup_saved_process_observation(member.handle.0, member.pid, Some(member.creation_filetime));
                let mut image = [0_u16; 32768]; let mut length = image.len() as u32;
                if unsafe { QueryFullProcessImageNameW(member.handle.0, 0, image.as_mut_ptr(), &mut length) } == 0 {
                    let error = std::io::Error::last_os_error();
                    // imageを確認できない対象は強制終了しない。他の全補助へ先に要求した後、同じ保存HANDLEのsignalだけを待つ。
                    stopped.push(serde_json::json!({ "image_query_error": error.raw_os_error(), "argv_observation": row, "parent_lifetime": member.parent_lifetime, "before": before,
                        "termination_skipped_image_query_race": true, "terminated_for_fixture_cleanup": false }));
                    continue;
                }
                let image = PathBuf::from(String::from_utf16_lossy(&image[..length as usize]));
                if !image.file_name().is_some_and(|name| name.to_string_lossy().eq_ignore_ascii_case("msedgewebview2.exe")) { return Err(std::io::Error::other("所有treeにWebView以外の未終了processがあります")); }
                let terminate_time = NativeStartupApiTime::new(); let terminated = unsafe { TerminateProcess(member.handle.0, 1) };
                let terminate_error = if terminated == 0 { unsafe { GetLastError() } } else { 0 };
                stopped.push(serde_json::json!({ "image": image, "argv_observation": row, "parent_lifetime": member.parent_lifetime, "before": before,
                    "terminated_for_fixture_cleanup": terminated != 0, "terminate_error": terminate_error, "TerminateProcess_time": terminate_time.finish() }));
            }
            // 親browserを生かしたまま子の終了を待たず、全補助への終了要求後にsignalを照合する。
            let mut unsignaled = false;
            for record in &mut stopped {
                let members = self.known_members.borrow();
                let member = members.iter().find(|member| record["before"]["pid"].as_u64() == Some(u64::from(member.pid)) && record["before"]["creation_filetime"].as_u64() == Some(member.creation_filetime)).expect("清掃対象の保存HANDLEがありません");
                let remaining = deadline.saturating_duration_since(std::time::Instant::now()).as_millis() as u32;
                let wait_time = NativeStartupApiTime::new(); let wait = native_startup_wait_process_exit(member.handle.0, remaining);
                let wait_error = if wait == u32::MAX { unsafe { GetLastError() } } else { 0 };
                record["wait_result"] = serde_json::json!(wait);
                record["wait_error"] = serde_json::json!(wait_error);
                record["wait_time"] = wait_time.finish();
                record["after"] = native_startup_saved_process_observation(member.handle.0, member.pid, Some(member.creation_filetime));
                if wait != 0 {
                    unsignaled = true; break;
                }
            }
            if unsignaled {
                let nonce = SystemTime::now().duration_since(UNIX_EPOCH).map_err(std::io::Error::other)?.as_nanos();
                let _ = native_startup_archive(&format!("stargazer-owned-tree-{}-termination-failure-{nonce}.json", self.pid), &serde_json::json!({ "host_pid": self.pid, "host_exit_code": host_code,
                    "host_exited_naturally_before_cleanup": true, "host_saved_handle": native_startup_saved_process_observation(self.handle.0, self.pid, self.creation_filetime),
                    "root": self.log.parent(), "stopped_auxiliaries": stopped, "all_saved_members": native_startup_member_observations(&self.known_members.borrow()) }));
                if std::env::var_os("STARGAZER_CLEANUP_DIAGNOSTIC").as_deref() == Some(std::ffi::OsStr::new("1")) {
                    // この追加観測は清掃枠内の失敗を維持する。製品結果や清掃の成功へ付け替えない。
                    for sequence in 0..=35 {
                        let observed = native_startup_member_observations(&self.known_members.borrow());
                        let all_signaled = observed.iter().all(|member| member["exit_signal_observed"] == true);
                        native_startup_archive(&format!("stargazer-owned-tree-{}-bounded-diagnostic-{sequence:02}.json", self.pid), &serde_json::json!({ "host_pid": self.pid, "root": self.log.parent(),
                            "original_cleanup_bound_seconds": 60, "original_cleanup_failed": true, "all_signaled": all_signaled, "members": observed })).map_err(|error| std::io::Error::other(error.to_string()))?;
                        if all_signaled { break; }
                        if let Some(member) = self.known_members.borrow().iter().find(|member| unsafe { WaitForSingleObject(member.handle.0, 0) } != 0) { native_startup_wait_process_exit(member.handle.0, 1_000); }
                    }
                }
                let failure = stopped.iter().find(|record| record["wait_result"].as_u64().is_some_and(|wait| wait != 0)).expect("signal未確認の対象がありません");
                if failure["wait_result"].as_u64() == Some(u64::from(u32::MAX)) { return Err(std::io::Error::from_raw_os_error(failure["wait_error"].as_i64().unwrap_or(0) as i32)); }
                return Err(std::io::Error::new(std::io::ErrorKind::TimedOut, "所有WebView補助processを個別清掃した後のsignalを確認できません"));
            }
            self.capture_owned_descendants()?;
            if self.known_members.borrow().iter().any(|member| unsafe { WaitForSingleObject(member.handle.0, 0) } != 0) { return Err(std::io::Error::other("清掃後の所有process treeに未終了memberがあります")); }
            let nonce = SystemTime::now().duration_since(UNIX_EPOCH).map_err(std::io::Error::other)?.as_nanos();
            native_startup_archive(&format!("stargazer-owned-tree-{}-termination-{nonce}.json", self.pid), &serde_json::json!({ "host_pid": self.pid, "host_exit_code": host_code,
                "host_exited_naturally_before_cleanup": true, "host_saved_handle": native_startup_saved_process_observation(self.handle.0, self.pid, self.creation_filetime),
                "root": self.log.parent(), "stopped_auxiliaries": stopped, "all_saved_members": native_startup_member_observations(&self.known_members.borrow()) })).map_err(|error| std::io::Error::other(error.to_string()))?;
            return Ok(());
        }
        // 専用childのcontroller破棄後も残るbrowser補助processを所有jobだけで清掃する。
        // 実観測で終了signalが5秒を越えて遅延するため、fixtureの清掃同期だけ25秒まで待つ。
        // 製品の結果期限とは分離し、accountingと保存HANDLEのsignalを両方必須にする。
        let started = std::time::Instant::now(); let cleanup_wait = Duration::from_secs(25); let deadline = started + cleanup_wait; self.capture_members();
        let time = NativeStartupApiTime::new(); if unsafe { TerminateJobObject(self._job.0, 1) } == 0 { return Err(std::io::Error::last_os_error()); } let terminate_time = time.finish();
        loop {
            let mut accounting = StartupJobAccounting::default();
            let time = NativeStartupApiTime::new(); if unsafe { QueryInformationJobObject(self._job.0, 1, std::ptr::from_mut(&mut accounting).cast(), std::mem::size_of_val(&accounting) as u32, std::ptr::null_mut()) } == 0 { return Err(std::io::Error::last_os_error()); } let accounting_time = time.finish();
            if accounting.counts[2] == 0 {
                for member in self.known_members.borrow().iter() {
                    let remaining = deadline.saturating_duration_since(std::time::Instant::now()).as_millis() as u32;
                    let time = NativeStartupApiTime::new(); let wait = native_startup_wait_process_exit(member.handle.0, remaining);
                    if wait != 0 {
                        let original = if wait == u32::MAX { std::io::Error::last_os_error() } else { std::io::Error::new(std::io::ErrorKind::TimedOut, "既知の所有job memberの終了signalを確認できません") };
                        let wait_time = time.finish();
                        let _ = unsafe { TerminateJobObject(self._job.0, 1) };
                        // Drop後のsignalで最初の期限超過を置き換えず、診断失敗も元のErrを上書きしない。
                        let save = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                            let time = NativeStartupApiTime::new(); let mut code = 0; let code_observed = unsafe { GetExitCodeProcess(member.handle.0, &mut code) } != 0;
                            let code_error = if code_observed { 0 } else { unsafe { GetLastError() } }; let code_time = time.finish();
                            let time = NativeStartupApiTime::new(); let mut in_job = 0; let membership_observed = unsafe { IsProcessInJob(member.handle.0, self._job.0, &mut in_job) } != 0;
                            let membership_error = if membership_observed { 0 } else { unsafe { GetLastError() } }; let membership_time = time.finish();
                            let mut accounting = StartupJobAccounting::default();
                            let time = NativeStartupApiTime::new(); let accounting_observed = unsafe { QueryInformationJobObject(self._job.0, 1, std::ptr::from_mut(&mut accounting).cast(), std::mem::size_of_val(&accounting) as u32, std::ptr::null_mut()) } != 0;
                            let accounting_error = if accounting_observed { 0 } else { unsafe { GetLastError() } }; let diagnostic_accounting_time = time.finish();
                            let observation = serde_json::json!({ "child_pid": self.pid, "child_creation_filetime": self.creation_filetime, "root": self.log.parent(),
                                "target_pid": member.pid, "target_creation_filetime": member.creation_filetime, "requested_wait_ms": remaining, "elapsed_ms": started.elapsed().as_millis(),
                                "wait_result": wait, "original_error": original.to_string(), "original_os_error": original.raw_os_error(), "exit_code_observed": code_observed, "exit_code_error": code_error, "exit_code": code,
                                "job_membership_observed": membership_observed, "job_membership_error": membership_error, "in_owned_job": if membership_observed { Some(in_job != 0) } else { None },
                                "accounting_observed": accounting_observed, "accounting_error": accounting_error, "active_processes": accounting.counts[2],
                                "known_members": native_startup_member_observations(&self.known_members.borrow()), "member_capture_errors": *self.member_capture_errors.borrow(),
                                "target_saved_handle": native_startup_saved_process_observation(member.handle.0, member.pid, Some(member.creation_filetime)), "parent_thread": native_startup_parent_thread_observation(self.desktop),
                                "api_times": { "TerminateJobObject": terminate_time, "QueryInformationJobObject_before_wait": accounting_time, "WaitForSingleObject": wait_time,
                                    "GetExitCodeProcess": code_time, "IsProcessInJob": membership_time, "QueryInformationJobObject_after_wait": diagnostic_accounting_time }, "root_cause_resolved": false });
                            let nonce = SystemTime::now().duration_since(UNIX_EPOCH).map_err(std::io::Error::other)?.as_nanos();
                            native_startup_archive(&format!("stargazer-startup-{}-member-{}-wait-failure-{nonce}.json", self.pid, member.pid), &observation)
                        }));
                        match save { Ok(Ok(())) => {}, Ok(Err(error)) => eprintln!("member終了signal失敗の診断を保存できません: {error}"), Err(_) => eprintln!("member終了signal失敗の診断がpanicしました") }
                        // 最初の失敗は維持し、追加の有界観測だけで遅延と残存を区別する。
                        let diagnostic_started = std::time::Instant::now();
                        let mut first_signals = std::collections::BTreeMap::new();
                        loop {
                            for member in self.known_members.borrow().iter() {
                                if unsafe { WaitForSingleObject(member.handle.0, 0) } == 0 { first_signals.entry((member.pid, member.creation_filetime)).or_insert_with(|| diagnostic_started.elapsed().as_millis()); }
                            }
                            if first_signals.len() == self.known_members.borrow().len() || diagnostic_started.elapsed() >= Duration::from_secs(20) { break; }
                            std::thread::sleep(Duration::from_millis(10));
                        }
                        let observation = serde_json::json!({ "child_pid": self.pid, "root": self.log.parent(), "original_wait_ms": cleanup_wait.as_millis(), "original_failure_retained": true,
                            "diagnostic_max_ms": 20000, "diagnostic_elapsed_ms": diagnostic_started.elapsed().as_millis(), "all_saved_members_signaled": first_signals.len() == self.known_members.borrow().len(),
                            "first_signals_after_original_failure": first_signals.iter().map(|((pid, created), elapsed)| serde_json::json!({ "pid": pid, "creation_filetime": created, "elapsed_ms": elapsed })).collect::<Vec<_>>(),
                            "known_members": native_startup_member_observations(&self.known_members.borrow()) });
                        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).map_err(std::io::Error::other)?.as_nanos();
                        if let Err(error) = native_startup_archive(&format!("stargazer-startup-{}-late-signals-{nonce}.json", self.pid), &observation) { eprintln!("追加signal観測の保存に失敗しました: {error}"); }
                        return Err(original);
                    }
                }
                return Ok(());
            }
            if std::time::Instant::now() >= deadline { let _ = unsafe { TerminateJobObject(self._job.0, 1) }; return Err(std::io::Error::new(std::io::ErrorKind::TimedOut, "所有job内のprocessが残っています")); }
            std::thread::sleep(Duration::from_millis(10));
        }
    }
    fn observation(&self) -> serde_json::Value {
        let mut code = 0; let exit_observed = unsafe { GetExitCodeProcess(self.handle.0, &mut code) } != 0;
        let Some(root) = self.log.parent() else { return serde_json::json!({ "diagnostic_error": "child logの親がありません" }); };
        // Window・所有job・main threadの同時点の観測であり、初期化完了や根本原因を断定する情報ではない。
        let mut accounting = StartupJobAccounting::default();
        unsafe { SetLastError(0) };
        let job_observed = unsafe { QueryInformationJobObject(self._job.0, 1, std::ptr::from_mut(&mut accounting).cast(), std::mem::size_of_val(&accounting) as u32, std::ptr::null_mut()) } != 0;
        let job_error = unsafe { GetLastError() }; let mut processes = StartupJobProcessIds { assigned: 0, count: 0, ids: [0; 128] };
        unsafe { SetLastError(0) };
        let ids_observed = unsafe { QueryInformationJobObject(self._job.0, 3, std::ptr::from_mut(&mut processes).cast(), std::mem::size_of_val(&processes) as u32, std::ptr::null_mut()) } != 0;
        let ids_error = unsafe { GetLastError() }; let ids = &processes.ids[..(processes.count as usize).min(processes.ids.len())];
        unsafe extern "system" fn collect(window: StartupHandle, parameter: isize) -> i32 {
            let mut pid = 0; let thread = unsafe { GetWindowThreadProcessId(window, &mut pid) }; let mut title = [0_u16; 512]; let mut class = [0_u16; 256];
            let title_length = unsafe { GetWindowTextW(window, title.as_mut_ptr(), title.len() as i32) }; let class_length = unsafe { GetClassNameW(window, class.as_mut_ptr(), class.len() as i32) };
            let record = serde_json::json!({ "handle": format!("{:#x}", window as usize), "pid": pid, "thread": thread, "title": String::from_utf16_lossy(&title[..title_length as usize]),
                "class": String::from_utf16_lossy(&class[..class_length as usize]), "visible": unsafe { IsWindowVisible(window) } != 0 });
            unsafe { &mut *(parameter as *mut Vec<serde_json::Value>) }.push(record); 1
        }
        let mut windows: Vec<serde_json::Value> = Vec::new(); unsafe { SetLastError(0) };
        let desktop_observed = unsafe { EnumDesktopWindows(self.desktop, Some(collect), std::ptr::from_mut(&mut windows) as isize) } != 0;
        let desktop_error = unsafe { GetLastError() };
        serde_json::json!({ "pid": self.pid, "creation_filetime": self.creation_filetime, "stdio_handle_list_count": 2, "known_job_members": native_startup_member_observations(&self.known_members.borrow()), "member_capture_errors": *self.member_capture_errors.borrow(),
            "main_thread": self.thread, "exit_observed": exit_observed, "exit_code": code, "root": root, "job": { "observed": job_observed, "error": job_error, "counts": accounting.counts },
            "job_processes": { "observed": ids_observed, "error": ids_error, "assigned": processes.assigned, "reported": processes.count, "ids": ids }, "desktop": { "observed": desktop_observed, "error": desktop_error, "windows": windows },
            "wait_chain": native_startup_wait_chain(self.thread), "before_marker": root.join("startup.before.txt").is_file(), "profile_marker": root.join("startup.profile.txt").is_file(),
            "http_log": std::fs::read_to_string(root.join("startup.http.log")).ok(), "child_log": std::fs::read_to_string(&self.log).ok() })
    }
    fn observed_started(&self) -> serde_json::Value {
        assert!(self.running()); let observation = self.observation();
        assert_eq!(observation["job"]["observed"], true); assert_eq!(observation["job_processes"]["observed"], true); assert_eq!(observation["desktop"]["observed"], true);
        assert!(observation["job_processes"]["ids"].as_array().is_some_and(|ids| ids.iter().any(|id| id.as_u64() == Some(u64::from(self.pid)))));
        assert!(observation["desktop"]["windows"].as_array().is_some_and(|windows| windows.iter().any(|window| window["pid"].as_u64() == Some(u64::from(self.pid)) && window["thread"].as_u64() == Some(u64::from(self.thread))
            && window["title"] == "Stargazer" && window["class"].as_str().is_some_and(|class| !class.is_empty())))); observation
    }
    fn archive_diagnostic(&self, observation: &serde_json::Value) -> StartupTestResult<()> {
        native_startup_archive(&format!("stargazer-startup-{}-diagnostic.json", self.pid), observation)
    }
    fn diagnostic(&self) -> String {
        self.failure_observation.get_or_init(|| {
            let mut observation = self.observation();
            // 失敗確定後だけ保持元を記録し、通常起動の観測・待機期限を変えない。
            if let Some(root) = self.log.parent() { observation["file_owners_after_failure"] = native_startup_file_owners(root); }
            if let Err(error) = self.archive_diagnostic(&observation) { eprintln!("専用起動診断を保存できません: {error}"); } observation
        }).to_string()
    }
    fn close(&self, desktop: &NativeStartupDesktop) {
        assert_ne!(unsafe { PostMessageW(desktop.main_window(self.pid), 0x10, 0, 0) }, 0); assert_eq!(self.finish(), 0);
    }
    fn archive_drop_observation(&self, stage: &str, error: Option<&std::io::Error>) {
        let save = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let observation = serde_json::json!({ "stage": stage, "child_pid": self.pid, "root": self.log.parent(), "parent_panicking": std::thread::panicking(),
                "parent_thread": native_startup_parent_thread_observation(self.desktop), "child_saved_handle": native_startup_saved_process_observation(self.handle.0, self.pid, self.creation_filetime),
                "known_members": native_startup_member_observations(&self.known_members.borrow()), "original_finish_error": error.map(ToString::to_string),
                "original_finish_os_error": error.and_then(std::io::Error::raw_os_error), "root_cause_resolved": false });
            let nonce = SystemTime::now().duration_since(UNIX_EPOCH).map_err(std::io::Error::other)?.as_nanos();
            native_startup_archive(&format!("stargazer-startup-{}-{stage}-{nonce}.json", self.pid), &observation)
        }));
        match save { Ok(Ok(())) => {}, Ok(Err(error)) => eprintln!("process Drop診断を保存できません: {error}"), Err(_) => eprintln!("process Drop診断がpanicしました") }
    }
}
impl Drop for NativeStartupProcess {
    fn drop(&mut self) {
        self.archive_drop_observation("drop-before", None);
        if self.running() { eprintln!("専用起動fixtureの終了前診断: {}", self.diagnostic()); let _ = unsafe { TerminateProcess(self.handle.0, 1) }; let _ = unsafe { WaitForSingleObject(self.handle.0, 5_000) }; }
        let finish = self.finish_children(); self.archive_drop_observation("drop-after", finish.as_ref().err());
        if let Err(error) = finish { eprintln!("専用起動jobの終了失敗: {error}"); }
    }
}

fn native_startup_single_instance_available() {
    unsafe { SetLastError(0) };
    let handle = unsafe { CreateMutexW(std::ptr::null(), 0, startup_wide("com.cosmoartsstore.stargazer-sim").as_ptr()) }; let error = unsafe { GetLastError() };
    let handle = NativeStartupHandle::new(handle); assert_ne!(error, 183, "実Stargazerが稼働しているため本体起動を確認できません"); drop(handle);
}

fn native_startup_compile(directory: &TestDir) -> StartupTestResult<PathBuf> {
    use std::ffi::OsStr;
    use std::os::windows::process::CommandExt;
    let exe_dir = std::env::current_exe()?.parent().ok_or("test exeの親がありません")?.to_path_buf();
    // Cargo 1.100 以降の build-dir 配置 (`target/debug/build/<pkg>/<hash>/out`) と旧 `target/debug/deps` 配置の両方に対応する。
    let unit_build_layout = exe_dir.file_name() == Some(OsStr::new("out")) && exe_dir.ancestors().nth(3).and_then(Path::file_name) == Some(OsStr::new("build"));
    let (debug_dir, build_dir) = if unit_build_layout {
        (exe_dir.ancestors().nth(4).ok_or("debug領域がありません")?.to_path_buf(), exe_dir.ancestors().nth(3).ok_or("build領域がありません")?.to_path_buf())
    } else {
        let debug = exe_dir.parent().ok_or("debug領域がありません")?.to_path_buf();
        let build = debug.join("build");
        (debug, build)
    };
    let library = if unit_build_layout {
        let package_dir = exe_dir.ancestors().nth(2).ok_or("stargazer build領域がありません")?;
        let mut candidates = Vec::new();
        for entry in std::fs::read_dir(package_dir)? {
            let out_dir = entry?.path().join("out");
            if !out_dir.is_dir() { continue; }
            for item in std::fs::read_dir(&out_dir)? {
                let path = item?.path();
                let name = path.file_name().and_then(OsStr::to_str).unwrap_or_default();
                if name == "libstargazer_lib.rlib" || (name.starts_with("libstargazer_lib-") && name.ends_with(".rlib")) {
                    let modified = path.metadata()?.modified().unwrap_or(UNIX_EPOCH);
                    candidates.push((modified, path));
                }
            }
        }
        candidates.sort_by_key(|(modified, _)| *modified);
        candidates.pop().map(|(_, path)| path).unwrap_or_else(|| exe_dir.join("libstargazer_lib.rlib"))
    } else {
        let mut candidates = Vec::new();
        for item in std::fs::read_dir(&exe_dir)? {
            let path = item?.path();
            let name = path.file_name().and_then(OsStr::to_str).unwrap_or_default();
            if name == "libstargazer_lib.rlib" || (name.starts_with("libstargazer_lib-") && name.ends_with(".rlib")) {
                let modified = path.metadata()?.modified().unwrap_or(UNIX_EPOCH);
                candidates.push((modified, path));
            }
        }
        candidates.sort_by_key(|(modified, _)| *modified);
        candidates.pop().map(|(_, path)| path).unwrap_or_else(|| exe_dir.join("libstargazer_lib.rlib"))
    };
    assert!(library.is_file(), "同じbuildの本体libraryがありません");
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().ok_or("Frontend rootがありません")?;
    let executable = directory.0.join("owned-startup.exe");
    let mut dependency_dirs = std::collections::BTreeSet::new();
    dependency_dirs.insert(exe_dir.clone());
    let legacy_deps = debug_dir.join("deps");
    if legacy_deps.is_dir() { dependency_dirs.insert(legacy_deps); }
    let mut native_dirs = std::collections::BTreeSet::new();
    let collect_native = |file: &Path, target: &mut std::collections::BTreeSet<String>| -> StartupTestResult<()> {
        for line in std::fs::read_to_string(file)?.lines() {
            if let Some(path) = line.strip_prefix("cargo:rustc-link-search=native=").or_else(|| line.strip_prefix("cargo::rustc-link-search=native=")) {
                if Path::new(path).is_dir() { target.insert(path.to_owned()); }
            }
        }
        Ok(())
    };
    let canonical_or_raw = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.to_path_buf());
    let current_out = canonical_or_raw(Path::new(env!("OUT_DIR")));
    if build_dir.is_dir() {
        for entry in std::fs::read_dir(&build_dir)? {
            let entry_path = entry?.path();
            if !entry_path.is_dir() { continue; }
            let entry_name = entry_path.file_name().and_then(OsStr::to_str).unwrap_or_default();
            let legacy_output = entry_path.join("output");
            if legacy_output.is_file() {
                // 古い stargazer build や他 app crate の resource.lib 検索先を混ぜない。
                if (entry_name.starts_with("stargazer-") || entry_path.join("out").join("resource.lib").is_file()) && canonical_or_raw(&entry_path.join("out")) != current_out {
                    continue;
                }
                collect_native(&legacy_output, &mut native_dirs)?;
                continue;
            }
            let is_self = entry_name == "stargazer";
            for unit in std::fs::read_dir(&entry_path)? {
                let unit_path = unit?.path();
                if !unit_path.is_dir() { continue; }
                let out_dir = unit_path.join("out");
                let stdout = unit_path.join("run").join("stdout");
                if is_self {
                    if canonical_or_raw(&out_dir) == current_out && stdout.is_file() { collect_native(&stdout, &mut native_dirs)?; }
                    continue;
                }
                if out_dir.join("resource.lib").is_file() { continue; }
                if stdout.is_file() { collect_native(&stdout, &mut native_dirs)?; }
                if out_dir.is_dir() && std::fs::read_dir(&out_dir)?.filter_map(Result::ok).any(|item| matches!(item.path().extension().and_then(OsStr::to_str), Some("rlib" | "dll" | "rmeta"))) {
                    dependency_dirs.insert(out_dir);
                }
            }
        }
    }
    // Windows のコマンドライン長上限を避けるため、検索先一覧は response file で rustc へ渡す。
    let response_file = directory.0.join("startup-rustc.rsp");
    let mut response_args = String::new();
    for path in dependency_dirs {
        response_args.push_str("-L\ndependency=");
        response_args.push_str(&path.to_string_lossy());
        response_args.push('\n');
    }
    for path in native_dirs {
        response_args.push_str("-L\nnative=");
        response_args.push_str(&path);
        response_args.push('\n');
    }
    std::fs::write(&response_file, response_args)?;
    let mut compiler = Command::new("rustc");
    compiler.args(["--edition=2021"]).arg(root.join("src/testing/native-ipc/startup-runner.rs")).arg("--extern").arg(format!("stargazer_lib={}", library.display()))
        .arg(format!("@{}", response_file.display())).arg("-o").arg(&executable).creation_flags(0x0800_0000);
    // 本体binと同じmanifest resourceをリンクし、Windowsの起動条件も維持する。
    let resource = Path::new(env!("OUT_DIR")).join("resource.lib"); assert!(resource.is_file()); compiler.arg("-C").arg(format!("link-arg={}", resource.display()));
    if std::env::var_os("LLVM_PROFILE_FILE").is_some() {
        compiler.args(["-C", "instrument-coverage"]);
        if std::env::var("STARGAZER_STARTUP_CONTINUOUS_PROFILE").ok().as_deref() == Some("1") { compiler.args(["-C", "llvm-args=-runtime-counter-relocation"]); }
    }
    let compiled = compiler.output()?; std::fs::write(directory.0.join("startup.compile.log"), &compiled.stderr)?;
    assert!(compiled.status.success(), "専用exeをbuildできません: {}", String::from_utf8_lossy(&compiled.stderr)); Ok(executable)
}

struct NativeStartupServer { listener: std::net::TcpListener, script: Vec<u8>, log: PathBuf }
impl NativeStartupServer {
    fn new(directory: &TestDir) -> StartupTestResult<Self> {
        use std::os::windows::process::CommandExt;
        let listener = std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 1422))?; listener.set_nonblocking(true)?;
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().ok_or("Frontend rootがありません")?;
        let output = directory.0.join("browser-probe.js");
        let compiled = Command::new("node").arg(root.join("src/testing/native-ipc/build-probe.cjs")).arg(&output).arg("startup").creation_flags(0x0800_0000).output()?;
        assert!(compiled.status.success(), "起動probeをbuildできません: {}", String::from_utf8_lossy(&compiled.stderr)); Ok(Self { listener, script: std::fs::read(output)?, log: directory.0.join("startup.http.log") })
    }
    fn report(&self, child: &NativeStartupProcess, nonce: &str, error: Option<&str>) -> StartupTestResult<serde_json::Value> {
        let input = serde_json::json!({ "nonce": nonce, "event_name": "StartupOwned", "cleanup_error": error }).to_string().replace('<', "\\u003c");
        let html = format!("<!doctype html><html lang=\"ja\"><head><meta charset=\"UTF-8\"><title>Stargazer</title></head><body><script id=\"probe-input\" type=\"application/json\">{input}</script><script src=\"browser-probe.js\"></script></body></html>");
        let deadline = std::time::Instant::now() + Duration::from_secs(30);
        let started = std::time::Instant::now(); let mut log = OpenOptions::new().create(true).append(true).open(&self.log)?; let mut empty_connections = 0;
        writeln!(log, "begin {nonce}")?;
        'connections: loop {
            assert!(child.running(), "本体commandへ接続する前に終了しました: {}", child.diagnostic()); assert!(std::time::Instant::now() < deadline, "本体起動結果を確認できません: {}", child.diagnostic());
            let (mut stream, address) = match self.listener.accept() { Ok(connection) => connection, Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => { std::thread::sleep(Duration::from_millis(10)); continue; }, Err(error) => return Err(error.into()) };
            assert!(address.ip().is_loopback()); stream.set_nonblocking(false)?; stream.set_read_timeout(Some(Duration::from_secs(2)))?; let mut request = Vec::new();
            let (header, start, bytes) = loop {
                let mut buffer = [0_u8; 4096]; let count = stream.read(&mut buffer)?;
                // 要求を送らず閉じた事前接続は結果に数えない。受信済みの要求の切断と30秒の待機失敗は保持する。
                if count == 0 && request.is_empty() { empty_connections += 1; writeln!(log, "{nonce} +{}ms empty-connection-closed", started.elapsed().as_millis())?; continue 'connections; }
                assert!(count > 0, "専用HTTP要求が途中で終了しました: {} bytes受信済み", request.len()); request.extend_from_slice(&buffer[..count]); assert!(request.len() <= 65_536);
                if let Some(position) = request.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
                    let header = String::from_utf8(request[..position].to_vec())?;
                    let bytes = header.lines().filter_map(|line| line.split_once(':')).find(|(key, _)| key.eq_ignore_ascii_case("content-length")).map(|(_, value)| value.trim().parse::<usize>()).transpose()?.unwrap_or(0);
                    assert!(position + 4 + bytes <= 65_536); break (header, position + 4, bytes);
                }
            };
            while request.len() < start + bytes { let mut buffer = [0_u8; 4096]; let count = stream.read(&mut buffer)?; assert!(count > 0); request.extend_from_slice(&buffer[..count]); assert!(request.len() <= 65_536); }
            let line = header.lines().next().ok_or("専用HTTP要求の先頭がありません")?;
            // 故障中か再起動中か、HTML・script・結果のどこまで到達したかを記録する。要求本文やheaderは記録しない。
            writeln!(log, "{nonce} +{}ms {line}", started.elapsed().as_millis())?;
            let (status, mime, body) = if matches!(line, "GET / HTTP/1.1" | "GET /index.html HTTP/1.1") { ("200 OK", "text/html; charset=utf-8", html.as_bytes()) }
                else if line == "GET /browser-probe.js HTTP/1.1" { ("200 OK", "text/javascript; charset=utf-8", self.script.as_slice()) }
                else if line == format!("POST /owned-startup-result/{nonce} HTTP/1.1") { ("200 OK", "text/plain", b"recorded".as_slice()) } else { ("404 Not Found", "text/plain", b"owned fixture only".as_slice()) };
            stream.write_all(format!("HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n", body.len()).as_bytes())?; stream.write_all(body)?;
            if line == format!("POST /owned-startup-result/{nonce} HTTP/1.1") {
                let mut report: serde_json::Value = serde_json::from_slice(&request[start..start + bytes])?;
                assert_eq!(report["ok"], true, "本体起動のBrowser確認が失敗しました: {report}"); assert_eq!(report["cleanup"], serde_json::json!(error));
                report["http_observation"] = serde_json::json!({ "closed_without_request": empty_connections, "startup_deadline_seconds": 30 }); return Ok(report);
            }
        }
    }
}

fn native_startup_fixture(directory: &TestDir) -> StartupTestResult<(PathBuf, PathBuf, PathBuf)> {
    let event = directory.0.join("Data/StartupOwned"); let shared = event.join("shared/db/stargazer.db");
    let mut shared_connection = create_schema_connection(&shared, SHARED_SCHEMA, "イベント共有", SHARED_REQUIRED_TABLES, SHARED_SCHEMA_QUERIES)?;
    shared_connection.execute("INSERT INTO meta (key, value) VALUES ('notes', '起動時に保持するメモ')", [])?;
    let marked = event.join("20261008010000"); let session = marked.join("db/stargazer.db");
    let mut session_connection = create_schema_connection(&session, SESSION_SCHEMA, "取込セッション", SESSION_REQUIRED_TABLES, SESSION_SCHEMA_QUERIES)?;
    prepare_current_lottery_result(&mut session_connection)?;
    save_lottery_result_in_connections(&mut session_connection, &mut shared_connection, "保持する保存結果")?;
    session_connection.execute_batch("PRAGMA wal_checkpoint(TRUNCATE)")?; shared_connection.execute_batch("PRAGMA wal_checkpoint(TRUNCATE)")?;
    drop(session_connection); drop(shared_connection); std::fs::write(marked.join(IN_PROGRESS_SESSION_MARKER), b"owned in-progress\n")?;
    let unmarked = event.join("20261008020000"); std::fs::create_dir_all(unmarked.join("db"))?; std::fs::copy(session, unmarked.join("db/stargazer.db"))?;
    let quarantined = event.join(".20261008030000.discarding-owned"); std::fs::create_dir(&quarantined)?; std::fs::write(quarantined.join("owned.txt"), b"owned quarantine\n")?;
    let db = open_existing_schema_read_only_connection(&unmarked.join("db/stargazer.db"), "取込セッション", SESSION_REQUIRED_TABLES, SESSION_SCHEMA_QUERIES)?; drop(db);
    Ok((shared, marked, unmarked))
}
fn native_startup_shared_contents(path: &Path) -> StartupTestResult<Vec<String>> {
    let connection = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let mut tables = connection.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")?;
    let names = tables.query_map([], |row| row.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?; let mut contents = Vec::new();
    for name in names {
        let mut statement = connection.prepare(&format!("SELECT * FROM \"{}\" ORDER BY rowid", name.replace('"', "\"\"")))?; let columns = statement.column_count();
        let rows = statement.query_map([], |row| (0..columns).map(|index| row.get::<_, rusqlite::types::Value>(index)).collect::<Result<Vec<_>, _>>())?;
        contents.push(name); for row in rows { contents.push(format!("{:?}", row?)); }
    }
    Ok(contents)
}
fn native_startup_verify_profile(root: &Path) -> CommandTestResult {
    let deadline = std::time::Instant::now() + Duration::from_secs(5); let marker = root.join("startup.profile.txt");
    while !marker.is_file() { assert!(std::time::Instant::now() < deadline); std::thread::sleep(Duration::from_millis(10)); }
    let bytes = std::fs::read(marker)?; let wide: Vec<_> = bytes.as_chunks::<2>().0.iter().map(|&value| u16::from_le_bytes(value)).collect();
    assert_eq!(bytes.len() % 2, 0); assert_eq!(PathBuf::from(String::from_utf16(&wide)?), root.join("Cache/EBWebView")); assert!(root.join("Cache/EBWebView").is_dir()); Ok(())
}
// 起動前に測定exeを保持し、成功時だけ観測JSONを書く。異常終了でもprofileに対応するobjectを失わない。
fn native_startup_record(kind: &str, executable: &Path, report: Option<serde_json::Value>) -> CommandTestResult {
    assert!(matches!(kind, "normal" | "locked"));
    if let Some(folder) = std::env::var_os("STARGAZER_STARTUP_TEST_EVIDENCE_DIR") {
        let folder = PathBuf::from(folder).canonicalize()?;
        let boundary = Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().find(|dir| dir.join(".AgentWorkSpace/checks").is_dir()).ok_or("software rootがありません")?.join(".AgentWorkSpace/checks").canonicalize()?;
        assert!(folder.starts_with(boundary));
        let target = folder.join(format!("stargazer-startup-{kind}.exe"));
        if target.exists() { assert_eq!(std::fs::read(&target)?, std::fs::read(executable)?); } else { std::fs::copy(executable, target)?; }
        if let Some(report) = report {
            let target = folder.join(format!("stargazer-startup-{kind}-evidence.json")); assert!(!target.exists()); std::fs::write(target, serde_json::to_vec_pretty(&report)?)?;
        }
    }
    Ok(())
}

/// process終了後もjobのquery handleを保持し、PID再利用とこのjobへの所属を分けて観測する。
struct NativeStartupOwnedJob { handle: std::rc::Rc<NativeStartupHandle>, job_assigned: bool, known_members: std::rc::Rc<std::cell::RefCell<Vec<NativeStartupKnownMember>>>, member_capture_errors: std::rc::Rc<std::cell::RefCell<Vec<String>>>, pid: u32, creation_filetime: u64 }
fn native_startup_process_creation(handle: StartupHandle) -> std::io::Result<u64> {
    let mut created = [0; 2]; let mut exited = [0; 2]; let mut kernel = [0; 2]; let mut user = [0; 2];
    if unsafe { GetProcessTimes(handle, &mut created, &mut exited, &mut kernel, &mut user) } == 0 { return Err(std::io::Error::last_os_error()); }
    Ok((u64::from(created[1]) << 32) | u64::from(created[0]))
}
impl NativeStartupOwnedJob {
    fn observation(&self) -> serde_json::Value {
        let mut accounting = StartupJobAccounting::default();
        let observed = unsafe { QueryInformationJobObject(self.handle.0, 1, std::ptr::from_mut(&mut accounting).cast(), std::mem::size_of_val(&accounting) as u32, std::ptr::null_mut()) } != 0;
        let error = if observed { 0 } else { unsafe { GetLastError() } };
        serde_json::json!({ "child_pid": self.pid, "child_creation_filetime": self.creation_filetime, "stdio_handle_list_count": 2, "known_members": native_startup_member_observations(&self.known_members.borrow()),
            "job_assigned": self.job_assigned, "accounting_applicable_to_child": self.job_assigned, "ownership_mode": if self.job_assigned { "owned_job" } else { "saved_process_tree_lifetimes" },
            "member_capture_errors": *self.member_capture_errors.borrow(), "accounting_observed": observed, "accounting_error": error, "active_processes": accounting.counts[2], "job_handle_retained": true })
    }
    fn owner_identity(&self, owner: &serde_json::Value) -> serde_json::Value {
        let Some(pid) = owner["pid"].as_u64().and_then(|pid| u32::try_from(pid).ok()) else { return serde_json::json!({ "identity_observed": false, "error": "RMのPIDが不正です" }); };
        let handle = unsafe { OpenProcess(0x1000, 0, pid) };
        if handle.is_null() { return serde_json::json!({ "pid": pid, "identity_observed": false, "open_error": unsafe { GetLastError() }, "owned_child_pid": self.pid }); }
        let handle = NativeStartupHandle::new(handle);
        let created = match native_startup_process_creation(handle.0) { Ok(created) => created, Err(error) => return serde_json::json!({ "pid": pid, "identity_observed": false, "creation_error": error.to_string(), "creation_os_error": error.raw_os_error() }) };
        let matches = owner["creation_filetime"].as_u64() == Some(created);
        // 同じPIDの別processを保持元として扱わず、未知processは終了しない。
        if !matches { return serde_json::json!({ "pid": pid, "identity_observed": true, "process_creation_filetime": created, "rm_creation_matches": false, "job_membership_observed": false }); }
        let mut member = 0; let observed = unsafe { IsProcessInJob(handle.0, self.handle.0, &mut member) } != 0;
        let error = if observed { 0 } else { unsafe { GetLastError() } };
        serde_json::json!({ "pid": pid, "identity_observed": true, "process_creation_filetime": created, "rm_creation_matches": true, "owned_child_pid": self.pid, "owned_child_creation_filetime": self.creation_filetime,
            "job_membership_observed": observed, "job_membership_error": error, "in_owned_job": if observed { Some(member != 0) } else { None }, "process_stopped_by_observer": false })
    }
}

/// root清掃は親の責務とし、body異常時も初回の削除結果を保存する。Dropはpanicしない。
struct NativeStartupOwnedFixture { directory: std::mem::ManuallyDrop<TestDir>, jobs: Vec<NativeStartupOwnedJob>, registry_paths: Vec<String>, cleanup_attempted: bool, retry_existing_window: bool, gui_lock_acquired_utc_unix_ns: Option<u128> }
impl std::ops::Deref for NativeStartupOwnedFixture { type Target = TestDir; fn deref(&self) -> &TestDir { &self.directory } }
impl NativeStartupOwnedFixture {
    fn new(directory: TestDir, retry_existing_window: bool, gui_lock_acquired_utc_unix_ns: Option<u128>) -> Self {
        Self { directory: std::mem::ManuallyDrop::new(TestDir(directory.disarm())), jobs: Vec::new(), registry_paths: Vec::new(), cleanup_attempted: false, retry_existing_window, gui_lock_acquired_utc_unix_ns }
    }
    fn record_child(&mut self, child: &NativeStartupProcess) -> StartupTestResult<()> {
        self.jobs.push(NativeStartupOwnedJob { handle: std::rc::Rc::clone(&child._job), job_assigned: child.job_assigned, known_members: std::rc::Rc::clone(&child.known_members), member_capture_errors: std::rc::Rc::clone(&child.member_capture_errors),
            pid: child.pid, creation_filetime: child.creation_filetime.ok_or("再開前のchild生成時刻がありません")? }); Ok(())
    }
    fn record_registry(&mut self, registry: &NativeStartupRegistry) { self.registry_paths.push(registry.path.clone()); }
    fn failure_owners(&self, root: &Path) -> serde_json::Value {
        let mut report = native_startup_file_owners(root); let mut files = Vec::new();
        if let Some(resources) = report["resources"].as_array() {
            for resource in resources {
                let Some(relative) = resource.as_str() else { continue; };
                let path = root.join(relative); let query = native_startup_resource_owners(&[path]);
                let identities = query["owners"].as_array().map(|owners| owners.iter().map(|owner| serde_json::json!({ "rm_owner": owner,
                    "owned_jobs": self.jobs.iter().map(|job| job.owner_identity(owner)).collect::<Vec<_>>() })).collect::<Vec<_>>()).unwrap_or_default();
                files.push(serde_json::json!({ "relative_path": relative, "query": query, "identities": identities }));
            }
        }
        report["per_file"] = serde_json::json!(files); report["directory_handle_lock_verified"] = serde_json::json!(false); report
    }
    fn cleanup_config(&self) -> StartupTestResult<serde_json::Value> {
        let manifest = self.directory.0.join("owned-native-config.json");
        if !manifest.try_exists()? { return Ok(serde_json::json!({ "recorded": false, "removed": null })); }
        let record: serde_json::Value = serde_json::from_slice(&std::fs::read(manifest)?)?;
        let pid = record["child_pid"].as_u64().ok_or("config所有childがありません")?;
        if !self.jobs.iter().any(|job| u64::from(job.pid) == pid) { return Err("config所有childが記録済みjobと一致しません".into()); }
        let path = PathBuf::from(record["path"].as_str().ok_or("config pathがありません")?);
        let parent = PathBuf::from(record["parent"].as_str().ok_or("config parentがありません")?).canonicalize()?;
        let identifier = record["identifier"].as_str().ok_or("config identifierがありません")?;
        if !identifier.starts_with(&format!("com.cosmoartsstore.stargazer.tests-{pid}-")) || path.file_name().and_then(|name| name.to_str()) != Some(identifier)
            || PathBuf::from(record["root"].as_str().ok_or("config rootがありません")?).canonicalize()? != self.directory.0.canonicalize()? { return Err("config清掃対象が専用fixtureの所有範囲外です".into()); }
        if path.try_exists()? {
            if std::fs::symlink_metadata(&path)?.file_attributes() & 0x400 != 0 || path.canonicalize()?.parent() != Some(parent.as_path()) { return Err("config清掃対象の親またはreparse属性が不正です".into()); }
            // 空であることはbodyが検証済み。想定外のDBを再帰削除して隠さない。
            std::fs::remove_dir(&path)?;
        }
        if path.try_exists()? { return Err("専用configが清掃後も残っています".into()); }
        Ok(serde_json::json!({ "recorded": true, "path": path, "identifier": identifier, "child_pid": pid, "removed": true }))
    }
    fn cleanup(&mut self, body_completed: bool) -> StartupTestResult<serde_json::Value> {
        self.cleanup_attempted = true;
        let root = self.directory.0.clone();
        let mut observation = serde_json::json!({ "root": root, "body_completed": body_completed, "body_panicking": std::thread::panicking(), "removed": false,
            "job_observations": self.jobs.iter().map(NativeStartupOwnedJob::observation).collect::<Vec<_>>(), "registry_paths": self.registry_paths,
            "gui_serialization": { "lock": "NATIVE_STARTUP_TEST_LOCK", "acquired_utc_unix_ns": self.gui_lock_acquired_utc_unix_ns, "parent_pid": std::process::id(), "parent_tid": unsafe { GetCurrentThreadId() },
                "libtest_parallelism_changed": false, "native_gui_serialized": true, "guard_held_through_cleanup": true },
            "cleanup_started_utc_unix_ns": SystemTime::now().duration_since(UNIX_EPOCH).ok().map(|time| time.as_nanos()),
            "attempts": 0, "prior_errors": [], "hidden_testdir_retry_disarmed": true, "root_cause_resolved": false, "verification_complete": false });
        let remove = || -> StartupTestResult<()> {
            let temporary = std::env::temp_dir().canonicalize()?;
            let resolved = root.canonicalize()?;
            if resolved.parent() != Some(temporary.as_path()) || !resolved.file_name().and_then(|name| name.to_str()).is_some_and(|name| name.starts_with("stargazer-native-startup-"))
                || std::fs::symlink_metadata(&root)?.file_attributes() & 0x400 != 0 { return Err("明示清掃の対象が専用Tempではありません".into()); }
            if self.jobs.iter().any(|job| { let value = job.observation(); value["accounting_observed"] != true || value["active_processes"] != 0
                || value["known_members"].as_array().is_none_or(|members| members.iter().any(|member| member["exit_signal_observed"] != true)) }) { return Err("明示清掃の前に所有jobの終了を確認できません".into()); }
            for path in &self.registry_paths {
                match winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(path) {
                    Err(error) if error.raw_os_error() == Some(2) => {}, Err(error) => return Err(error.into()), Ok(_) => return Err(format!("親所有HKCUが清掃後も残っています: {path}").into()),
                }
            }
            Ok(())
        };
        let result = (|| -> StartupTestResult<()> {
            remove()?; observation["owned_registry_absent"] = serde_json::json!(true);
            observation["config"] = self.cleanup_config()?;
            let deadline = std::time::Instant::now() + Duration::from_secs(5); let mut failures = Vec::new();
            loop {
                observation["attempts"] = serde_json::json!(failures.len() + 1);
                match std::fs::remove_dir_all(&root) {
                    Ok(()) => { if root.try_exists()? { return Err("専用Tempが清掃後も残っています".into()); } observation["removed"] = serde_json::json!(true); break; }
                    Err(error) => {
                        failures.push(serde_json::json!({ "error": error.to_string(), "os_error": error.raw_os_error() }));
                        if failures.len() == 1 {
                            observation["first_delete_error"] = failures[0].clone(); observation["first_delete_file_owners"] = self.failure_owners(&root);
                            self.archive_cleanup("first-delete-failure", &observation)?;
                        }
                        observation["prior_errors"] = serde_json::json!(&failures);
                        if !self.retry_existing_window || std::time::Instant::now() >= deadline {
                            observation["last_error"] = serde_json::json!(error.to_string()); observation["last_os_error"] = serde_json::json!(error.raw_os_error());
                            observation["file_owners_after_failure"] = self.failure_owners(&root);
                            return Err(format!("新規専用fixtureの削除が完了しません: {}: {failures:?}", root.display()).into());
                        }
                        std::thread::sleep(Duration::from_millis(20));
                    }
                }
            }
            Ok(())
        })();
        if let Err(error) = &result { observation["cleanup_error"] = serde_json::json!(error.to_string()); }
        observation["cleanup_finished_utc_unix_ns"] = serde_json::json!(SystemTime::now().duration_since(UNIX_EPOCH).ok().map(|time| time.as_nanos()));
        self.archive_cleanup("cleanup-evidence", &observation)?; result?; Ok(observation)
    }
    fn archive_cleanup(&self, suffix: &str, observation: &serde_json::Value) -> StartupTestResult<()> {
        let name = self.directory.0.file_name().and_then(|name| name.to_str()).ok_or("専用領域名を読めません")?;
        native_startup_archive(&format!("{name}-{suffix}.json"), observation)
    }
}
impl Drop for NativeStartupOwnedFixture {
    fn drop(&mut self) {
        if !self.cleanup_attempted {
            // bodyのpanicを清掃のpanicで置き換えず、削除結果も独立に保存する。
            match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.cleanup(false))) {
                Ok(Ok(_)) => {}, Ok(Err(error)) => eprintln!("body終了前の専用fixture清掃失敗: {error}"), Err(_) => eprintln!("body終了前の専用fixture清掃診断がpanicしました"),
            }
        }
        // TestDirのDropを呼ばず、保持していたpathのallocationだけを解放する。
        let _ = std::mem::take(&mut self.directory.0);
    }
}
fn native_startup_remove_fixture(mut directory: NativeStartupOwnedFixture) -> StartupTestResult<serde_json::Value> { directory.cleanup(true) }
fn native_startup_record_cleanup(kind: &str, observations: serde_json::Value) -> CommandTestResult {
    if let Some(folder) = std::env::var_os("STARGAZER_STARTUP_TEST_EVIDENCE_DIR") {
        let folder = PathBuf::from(folder).canonicalize()?;
        let boundary = Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().find(|dir| dir.join(".AgentWorkSpace/checks").is_dir()).ok_or("software rootがありません")?.join(".AgentWorkSpace/checks").canonicalize()?;
        assert!(folder.starts_with(boundary));
        let path = folder.join(format!("stargazer-startup-{kind}-cleanup-evidence.json")); assert!(!path.exists());
        std::fs::write(path, serde_json::to_vec_pretty(&observations)?)?;
    }
    Ok(())
}

#[test]
fn native_startup_run_file_owner_observation_detects_holder_and_release() -> StartupTestResult {
    let _lock = NATIVE_STARTUP_TEST_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let gui_lock_acquired = SystemTime::now().duration_since(UNIX_EPOCH).ok().map(|time| time.as_nanos());
    let directory = NativeStartupOwnedFixture::new(TestDir::new("native-startup-file-owner-control"), true, gui_lock_acquired);
    let file = directory.0.join("owned-control.txt"); let bytes = b"owned file observation control\n"; std::fs::write(&file, bytes)?;
    let handle = OpenOptions::new().read(true).share_mode(0).open(&file)?; let mut created = [0; 2]; let mut exited = [0; 2]; let mut kernel = [0; 2]; let mut user = [0; 2];
    assert_ne!(unsafe { GetProcessTimes(GetCurrentProcess(), &mut created, &mut exited, &mut kernel, &mut user) }, 0);
    let identity = (u64::from(created[1]) << 32) | u64::from(created[0]); let pid = std::process::id();
    let contains_self = |report: &serde_json::Value| report["query"]["owners"].as_array().is_some_and(|owners| owners.iter().any(|owner| owner["pid"].as_u64() == Some(u64::from(pid)) && owner["creation_filetime"].as_u64() == Some(identity)));
    let held = native_startup_file_owners(&directory.0); assert_eq!(held["query"]["observed"], true); assert_eq!(held["query"]["end_error"], 0); assert!(contains_self(&held), "排他保持した自己processを検出できません: {held}");
    drop(handle); let released = native_startup_file_owners(&directory.0); assert_eq!(released["query"]["observed"], true); assert_eq!(released["query"]["end_error"], 0); assert!(!contains_self(&released), "解放後も自己processを保持元に含めています: {released}");
    assert_eq!(std::fs::read(&file)?, bytes);
    native_startup_archive("stargazer-startup-file-owner-control-evidence.json", &serde_json::json!({ "held": held, "released": released, "self_pid": pid, "self_creation_filetime": identity,
        "self_lock_detected": true, "self_release_detected": true, "file_bytes_preserved": true, "root_cause_resolved": false, "verification_complete": false }))?;
    let cleanup = native_startup_remove_fixture(directory)?; assert_eq!(cleanup["removed"], true); Ok(())
}

#[test]
fn native_startup_run_cleans_owned_sessions_and_duplicate_preserves_active_session() -> CommandTestResult {
    let _lock = NATIVE_STARTUP_TEST_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let gui_lock_acquired = SystemTime::now().duration_since(UNIX_EPOCH).ok().map(|time| time.as_nanos()); native_startup_single_instance_available();
    let input = native_startup_input_desktop(); let mut directory = NativeStartupOwnedFixture::new(TestDir::new("native-startup-normal"), true, gui_lock_acquired); let executable = native_startup_compile(&directory)?; native_startup_record("normal", &executable, None)?;
    let desktop = NativeStartupDesktop::new(&directory.0); let registry = NativeStartupRegistry::new(&directory.0)?; directory.record_registry(&registry);
    let (shared, marked, unmarked) = native_startup_fixture(&directory)?; let before = native_startup_shared_contents(&shared)?; let preserved = std::fs::read(unmarked.join("db/stargazer.db"))?;
    let server = NativeStartupServer::new(&directory)?;
    // Browserの事前接続に相当する空のTCP接続を閉じた後も、本体からの正しい結果POSTを必須にする。
    let empty = std::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, 1422))?; empty.shutdown(std::net::Shutdown::Both)?; drop(empty);
    let child = NativeStartupProcess::start(&executable, &directory.0, &desktop, &registry);
    directory.record_child(&child)?;
    let report = server.report(&child, "normal", None)?; assert!(report["http_observation"]["closed_without_request"].as_u64().is_some_and(|count| count >= 1));
    let startup_observation = child.observed_started();
    assert!(!marked.exists()); assert!(!marked.parent().ok_or("event領域がありません")?.join(".20261008030000.discarding-owned").exists());
    assert_eq!(native_startup_shared_contents(&shared)?, before); assert_eq!(std::fs::read(unmarked.join("db/stargazer.db"))?, preserved); native_startup_verify_profile(&directory.0)?;
    // 主processのsetup後に現行schemaの作業sessionを残し、二重起動側が清掃しないことを確認する。
    std::fs::create_dir_all(&marked)?; std::fs::write(marked.join(IN_PROGRESS_SESSION_MARKER), b"owned active session\n")?;
    std::fs::create_dir_all(marked.join("db"))?; std::fs::copy(unmarked.join("db/stargazer.db"), marked.join("db/stargazer.db"))?;
    let mut duplicate = NativeStartupOwnedFixture::new(TestDir::new("native-startup-duplicate"), true, gui_lock_acquired); let duplicate_registry = NativeStartupRegistry::new(&duplicate.0)?; duplicate.record_registry(&duplicate_registry);
    let (_, duplicate_marked, _) = native_startup_fixture(&duplicate)?; let duplicate_bytes = std::fs::read(duplicate_marked.join("db/stargazer.db"))?;
    let window = desktop.main_window(child.pid); let _ = unsafe { ShowWindowAsync(window, 6) };
    let deadline = std::time::Instant::now() + Duration::from_secs(5); while unsafe { IsIconic(window) } == 0 { assert!(std::time::Instant::now() < deadline); std::thread::sleep(Duration::from_millis(10)); }
    let second = NativeStartupProcess::start(&executable, &duplicate.0, &desktop, &duplicate_registry); duplicate.record_child(&second)?; assert_eq!(second.finish(), 0);
    assert!(child.running()); assert_eq!(unsafe { IsIconic(window) }, 0); assert!(marked.join(IN_PROGRESS_SESSION_MARKER).is_file());
    assert_eq!(std::fs::read(marked.join("db/stargazer.db"))?, preserved); assert_eq!(std::fs::read(duplicate_marked.join("db/stargazer.db"))?, duplicate_bytes);
    assert!(duplicate_marked.join(IN_PROGRESS_SESSION_MARKER).is_file()); assert!(!duplicate.0.join("startup.returned.txt").exists());
    assert_eq!(native_startup_shared_contents(&shared)?, before); child.close(&desktop); drop(second); drop(child); assert!(!directory.0.join("startup.returned.txt").exists());
    assert_eq!(native_startup_input_desktop(), input); native_startup_single_instance_available();
    native_startup_record("normal", &executable, Some(serde_json::json!({ "browser": report, "startup_observation": startup_observation, "actual_run": true, "setup_cleanup": true, "shared_rows_preserved": true, "unmarked_db_bytes_preserved": true,
        "duplicate_exit_code": 0, "primary_and_duplicate_active_db_preserved": true, "primary_unminimized": true, "main_exit_code": 0, "input_desktop_unchanged": true })))?;
    let path = registry.path.clone(); assert_eq!(registry.isolated.get_value::<String, _>("Owner")?, directory.0.to_str().ok_or("専用領域を読めません")?); registry.cleanup()?;
    assert!(winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(path).is_err());
    duplicate_registry.cleanup()?; drop(server); assert!(desktop.windows().is_empty()); drop(desktop);
    let duplicate_cleanup = native_startup_remove_fixture(duplicate)?; let primary_cleanup = native_startup_remove_fixture(directory)?;
    native_startup_record_cleanup("normal", serde_json::json!({ "primary": primary_cleanup, "duplicate": duplicate_cleanup }))?; Ok(())
}

#[test]
fn native_startup_run_reports_locked_cleanup_and_next_launch_recovers() -> CommandTestResult {
    let _lock = NATIVE_STARTUP_TEST_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let gui_lock_acquired = SystemTime::now().duration_since(UNIX_EPOCH).ok().map(|time| time.as_nanos()); native_startup_single_instance_available();
    let input = native_startup_input_desktop(); let mut directory = NativeStartupOwnedFixture::new(TestDir::new("native-startup-locked"), true, gui_lock_acquired); let executable = native_startup_compile(&directory)?; native_startup_record("locked", &executable, None)?;
    let desktop = NativeStartupDesktop::new(&directory.0); let registry = NativeStartupRegistry::new(&directory.0)?; directory.record_registry(&registry);
    let (shared, marked, unmarked) = native_startup_fixture(&directory)?; let before = native_startup_shared_contents(&shared)?; let marked_bytes = std::fs::read(marked.join("db/stargazer.db"))?;
    let preserved = std::fs::read(unmarked.join("db/stargazer.db"))?; let lock = OpenOptions::new().read(true).share_mode(0).open(marked.join(IN_PROGRESS_SESSION_MARKER))?;
    // Windowsのdirectory移動ではこの排他fileがERROR_ACCESS_DENIEDになる。通知から原因を逆算しない。
    let fault = std::fs::rename(&marked, marked.with_extension("owned-preflight")).expect_err("排他lock中の移動が成功しました");
    assert_eq!(fault.raw_os_error(), Some(5)); assert!(marked.join(IN_PROGRESS_SESSION_MARKER).is_file());
    let error = format!("前回終了時の作業セッションを完全に削除できませんでした。新しい作業を開始できない場合は、アプリを終了してから再度起動してください。\nStartupOwned / 20261008010000: 操作中セッションを破棄対象へ移動できませんでした: {fault}");
    let server = NativeStartupServer::new(&directory)?; let child = NativeStartupProcess::start(&executable, &directory.0, &desktop, &registry);
    directory.record_child(&child)?;
    let report = server.report(&child, "locked", Some(&error))?; assert!(marked.join(IN_PROGRESS_SESSION_MARKER).is_file()); assert_eq!(std::fs::read(marked.join("db/stargazer.db"))?, marked_bytes);
    let locked_observation = child.observed_started();
    assert_eq!(native_startup_shared_contents(&shared)?, before); assert_eq!(std::fs::read(unmarked.join("db/stargazer.db"))?, preserved); native_startup_verify_profile(&directory.0)?;
    child.close(&desktop); drop(child); drop(lock); native_startup_single_instance_available();
    std::fs::remove_file(directory.0.join("startup.child.log"))?; std::fs::remove_file(directory.0.join("startup.profile.txt"))?;
    let child = NativeStartupProcess::start(&executable, &directory.0, &desktop, &registry); directory.record_child(&child)?; let retry = server.report(&child, "retry", None)?;
    let retry_observation = child.observed_started();
    assert!(!marked.exists()); assert_eq!(native_startup_shared_contents(&shared)?, before); assert_eq!(std::fs::read(unmarked.join("db/stargazer.db"))?, preserved);
    native_startup_verify_profile(&directory.0)?; child.close(&desktop); drop(child); assert_eq!(native_startup_input_desktop(), input); native_startup_single_instance_available();
    native_startup_record("locked", &executable, Some(serde_json::json!({ "browser": report, "retry": retry, "startup_observations": [locked_observation, retry_observation], "actual_run": true, "exact_cleanup_notification": true,
        "failure_preserved_original_session": true, "shared_rows_preserved": true, "unmarked_db_bytes_preserved": true, "retry_removed_only_marked_session": true, "main_exit_codes": [0, 0], "input_desktop_unchanged": true })))?;
    registry.cleanup()?; drop(server); assert!(desktop.windows().is_empty()); drop(desktop);
    let cleanup = native_startup_remove_fixture(directory)?; native_startup_record_cleanup("locked", cleanup)?; Ok(())
}
