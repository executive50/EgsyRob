'use strict';
/**
 * Thin Win32 wrapper (user32 / kernel32 / psapi) via koffi.
 * Every function degrades gracefully (returns false/null) if koffi is unavailable,
 * so the UI still runs — only window/input automation is disabled.
 */
let koffi = null, user32 = null, kernel32 = null, psapi = null, advapi32 = null;
let F = {}, POINT = null, RECT = null, JOB_BASIC_LIMITS = null, JOB_CPU_RATE = null, POWER_THROTTLING = null;
let LUID_T = null, TP_T = null, quotaPrivTried = false, quotaPrivOk = false;
let available = false;
let loadError = '';

try {
  koffi = require('koffi');
  user32 = koffi.load('user32.dll');
  kernel32 = koffi.load('kernel32.dll');
  try { psapi = koffi.load('psapi.dll'); } catch (_) { psapi = kernel32; }
  try { advapi32 = koffi.load('advapi32.dll'); } catch (_) { advapi32 = null; }

  POINT = koffi.struct('POINT', { x: 'int32', y: 'int32' });
  RECT = koffi.struct('RECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
  // Job Object limit structs (Win32 SDK: JOBOBJECT_BASIC_LIMIT_INFORMATION / CPU_RATE_CONTROL_INFORMATION)
  JOB_BASIC_LIMITS = koffi.struct('JOBOBJECT_BASIC_LIMIT_INFORMATION', {
    PerProcessUserTimeLimit: 'int64', PerJobUserTimeLimit: 'int64', LimitFlags: 'uint32',
    MinimumWorkingSetSize: 'uintptr', MaximumWorkingSetSize: 'uintptr',
    ActiveProcessLimit: 'uint32', Affinity: 'uintptr', PriorityClass: 'uint32', SchedulingClass: 'uint32',
  });
  JOB_CPU_RATE = koffi.struct('JOBOBJECT_CPU_RATE_CONTROL_INFORMATION', { ControlFlags: 'uint32', CpuRate: 'uint32' });
  POWER_THROTTLING = koffi.struct('PROCESS_POWER_THROTTLING_STATE', { Version: 'uint32', ControlMask: 'uint32', StateMask: 'uint32' });
  LUID_T = koffi.struct('LUID', { LowPart: 'uint32', HighPart: 'int32' });
  const LAA_TMP = koffi.struct('LUID_AND_ATTRIBUTES', { Luid: 'LUID', Attributes: 'uint32' });
  TP_T = koffi.struct('TOKEN_PRIVILEGES', { PrivilegeCount: 'uint32', Privileges: LAA_TMP });

  F.getForegroundWindow = user32.func('void* GetForegroundWindow()');
  F.setForegroundWindow = user32.func('bool SetForegroundWindow(void* hWnd)');
  F.bringWindowToTop = user32.func('bool BringWindowToTop(void* hWnd)');
  F.setWindowPos = user32.func('bool SetWindowPos(void* hWnd, void* hWndInsertAfter, int32 x, int32 y, int32 cx, int32 cy, uint32 uFlags)');
  F.showWindow = user32.func('bool ShowWindow(void* hWnd, int32 nCmdShow)');
  F.getWindowRect = user32.func('bool GetWindowRect(void* hWnd, RECT* lpRect)');
  F.getCursorPos = user32.func('bool GetCursorPos(POINT* lpPoint)');
  F.screenToClient = user32.func('bool ScreenToClient(void* hWnd, POINT* lpPoint)');
  F.clientToScreen = user32.func('bool ClientToScreen(void* hWnd, POINT* lpPoint)');
  F.getAsyncKeyState = user32.func('uint16 GetAsyncKeyState(int32 vKey)');
  F.keybdEvent = user32.func('void keybd_event(uint8 bVk, uint8 bScan, uint32 dwFlags, uintptr_t dwExtraInfo)');
  F.mouseEvent = user32.func('void mouse_event(uint32 dwFlags, uint32 dx, uint32 dy, uint32 dwData, uintptr_t dwExtraInfo)');
  F.postMessageW = user32.func('bool PostMessageW(void* hWnd, uint32 Msg, uintptr_t wParam, intptr_t lParam)');
  F.getWindowLongPtrW = user32.func('int64_t GetWindowLongPtrW(void* hWnd, int32 nIndex)');
  F.setWindowLongPtrW = user32.func('int64_t SetWindowLongPtrW(void* hWnd, int32 nIndex, int64_t dwNewLong)');
  F.isWindowVisible = user32.func('bool IsWindowVisible(void* hWnd)');
  F.isZoomed = user32.func('bool IsZoomed(void* hWnd)');
  F.isIconic = user32.func('bool IsIconic(void* hWnd)');
  F.isWindow = user32.func('bool IsWindow(void* hWnd)');
  F.openProcess = kernel32.func('void* OpenProcess(uint32 dwDesiredAccess, bool bInheritHandle, uint32 dwProcessId)');
  F.closeHandle = kernel32.func('bool CloseHandle(void* hObject)');
  F.setPriorityClass = kernel32.func('bool SetPriorityClass(void* hProcess, uint32 dwPriorityClass)');
  F.emptyWorkingSet = psapi.func('bool EmptyWorkingSet(void* hProcess)');
  F.createMutexW = kernel32.func('void* CreateMutexW(void* lpMutexAttributes, bool bInitialOwner, str16 lpName)');
  F.setWindowTextW = user32.func('bool SetWindowTextW(void* hWnd, str16 lpString)');
  F.createJobObjectW = kernel32.func('void* CreateJobObjectW(void* lpJobAttributes, str16 lpName)');
  F.assignProcessToJobObject = kernel32.func('bool AssignProcessToJobObject(void* hJob, void* hProcess)');
  F.setInformationJobObject = kernel32.func('bool SetInformationJobObject(void* hJob, int32 JobObjectInformationClass, void* lpJobObjectInformation, uint32 cbJobObjectInformationLength)');
  F.setProcessInformation = kernel32.func('bool SetProcessInformation(void* hProcess, int32 ProcessInformationClass, void* ProcessInformation, uint32 ProcessInformationSize)');
  F.getCurrentProcess = kernel32.func('void* GetCurrentProcess()');
  F.getLastErrorW = kernel32.func('uint32 GetLastError()');
  if (advapi32) {
    F.openProcessToken = advapi32.func('bool OpenProcessToken(void* ProcessHandle, uint32 DesiredAccess, void* TokenHandle)');
    F.lookupPrivilegeValueW = advapi32.func('bool LookupPrivilegeValueW(str16 lpSystemName, str16 lpName, void* lpLuid)');
    F.adjustTokenPrivileges = advapi32.func('bool AdjustTokenPrivileges(void* TokenHandle, bool DisableAllPrivileges, void* NewState, uint32 BufferLength, void* PreviousState, void* ReturnLength)');
  }

  available = true;
} catch (e) {
  loadError = String(e && e.message || e);
}

// ---- constants
const SWP_NOZORDER = 0x0004, SWP_SHOWWINDOW = 0x0040, SWP_FRAMECHANGED = 0x0020, SWP_NOMOVE = 0x0002, SWP_NOSIZE = 0x0001;
const SW_HIDE = 0, SW_SHOW = 5, SW_MINIMIZE = 6, SW_RESTORE = 9, SW_SHOWMAXIMIZED = 3;
const WM_KEYDOWN = 0x0100, WM_KEYUP = 0x0101, WM_MOUSEMOVE = 0x0200;
const WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202, WM_RBUTTONDOWN = 0x0204, WM_RBUTTONUP = 0x0205;
const MK_LBUTTON = 0x0001, MK_RBUTTON = 0x0002;
const MOUSEEVENTF_LEFTDOWN = 0x0002, MOUSEEVENTF_LEFTUP = 0x0004;
const MOUSEEVENTF_RIGHTDOWN = 0x0008, MOUSEEVENTF_RIGHTUP = 0x0010;
const KEYEVENTF_KEYUP = 0x0002;
const GWL_STYLE = -16;
const WS_BORDER = 0x00800000, WS_THICKFRAME = 0x00040000, WS_CAPTION = 0x00C00000, WS_POPUP = 0x80000000;
const PROCESS_SET_INFORMATION = 0x0200, PROCESS_QUERY_INFORMATION = 0x0400, PROCESS_SET_QUOTA = 0x0100;
const NORMAL_PRIORITY_CLASS = 0x00000020, BELOW_NORMAL_PRIORITY_CLASS = 0x00004000, IDLE_PRIORITY_CLASS = 0x00000040;

function num(hwnd) {
  if (hwnd == null) return 0;
  if (typeof hwnd === 'number') return Math.trunc(hwnd);
  try { return Number(koffi.address(hwnd)); } catch (_) { return 0; }
}

function allocStruct(type) { return koffi.alloc(type, 1); }
function decodeStruct(ptr, type) { return koffi.decode(ptr, type); }

const api = {
  available,
  loadError,
  constants: {
    SWP_NOZORDER, SWP_SHOWWINDOW, SWP_FRAMECHANGED, SW_MINIMIZE, SW_RESTORE, SW_SHOW,
    NORMAL_PRIORITY_CLASS, BELOW_NORMAL_PRIORITY_CLASS, IDLE_PRIORITY_CLASS,
  },

  getForegroundWindow() {
    if (!available) return 0;
    try { return num(F.getForegroundWindow()); } catch (_) { return 0; }
  },
  setForegroundWindow(hwnd) {
    if (!available || !hwnd) return false;
    try { F.bringWindowToTop(hwnd); return !!F.setForegroundWindow(hwnd); } catch (_) { return false; }
  },
  setWindowPos(hwnd, x, y, cx, cy, flags) {
    if (!available || !hwnd) return false;
    try { return !!F.setWindowPos(hwnd, 0, Math.round(x), Math.round(y), Math.round(cx), Math.round(cy), flags == null ? (SWP_NOZORDER | SWP_SHOWWINDOW) : flags); }
    catch (_) { return false; }
  },
  showWindow(hwnd, cmd) {
    if (!available || !hwnd) return false;
    try { F.showWindow(hwnd, cmd); return true; } catch (_) { return false; }
  },
  isZoomed(hwnd) {
    if (!available || !hwnd) return false;
    try { return !!F.isZoomed(hwnd); } catch (_) { return false; }
  },
  isIconic(hwnd) {
    if (!available || !hwnd) return false;
    try { return !!F.isIconic(hwnd); } catch (_) { return false; }
  },
  getWindowLong(hwnd, index) {
    if (!available || !hwnd) return 0;
    try { return Number(F.getWindowLongPtrW(hwnd, index)) >>> 0; } catch (_) { return 0; }
  },
  setWindowLong(hwnd, index, value) {
    if (!available || !hwnd) return false;
    try { F.setWindowLongPtrW(hwnd, index, value); return true; } catch (_) { return false; }
  },
  getWindowRect(hwnd) {
    if (!available || !hwnd) return null;
    let p = null;
    try {
      p = allocStruct(RECT);
      const ok = F.getWindowRect(hwnd, p);
      if (!ok) return null;
      const r = decodeStruct(p, RECT);
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.right - r.left, height: r.bottom - r.top, x: r.left, y: r.top };
    } catch (_) { return null; }
    finally { if (p) { try { koffi.free(p); } catch (_) {} } }
  },
  getCursorPos() {
    if (!available) return { x: 0, y: 0 };
    let p = null;
    try {
      p = allocStruct(POINT);
      F.getCursorPos(p);
      const pt = decodeStruct(p, POINT);
      return { x: pt.x, y: pt.y };
    } catch (_) { return { x: 0, y: 0 }; }
    finally { if (p) { try { koffi.free(p); } catch (_) {} } }
  },
  screenToClient(hwnd, pt) {
    if (!available || !hwnd) return { x: pt.x, y: pt.y };
    let p = null;
    try {
      p = allocStruct(POINT);
      koffi.encode(p, POINT, { x: pt.x, y: pt.y });
      F.screenToClient(hwnd, p);
      const out = decodeStruct(p, POINT);
      return { x: out.x, y: out.y };
    } catch (_) { return { x: pt.x, y: pt.y }; }
    finally { if (p) { try { koffi.free(p); } catch (_) {} } }
  },
  clientToScreen(hwnd, pt) {
    if (!available || !hwnd) return { x: pt.x, y: pt.y };
    let p = null;
    try {
      p = allocStruct(POINT);
      koffi.encode(p, POINT, { x: pt.x, y: pt.y });
      F.clientToScreen(hwnd, p);
      const out = decodeStruct(p, POINT);
      return { x: out.x, y: out.y };
    } catch (_) { return { x: pt.x, y: pt.y }; }
    finally { if (p) { try { koffi.free(p); } catch (_) {} } }
  },
  createNamedMutex(name) {
    if (!available) return null;
    try {
      const h = F.createMutexW(null, false, name);
      return h && num(h) !== 0 ? h : null;
    } catch (_) { return null; }
  },
  closeHandle(h) {
    if (!available || !h) return false;
    try { return !!F.closeHandle(h); } catch (_) { return false; }
  },
  isKeyDown(vk) {
    if (!available) return false;
    try { return (F.getAsyncKeyState(vk) & 0x8000) !== 0; } catch (_) { return false; }
  },
  keyTap(vk) { // keybd_event — works on the foreground window
    if (!available) return false;
    try { F.keybdEvent(vk, 0, 0, 0); F.keybdEvent(vk, 0, KEYEVENTF_KEYUP, 0); return true; } catch (_) { return false; }
  },
  keyDown(vk) { if (!available) return false; try { F.keybdEvent(vk, 0, 0, 0); return true; } catch (_) { return false; } },
  keyUp(vk) { if (!available) return false; try { F.keybdEvent(vk, 0, KEYEVENTF_KEYUP, 0); return true; } catch (_) { return false; } },
  mouseClick(left = true) {
    if (!available) return false;
    try {
      if (left) { F.mouseEvent(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0); F.mouseEvent(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0); }
      else { F.mouseEvent(MOUSEEVENTF_RIGHTDOWN, 0, 0, 0, 0); F.mouseEvent(MOUSEEVENTF_RIGHTUP, 0, 0, 0, 0); }
      return true;
    } catch (_) { return false; }
  },
  mouseDown(left = true) {
    if (!available) return false;
    try { F.mouseEvent(left ? MOUSEEVENTF_LEFTDOWN : MOUSEEVENTF_RIGHTDOWN, 0, 0, 0, 0); return true; } catch (_) { return false; }
  },
  mouseUp(left = true) {
    if (!available) return false;
    try { F.mouseEvent(left ? MOUSEEVENTF_LEFTUP : MOUSEEVENTF_RIGHTUP, 0, 0, 0, 0); return true; } catch (_) { return false; }
  },
  postKey(hwnd, vk, down) {
    if (!available || !hwnd) return false;
    try {
      // lParam: repeat count 1; keyup also sets previous-state + transition bits
      const lp = down ? 1 : (0xC0000001 | 0);
      return !!F.postMessageW(hwnd, down ? WM_KEYDOWN : WM_KEYUP, vk, lp);
    } catch (_) { return false; }
  },
  postMouse(hwnd, msg, cx, cy, wParam = 0) {
    if (!available || !hwnd) return false;
    try {
      const lp = ((Math.round(cy) & 0xffff) << 16) | (Math.round(cx) & 0xffff);
      return !!F.postMessageW(hwnd, msg, wParam, lp);
    } catch (_) { return false; }
  },
  postClick(hwnd, cx, cy, left = true) {
    if (left) {
      this.postMouse(hwnd, WM_LBUTTONDOWN, cx, cy, MK_LBUTTON);
      this.postMouse(hwnd, WM_LBUTTONUP, cx, cy, 0);
    } else {
      this.postMouse(hwnd, WM_RBUTTONDOWN, cx, cy, MK_RBUTTON);
      this.postMouse(hwnd, WM_RBUTTONUP, cx, cy, 0);
    }
  },
  setBordered(hwnd, bordered) {
    if (!available || !hwnd) return false;
    try {
      const cur = Number(F.getWindowLongPtrW(hwnd, GWL_STYLE)) >>> 0;
      let style;
      if (bordered) style = ((cur | WS_CAPTION | WS_THICKFRAME | WS_BORDER) & ~WS_POPUP) >>> 0;
      else style = ((cur & ~(WS_CAPTION | WS_THICKFRAME | WS_BORDER)) | WS_POPUP) >>> 0;
      F.setWindowLongPtrW(hwnd, GWL_STYLE, style);
      F.setWindowPos(hwnd, 0, 0, 0, 0, 0, SWP_FRAMECHANGED | SWP_NOZORDER | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
      return true;
    } catch (_) { return false; }
  },
  withProcess(pid, access, fn) {
    if (!available || !pid) return false;
    let h = null;
    try {
      h = F.openProcess(access, false, pid);
      if (!h || num(h) === 0) return false;
      return !!fn(h);
    } catch (_) { return false; }
    finally { if (h) { try { F.closeHandle(h); } catch (_) {} } }
  },
  setPriority(pid, cls) {
    return this.withProcess(pid, PROCESS_SET_INFORMATION | PROCESS_QUERY_INFORMATION, (h) => F.setPriorityClass(h, cls));
  },
  emptyWorkingSet(pid) {
    // EmptyWorkingSet requires PROCESS_SET_QUOTA in addition to query/set-information.
    return this.withProcess(pid, PROCESS_SET_QUOTA | PROCESS_SET_INFORMATION | PROCESS_QUERY_INFORMATION, (h) => F.emptyWorkingSet(h));
  },
  setWindowTitle(hwnd, title) {
    if (!available || !hwnd) return false;
    try { return !!F.setWindowTextW(hwnd, String(title || '')); } catch (_) { return false; }
  },
  // ---- Job Object hard caps (per-process RAM working-set cap + CPU rate hard cap) ----
  // Returns an opaque job handle (keep it! closing it releases the limits; it does
  // NOT kill the process because JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE is never set).
  createJobObject() {
    if (!available) return null;
    try {
      const h = F.createJobObjectW(null, null);
      return h && num(h) !== 0 ? h : null;
    } catch (_) { return null; }
  },
  assignToJobObject(jobHandle, pid) {
    if (!available || !jobHandle || !pid) return false;
    return this.withProcess(pid, PROCESS_SET_QUOTA | PROCESS_QUERY_INFORMATION, (h) => F.assignProcessToJobObject(jobHandle, h));
  },
  // Setting a job working-set limit requires SeIncreaseQuotaPrivilege to be
  // enabled in our token (present-but-disabled in a normal user token).
  // Best-effort, once: returns true if enabled (or already), false otherwise.
  enableSeIncreaseQuotaPrivilege() {
    if (quotaPrivTried) return quotaPrivOk;
    quotaPrivTried = true;
    if (!available || !F.openProcessToken || !TP_T) return false;
    let tokPtr = null, luidPtr = null, tpPtr = null;
    try {
      tokPtr = koffi.alloc('void*', 1);
      // TOKEN_ADJUST_PRIVILEGES (0x20) | TOKEN_QUERY (0x8)
      if (!F.openProcessToken(F.getCurrentProcess(), 0x0020 | 0x0008, tokPtr)) return false;
      const tok = koffi.decode(tokPtr, 'void*');
      luidPtr = koffi.alloc(LUID_T, 1);
      if (!F.lookupPrivilegeValueW(null, 'SeIncreaseQuotaPrivilege', luidPtr)) { try { F.closeHandle(tok); } catch (_) {} return false; }
      const luid = koffi.decode(luidPtr, LUID_T);
      tpPtr = koffi.alloc(TP_T, 1);
      koffi.encode(tpPtr, TP_T, { PrivilegeCount: 1, Privileges: { Luid: { LowPart: luid.LowPart, HighPart: luid.HighPart }, Attributes: 0x2 } });
      const adjOk = !!F.adjustTokenPrivileges(tok, false, tpPtr, koffi.sizeof(TP_T), null, null);
      // AdjustTokenPrivileges returns TRUE even when not all privileges were
      // assigned (GetLastError = ERROR_NOT_ALL_ASSIGNED 1300) — verify.
      const lastErr = (() => { try { return Number(F.getLastErrorW()); } catch (_) { return 0; } })();
      const ok = adjOk && lastErr === 0;
      try { F.closeHandle(tok); } catch (_) {}
      quotaPrivOk = ok;
      return ok;
    } catch (_) { return false; }
    finally {
      if (tokPtr) { try { koffi.free(tokPtr); } catch (_) {} }
      if (luidPtr) { try { koffi.free(luidPtr); } catch (_) {} }
      if (tpPtr) { try { koffi.free(tpPtr); } catch (_) {} }
    }
  },
  setJobRamCapMb(jobHandle, ramMb) {
    if (!available || !jobHandle || !JOB_BASIC_LIMITS) return false;
    this.enableSeIncreaseQuotaPrivilege();
    let p = null;
    try {
      const mb = Math.round(Number(ramMb) || 0);
      const bytes = mb > 0 ? mb * 1024 * 1024 : 0;
      p = allocStruct(JOB_BASIC_LIMITS);
      // mb>0: pasang working-set cap. mb<=0: LimitFlags=0 membersihkan cap
      // (jalur clear agar RAM-cap bisa OFF tanpa mematikan CPU-cap).
      koffi.encode(p, JOB_BASIC_LIMITS, {
        PerProcessUserTimeLimit: 0, PerJobUserTimeLimit: 0,
        LimitFlags: bytes > 0 ? 0x00000001 : 0x00000000, // JOB_OBJECT_LIMIT_WORKINGSET
        MinimumWorkingSetSize: bytes, MaximumWorkingSetSize: bytes,
        ActiveProcessLimit: 0, Affinity: 0, PriorityClass: 0, SchedulingClass: 0,
      });
      // JobObjectBasicLimitInformation = 2
      return !!F.setInformationJobObject(jobHandle, 2, p, koffi.sizeof(JOB_BASIC_LIMITS));
    } catch (_) { return false; }
    finally { if (p) { try { koffi.free(p); } catch (_) {} } }
  },
  setJobCpuHardCapPct(jobHandle, pct) {
    if (!available || !jobHandle || !JOB_CPU_RATE) return false;
    let p = null;
    try {
      const pPct = Math.round(Number(pct) || 0);
      // pct = persen dari total kapasitas CPU mesin (10000 basis poin = 100%).
      const rate = pPct > 0 ? pPct * 100 : 0;
      p = allocStruct(JOB_CPU_RATE);
      // ENABLE (0x1) | HARD_CAP (0x4); pct<=0 -> ControlFlags 0 membersihkan cap.
      // JobObjectCpuRateControlInformation = 15
      koffi.encode(p, JOB_CPU_RATE, { ControlFlags: rate > 0 ? (0x1 | 0x4) : 0, CpuRate: rate });
      return !!F.setInformationJobObject(jobHandle, 15, p, koffi.sizeof(JOB_CPU_RATE));
    } catch (_) { return false; }
    finally { if (p) { try { koffi.free(p); } catch (_) {} } }
  },
  // ---- EcoQoS: tag process as efficiency-mode via ProcessPowerThrottling (class 4) ----
  setEcoQoS(pid, on) {
    if (!available || !pid || !POWER_THROTTLING) return false;
    return this.withProcess(pid, PROCESS_SET_INFORMATION | PROCESS_QUERY_INFORMATION, (h) => {
      let p = null;
      try {
        p = allocStruct(POWER_THROTTLING);
        // EXECUTION_SPEED = 0x1; Version 1. ControlMask=1 takes control; StateMask 1=on, 0=off.
        koffi.encode(p, POWER_THROTTLING, { Version: 1, ControlMask: 0x1, StateMask: on ? 0x1 : 0x0 });
        return !!F.setProcessInformation(h, 4, p, koffi.sizeof(POWER_THROTTLING));
      } catch (_) { return false; }
      finally { if (p) { try { koffi.free(p); } catch (_) {} } }
    });
  },
};

module.exports = api;
