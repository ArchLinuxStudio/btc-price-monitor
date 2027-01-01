//! Narrow NVAPI DRS adapter. Only the Vulkan/OpenGL present method is addressable.
//! ABI and function IDs: NVIDIA/nvapi nvapi.h, NvApiDriverSettings.h, nvapi_interface.h.
use std::{ffi::c_void, mem::size_of, ptr::null_mut};

use libloading::os::windows::{Library, LOAD_LIBRARY_SEARCH_SYSTEM32};

use super::{Driver, Mode, Profile};

const PRESENT: u32 = 0x20d690f8;
const SETTING_NOT_FOUND: i32 = -160;
const EXE_NOT_FOUND: i32 = -166;
const UNAVAILABLE: &str = "未检测到兼容的 NVIDIA 驱动。原有置顶功能不受影响。";
const UNSUPPORTED: &str = "此驱动不支持 Vulkan/OpenGL 呈现方式。";
const INVALID: &str = "无法安全确认此游戏的独立配置，已禁止更改。";
type Handle = *mut c_void;
type Text = [u16; 2048];

#[repr(C)]
struct App {
    version: u32,
    predefined: u32,
    exe: Text,
    friendly: Text,
    launcher: Text,
}

#[repr(C)]
struct ProfileInfo {
    version: u32,
    name: Text,
    gpu: u32,
    predefined: u32,
    apps: u32,
    settings: u32,
}

// NVDRS_SETTING_V1 is packed to 4 bytes. The largest union member is
// NVDRS_BINARY_SETTING (u32 size + 4096 bytes). We only use the DWORD field.
#[repr(C)]
struct Setting {
    version: u32,
    name: Text,
    id: u32,
    kind: u32,
    location: u32,
    predefined: u32,
    predefined_valid: u32,
    default_value: [u32; 1025],
    value: [u32; 1025],
}

macro_rules! v1 {
    ($ty:ty, $size:literal) => {
        const _: () = assert!(size_of::<$ty>() == $size);
        impl $ty {
            fn new() -> Self {
                // SAFETY: these V1 structures contain only unsigned integers.
                let mut data: Self = unsafe { std::mem::zeroed() };
                data.version = 0x10000 | $size;
                data
            }
        }
    };
}
v1!(App, 12296);
v1!(ProfileInfo, 4116);
v1!(Setting, 12320);

fn string(text: &Text) -> Result<String, String> {
    let end = text.iter().position(|&c| c == 0).ok_or(INVALID)?;
    String::from_utf16(&text[..end]).map_err(|_| INVALID.into())
}

fn check(status: i32) -> Result<(), String> {
    match status {
        0 => Ok(()),
        _ => Err(format!("NVIDIA 驱动操作失败（{status}）。请重新检测。")),
    }
}

// All symbols are resolved before the first call, including cleanup functions.
macro_rules! driver_api {
    ($($name:ident : $id:literal ($($arg:ty),*);)*) => {
        struct Api {
            _library: Library,
            $($name: unsafe extern "C" fn($($arg),*) -> i32,)*
        }

        impl Api {
            fn open() -> Result<Self, String> {
                type Query = unsafe extern "C" fn(u32) -> *const c_void;
                // SAFETY: restrict the driver and its dependencies to System32.
                // Each ID below is paired with the exported C ABI from nvapi.h.
                // The module stays loaded until after the final unload call.
                unsafe {
                    let library = Library::load_with_flags("nvapi64.dll", LOAD_LIBRARY_SEARCH_SYSTEM32)
                        .map_err(|_| UNAVAILABLE)?;
                    let query = *library.get::<Query>(b"nvapi_QueryInterface\0").map_err(|_| UNAVAILABLE)?;
                    $(
                        let address = query($id);
                        if address.is_null() { return Err(UNSUPPORTED.into()); }
                        let $name = std::mem::transmute::<*const c_void, unsafe extern "C" fn($($arg),*) -> i32>(address);
                    )*
                    let initializer = query(0x0150e828);
                    if initializer.is_null() { return Err(UNAVAILABLE.into()); }
                    let init = std::mem::transmute::<*const c_void, unsafe extern "C" fn() -> i32>(initializer);
                    if init() != 0 { return Err(UNAVAILABLE.into()); }
                    Ok(Self { _library: library, $($name,)* })
                }
            }
        }
    }
}

driver_api! {
    unload: 0xd22bdd7e();
    create: 0x0694d52e(*mut Handle);
    destroy: 0xdad9cff8(Handle);
    load: 0x375dbd6b(Handle);
    save: 0xfcbc7e14(Handle);
    global: 0x617bff9f(Handle, *mut Handle);
    base: 0xda8466a0(Handle, *mut Handle);
    find: 0xeee566b2(Handle, *const u16, *mut Handle, *mut App);
    info: 0x61cd6fd6(Handle, Handle, *mut ProfileInfo);
    apps: 0x7fa2173a(Handle, Handle, u32, *mut u32, *mut App);
    get: 0x73bf8338(Handle, Handle, u32, *mut Setting);
    set: 0x577dd202(Handle, Handle, *mut Setting);
    delete: 0xe4a26362(Handle, Handle, u32);
    values: 0x2ec39f90(u32, *mut u32, *mut u32);
}

impl Drop for Api {
    fn drop(&mut self) {
        // SAFETY: paired with the successful initialization in Api::open.
        unsafe {
            (self.unload)();
        }
    }
}

pub(super) struct Nvidia {
    api: Api,
    session: Handle,
    global: Handle,
    base: Handle,
}

impl Drop for Nvidia {
    fn drop(&mut self) {
        if !self.session.is_null() {
            // SAFETY: the owned DRS session is destroyed before the API unloads.
            unsafe {
                (self.api.destroy)(self.session);
            }
        }
    }
}

fn parse_setting(data: &Setting) -> Result<(Mode, Option<Mode>), String> {
    if data.id != PRESENT || data.kind != 0 || data.location > 3 {
        return Err(UNSUPPORTED.into());
    }
    let mode = match data.value[0] {
        0 => Mode::Native,
        1 => Mode::Layered,
        2 => Mode::Auto,
        _ => return Err(UNSUPPORTED.into()),
    };
    let explicit = data.location == 0 && data.predefined == 0;
    Ok((mode, explicit.then_some(mode)))
}

impl Nvidia {
    pub(super) fn open() -> Result<Self, String> {
        let api = Api::open()?;
        // NVDRS_SETTING_VALUES contains a header, a default and 100 values.
        let mut values = vec![0_u32; 3 + 101 * 1025];
        values[0] = 0x10000 | (values.len() * 4) as u32;
        let mut count = 100;
        let mut session = null_mut();
        // SAFETY: writable, four-byte-aligned output buffers of the declared size.
        unsafe {
            if (api.values)(PRESENT, &mut count, values.as_mut_ptr()) != 0
                || count != 3
                || values[2] != 0
                || values[3] != 2
                || ![0, 1, 2]
                    .iter()
                    .all(|v| (1..=3).any(|i| values[3 + i * 1025] == *v))
            {
                return Err(UNSUPPORTED.into());
            }
            check((api.create)(&mut session))?;
        }
        if session.is_null() {
            return Err(UNAVAILABLE.into());
        }
        let mut driver = Self {
            api,
            session,
            global: null_mut(),
            base: null_mut(),
        };
        // SAFETY: live session, separate handle outputs owned by this session.
        unsafe {
            check((driver.api.load)(session))?;
            check((driver.api.global)(session, &mut driver.global))?;
            check((driver.api.base)(session, &mut driver.base))?;
        }
        Ok(driver)
    }

    fn mode(&self, profile: Handle) -> Result<(Mode, Option<Mode>), String> {
        let mut setting = Setting::new();
        // SAFETY: live session profile and a versioned, writable output buffer.
        let status = unsafe { (self.api.get)(self.session, profile, PRESENT, &mut setting) };
        if status == SETTING_NOT_FOUND {
            // GetSetting searches inherited locations. The driver-reported default
            // was checked above. No user override should be created on restore.
            return Ok((Mode::Auto, None));
        }
        check(status)?;
        parse_setting(&setting)
    }

    fn lookup(&self, exe: &str) -> Result<Option<(Handle, Profile)>, String> {
        if !super::valid_exe(exe) {
            return Err(INVALID.into());
        }
        let mut key = [0_u16; 2048];
        for (dst, src) in key.iter_mut().zip(exe.encode_utf16()) {
            *dst = src;
        }
        let mut handle = null_mut();
        let mut matched = App::new();
        // SAFETY: NUL-terminated input, valid session and versioned output.
        let status =
            unsafe { (self.api.find)(self.session, key.as_ptr(), &mut handle, &mut matched) };
        if status == EXE_NOT_FOUND {
            return Ok(None);
        }
        check(status)?;
        if handle.is_null()
            || handle == self.base
            || handle == self.global
            || !string(&matched.exe)?.eq_ignore_ascii_case(exe)
        {
            return Err(INVALID.into());
        }
        let mut info = ProfileInfo::new();
        // SAFETY: profile from the same session, writable V1 output.
        unsafe {
            check((self.api.info)(self.session, handle, &mut info))?;
        }
        if !(1..=64).contains(&info.apps) {
            return Err(INVALID.into());
        }
        let mut apps = Vec::new();
        for index in 0..info.apps {
            let mut app = App::new();
            let mut count = 1;
            // SAFETY: request exactly one V1 record per call.
            unsafe {
                check((self.api.apps)(
                    self.session,
                    handle,
                    index,
                    &mut count,
                    &mut app,
                ))?;
            }
            let name = string(&app.exe)?.to_ascii_lowercase();
            if count != 1 || !super::valid_exe(&name) {
                return Err(INVALID.into());
            }
            apps.push(name);
        }
        apps.sort();
        if !apps.iter().any(|s| s.eq_ignore_ascii_case(exe)) {
            return Err(INVALID.into());
        }
        let (effective, original) = self.mode(handle)?;
        Ok(Some((
            handle,
            Profile {
                exe: exe.to_ascii_lowercase(),
                name: string(&info.name)?,
                apps,
                effective,
                original,
            },
        )))
    }
}

impl Driver for Nvidia {
    fn read(&self, exe: &str) -> Result<Option<Profile>, String> {
        self.lookup(exe)
            .map(|result| result.map(|(_, profile)| profile))
    }

    fn write(&self, expected: &Profile, value: Option<Mode>) -> Result<(), String> {
        let (handle, profile) = self.lookup(&expected.exe)?.ok_or(INVALID)?;
        if profile != *expected {
            return Err(super::CHANGED.into());
        }
        // SAFETY: lookup rejects global/base profiles. Only the single DWORD in
        // the confirmed game profile can be changed. Delete restores inheritance
        // or the NVIDIA predefined value without touching other profile settings.
        unsafe {
            if let Some(mode) = value {
                let mut data = Setting::new();
                data.id = PRESENT;
                data.value[0] = match mode {
                    Mode::Native => 0,
                    Mode::Layered => 1,
                    Mode::Auto => 2,
                };
                check((self.api.set)(self.session, handle, &mut data))?;
            } else {
                check((self.api.delete)(self.session, handle, PRESENT))?;
            }
            if self.mode(handle)?.1 != value {
                return Err("驱动未接受此设置，未保存。".into());
            }
            check((self.api.save)(self.session))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_explicit_game_override_should_be_recreated() {
        let mut data = Setting::new();
        data.id = PRESENT;
        data.value[0] = 2;
        assert_eq!(
            parse_setting(&data).unwrap(),
            (Mode::Auto, Some(Mode::Auto))
        );
        data.predefined = 1;
        assert_eq!(parse_setting(&data).unwrap().1, None);
        data.predefined = 0;
        data.location = 1;
        assert_eq!(parse_setting(&data).unwrap().1, None);
        data.value[0] = 3;
        assert!(parse_setting(&data).is_err());
    }

    #[test]
    #[ignore = "Read-only query of the installed NVIDIA driver"]
    fn inspect_installed_profile() {
        let driver = Nvidia::open().unwrap();
        let p = driver.read("projectzomboid64.exe").unwrap().unwrap();
        assert!(p.apps.contains(&"projectzomboid64.exe".to_owned()));
        assert!(driver
            .read("crypto-top-unregistered-test-97312.exe")
            .unwrap()
            .is_none());
        println!("{} {:?} {:?}", p.name, p.effective, p.apps);
    }
}
