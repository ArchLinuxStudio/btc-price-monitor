//! Read-only NVML sampling. No driver service, executable or management API is started.

use super::GpuReading;

pub struct GpuSampler {
    #[cfg(any(windows, target_os = "linux"))]
    nvml: Option<nvml::Nvml>,
}

impl GpuSampler {
    pub fn new() -> Self {
        Self {
            #[cfg(any(windows, target_os = "linux"))]
            nvml: nvml::Nvml::new(),
        }
    }

    /// Return utilization, temperature and RPM from the same busiest readable NVIDIA GPU.
    /// Missing NVML, unsupported sensors and driver failures remain unavailable.
    pub fn sample(&mut self) -> GpuReading {
        #[cfg(any(windows, target_os = "linux"))]
        {
            self.nvml
                .as_ref()
                .map(nvml::Nvml::sample)
                .unwrap_or_default()
        }
        #[cfg(not(any(windows, target_os = "linux")))]
        {
            GpuReading::default()
        }
    }
}

#[cfg(any(windows, target_os = "linux", test))]
pub(super) fn select_gpu(readings: impl IntoIterator<Item = GpuReading>) -> GpuReading {
    readings
        .into_iter()
        .fold(GpuReading::default(), |best, current| {
            let replace = match (best.usage, current.usage) {
                (Some(previous), Some(usage)) => usage > previous,
                (None, Some(_)) => true,
                (None, None) => {
                    best.temperature.is_none()
                        && (current.temperature.is_some() || best.fan_rpm.is_none())
                }
                (Some(_), None) => false,
            };
            if replace {
                current
            } else {
                best
            }
        })
}

#[cfg(any(windows, target_os = "linux", test))]
fn usage_percent(value: u32) -> Option<f64> {
    (value <= 100).then_some(f64::from(value))
}

#[cfg(any(windows, target_os = "linux", test))]
fn temperature_c(value: u32) -> Option<f64> {
    (value <= 200).then_some(f64::from(value))
}

#[cfg(any(windows, target_os = "linux"))]
mod nvml {
    use std::ffi::{c_int, c_uint, c_void};

    use libloading::Library;

    use super::super::fan_rpm;
    use super::{select_gpu, temperature_c, usage_percent, GpuReading};

    type Device = *mut c_void;
    type Init = unsafe extern "C" fn() -> c_int;
    type Shutdown = unsafe extern "C" fn() -> c_int;
    type DeviceCount = unsafe extern "C" fn(*mut c_uint) -> c_int;
    type DeviceByIndex = unsafe extern "C" fn(c_uint, *mut Device) -> c_int;
    type GetUtilization = unsafe extern "C" fn(Device, *mut Utilization) -> c_int;
    type GetTemperature = unsafe extern "C" fn(Device, c_int, *mut c_uint) -> c_int;
    type GetNumFans = unsafe extern "C" fn(Device, *mut c_uint) -> c_int;
    type GetFanSpeedRpm = unsafe extern "C" fn(Device, *mut FanSpeedInfo) -> c_int;

    const SUCCESS: c_int = 0;
    const TEMPERATURE_GPU: c_int = 0;

    // NVML's nvmlUtilization_t contains exactly two unsigned-int percentages.
    #[repr(C)]
    #[derive(Default)]
    struct Utilization {
        gpu: c_uint,
        memory: c_uint,
    }

    // nvmlFanSpeedInfo_v1_t and NVML_STRUCT_VERSION(FanSpeedInfo, 1).
    // nvmlDeviceGetFanSpeed[_v2] returns a percentage, never use it for RPM.
    #[repr(C)]
    struct FanSpeedInfo {
        version: c_uint,
        fan: c_uint,
        speed: c_uint,
    }

    fn highest_rpm(
        count: c_uint,
        mut query: impl FnMut(&mut FanSpeedInfo) -> c_int,
    ) -> Option<f64> {
        // Bound work even if a broken driver returns a sentinel as the count.
        if count > 32 {
            return None;
        }
        (0..count)
            .filter_map(|fan| {
                let mut info = FanSpeedInfo {
                    version: (1 << 24) | std::mem::size_of::<FanSpeedInfo>() as c_uint,
                    fan,
                    speed: c_uint::MAX,
                };
                if query(&mut info) == SUCCESS {
                    fan_rpm(f64::from(info.speed))
                } else {
                    None
                }
            })
            .reduce(f64::max)
    }

    pub(super) struct Nvml {
        // The library outlives all copied function pointers and the shutdown call.
        _library: Library,
        shutdown: Shutdown,
        device_count: DeviceCount,
        device_by_index: DeviceByIndex,
        utilization: GetUtilization,
        temperature: GetTemperature,
        fans: Option<(GetNumFans, GetFanSpeedRpm)>,
    }

    impl Nvml {
        pub(super) fn new() -> Option<Self> {
            let library = load_library()?;
            // SAFETY: These signatures and C layouts match NVIDIA's public NVML
            // header. Symbols are copied only while their owning library is retained.
            let (init, shutdown, device_count, device_by_index, utilization, temperature) = unsafe {
                (
                    *library.get::<Init>(b"nvmlInit_v2\0").ok()?,
                    *library.get::<Shutdown>(b"nvmlShutdown\0").ok()?,
                    *library
                        .get::<DeviceCount>(b"nvmlDeviceGetCount_v2\0")
                        .ok()?,
                    *library
                        .get::<DeviceByIndex>(b"nvmlDeviceGetHandleByIndex_v2\0")
                        .ok()?,
                    *library
                        .get::<GetUtilization>(b"nvmlDeviceGetUtilizationRates\0")
                        .ok()?,
                    *library
                        .get::<GetTemperature>(b"nvmlDeviceGetTemperature\0")
                        .ok()?,
                )
            };
            // SAFETY: Same library lifetime and C ABI as above. Older drivers
            // may lack either export and must retain the other GPU readings.
            let fans = unsafe {
                library
                    .get::<GetNumFans>(b"nvmlDeviceGetNumFans\0")
                    .ok()
                    .zip(
                        library
                            .get::<GetFanSpeedRpm>(b"nvmlDeviceGetFanSpeedRPM\0")
                            .ok(),
                    )
                    .map(|(count, speed)| (*count, *speed))
            };
            // SAFETY: Resolved initialization takes no parameters. No query is made
            // unless NVML confirms successful initialization of this session.
            if unsafe { init() } != SUCCESS {
                return None;
            }
            Some(Self {
                _library: library,
                shutdown,
                device_count,
                device_by_index,
                utilization,
                temperature,
                fans,
            })
        }

        pub(super) fn sample(&self) -> GpuReading {
            let mut count = 0;
            // SAFETY: The output points to initialized writable storage and the
            // live NVML session owns every handle used below for this one sample.
            if unsafe { (self.device_count)(&mut count) } != SUCCESS {
                return GpuReading::default();
            }
            select_gpu((0..count).filter_map(|index| {
                let mut device = std::ptr::null_mut();
                // SAFETY: The function initializes the device output. Failed or null
                // handles are never passed to subsequent sensor queries.
                if unsafe { (self.device_by_index)(index, &mut device) } != SUCCESS
                    || device.is_null()
                {
                    return None;
                }
                let mut utilization = Utilization::default();
                let mut temperature = 0;
                // SAFETY: Both calls use the same valid device handle and correctly
                // sized writable output buffers. Return status guards every value.
                let usage = if unsafe { (self.utilization)(device, &mut utilization) } == SUCCESS {
                    usage_percent(utilization.gpu)
                } else {
                    None
                };
                let temperature =
                    if unsafe { (self.temperature)(device, TEMPERATURE_GPU, &mut temperature) }
                        == SUCCESS
                    {
                        temperature_c(temperature)
                    } else {
                        None
                    };
                let fan_rpm = self.fans.and_then(|(get_count, get_speed)| {
                    let mut count = 0;
                    // SAFETY: Same live device handle. The count and each
                    // versioned fan struct are writable for the entire call.
                    if unsafe { get_count(device, &mut count) } != SUCCESS {
                        return None;
                    }
                    highest_rpm(count, |info| unsafe { get_speed(device, info) })
                });
                Some(GpuReading {
                    usage,
                    temperature,
                    fan_rpm,
                })
            }))
        }
    }

    #[test]
    fn fan_queries_use_v1_rpm_and_ignore_failures_without_losing_zero() {
        let query = |info: &mut FanSpeedInfo| {
            assert_eq!(info.version, 0x0100_000c);
            info.speed = [0, 2400, u32::MAX, 950, 800][info.fan as usize];
            if info.fan == 1 {
                3
            } else {
                SUCCESS
            }
        };
        assert_eq!(highest_rpm(0, query), None);
        assert_eq!(highest_rpm(c_uint::MAX, query), None);
        assert_eq!(highest_rpm(3, query), Some(0.0));
        assert_eq!(highest_rpm(5, query), Some(950.0));
        assert_eq!(highest_rpm(1, |_| 3), None);
        assert_eq!(highest_rpm(1, |_| SUCCESS), None);
    }

    impl Drop for Nvml {
        fn drop(&mut self) {
            // SAFETY: A successfully initialized session is shut down exactly once,
            // before Rust drops the library containing this function.
            unsafe { (self.shutdown)() };
        }
    }

    #[cfg(windows)]
    fn load_library() -> Option<Library> {
        use std::ffi::OsString;
        use std::os::windows::ffi::OsStringExt;
        use std::path::PathBuf;

        use libloading::os::windows::{
            Library as WindowsLibrary, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR,
            LOAD_LIBRARY_SEARCH_SYSTEM32,
        };

        #[link(name = "kernel32")]
        extern "system" {
            fn GetSystemDirectoryW(buffer: *mut u16, size: u32) -> u32;
        }

        let mut directory = [0u16; 32768];
        // SAFETY: The buffer has the supplied capacity; the Win32 API writes at
        // most that many UTF-16 units. Environment variables cannot redirect it.
        let length = unsafe { GetSystemDirectoryW(directory.as_mut_ptr(), directory.len() as u32) };
        if length == 0 || length as usize >= directory.len() {
            return None;
        }
        let path =
            PathBuf::from(OsString::from_wide(&directory[..length as usize])).join("nvml.dll");
        // SAFETY: Load only the installed system driver library. Dependency lookup
        // is restricted to its directory/System32, excluding the current directory.
        unsafe {
            WindowsLibrary::load_with_flags(
                path,
                LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32,
            )
        }
        .ok()
        .map(Library::from)
    }

    #[cfg(target_os = "linux")]
    fn load_library() -> Option<Library> {
        // SAFETY: This is NVIDIA's system-installed versioned driver library,
        // resolved using the platform's normal shared-library loader.
        unsafe { Library::new("libnvidia-ml.so.1") }.ok()
    }
}

#[cfg(test)]
mod tests {
    use super::{select_gpu, temperature_c, usage_percent, GpuReading};

    fn gpu(usage: Option<f64>, temperature: Option<f64>, fan_rpm: Option<f64>) -> GpuReading {
        GpuReading {
            usage,
            temperature,
            fan_rpm,
        }
    }

    #[test]
    fn chooses_busiest_gpu_without_borrowing_another_devices_temperature_or_rpm() {
        let idle = gpu(Some(15.0), Some(70.0), Some(2000.0));
        let busy = gpu(Some(90.0), Some(42.0), Some(0.0));
        let partial = gpu(Some(90.0), None, None);
        assert_eq!(select_gpu([idle, busy]), busy);
        assert_eq!(select_gpu([idle, partial]), partial);
        assert_eq!(select_gpu([partial, idle]), partial);
    }

    #[test]
    fn zero_usage_and_unavailable_utilization_remain_distinct() {
        assert_eq!(usage_percent(0), Some(0.0));
        assert_eq!(usage_percent(100), Some(100.0));
        assert_eq!(usage_percent(101), None);
        assert_eq!(temperature_c(u32::MAX), None);
        let fan_only = gpu(None, None, Some(500.0));
        let temp_only = gpu(None, Some(50.0), None);
        let idle = gpu(Some(0.0), Some(35.0), None);
        assert_eq!(select_gpu([temp_only, idle]), idle);
        assert_eq!(select_gpu([fan_only, temp_only]), temp_only);
        assert_eq!(select_gpu([fan_only]), fan_only);
        assert_eq!(select_gpu([]), GpuReading::default());
    }
}
