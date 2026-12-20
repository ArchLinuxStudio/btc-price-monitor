//! Linux hwmon exposes tachometers as fanN_input in RPM. Channel numbers on a
//! motherboard have no standard meaning, so a CPU fan requires a driver label.
//! https://docs.kernel.org/hwmon/sysfs-interface.html

use std::{fs, path::Path};

use super::{fan_label, fan_rpm, temperature, GpuReading};

pub(super) fn sample(root: &Path) -> (Option<f64>, GpuReading) {
    let mut cpu = None;
    let mut gpu = GpuReading::default();
    let Ok(devices) = fs::read_dir(root) else {
        return (cpu, gpu);
    };
    for device in devices.flatten() {
        let path = device.path();
        let Ok(name) = fs::read_to_string(path.join("name")) else {
            continue;
        };
        let name = name.trim();
        let graphics = matches!(name, "amdgpu" | "nouveau" | "i915" | "xe");
        let Some(rpm) = fastest_fan(&path, graphics) else {
            continue;
        };
        if !graphics {
            if Some(rpm) > cpu {
                cpu = Some(rpm);
            }
            continue;
        }

        // Choose the warmest adapter reporting RPM, breaking ties by fan speed.
        // A missing temperature stays missing even if another card reports one.
        let core = gpu_temperature(&path, name);
        if (core, Some(rpm)) > (gpu.temperature, gpu.fan_rpm) {
            gpu = GpuReading {
                usage: None,
                temperature: core,
                fan_rpm: Some(rpm),
            };
        }
    }
    (cpu, gpu)
}

fn gpu_temperature(path: &Path, driver: &str) -> Option<f64> {
    // Xe reserves temp1 for card-level data and labels the GPU package "pkg".
    let channel = if driver == "xe" { "temp2" } else { "temp1" };
    match fs::read_to_string(path.join(format!("{channel}_label"))) {
        Ok(label) if matches!(label.trim(), "edge" | "pkg" | "GPU" | "GPU Core") => {}
        Err(err) if driver != "xe" && err.kind() == std::io::ErrorKind::NotFound => {}
        _ => return None,
    }
    temperature(input(path, channel)? / 1000.0)
}

fn fastest_fan(path: &Path, graphics: bool) -> Option<f64> {
    fs::read_dir(path)
        .ok()?
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name();
            let channel = name.to_str()?.strip_suffix("_input")?;
            let index = channel.strip_prefix("fan")?.parse::<u32>().ok()?;
            if index == 0 {
                return None;
            }
            match fs::read_to_string(path.join(format!("{channel}_label"))) {
                Ok(label) if fan_label(&label, graphics) => {}
                Err(err) if graphics && err.kind() == std::io::ErrorKind::NotFound => {}
                _ => return None,
            }
            input(path, channel).and_then(fan_rpm)
        })
        .max_by(f64::total_cmp)
}

fn input(path: &Path, channel: &str) -> Option<f64> {
    for (attribute, expected) in [("fault", "0"), ("enable", "1")] {
        match fs::read_to_string(path.join(format!("{channel}_{attribute}"))) {
            Ok(value) if value.trim() == expected => {}
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            _ => return None,
        }
    }
    let raw = fs::read_to_string(path.join(format!("{channel}_input"))).ok()?;
    raw.trim().parse::<i32>().ok().map(f64::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_explicit_cpu_fans_count_and_stale_or_faulty_readings_disappear() {
        let root = fixture("cpu");
        let board = root.join("hwmon0");
        assert_eq!(sample(&root), (None, GpuReading::default()));
        write_device(
            &board,
            &[
                ("name", "nct6798"),
                ("fan1_input", "5500"),
                ("fan2_label", "CPU_PUMP"),
                ("fan2_input", "3000"),
                ("fan3_label", "CPU_FAN\n"),
                ("fan3_input", "0\n"),
                ("fan3_target", "2400"),
                ("fan4_label", "CPU Fan #2"),
                ("fan4_input", "1234"),
                ("fan5_label", "Chassis Fan"),
                ("fan5_input", "2000"),
                ("fan6_label", "GPU Fan"),
                ("fan6_input", "3200"),
            ],
        );
        assert_eq!(sample(&root), (Some(1234.0), GpuReading::default()));
        fs::write(board.join("fan4_fault"), "1").unwrap();
        assert_eq!(sample(&root).0, Some(0.0));
        fs::write(board.join("fan3_enable"), "0").unwrap();
        assert_eq!(sample(&root).0, None);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn gpu_fans_share_their_device_with_core_temperature() {
        let root = fixture("gpu");
        let gpu = root.join("hwmon1");
        write_device(
            &gpu,
            &[
                ("name", "amdgpu\n"),
                ("temp1_label", "edge"),
                ("temp1_input", "57000\n"),
                ("temp3_input", "88000"),
                ("fan1_input", "0"),
                ("fan2_input", "1300"),
                ("fan3_input", "65535"),
                ("pwm1", "255"),
            ],
        );
        write_device(
            &root.join("hwmon2"),
            &[
                ("name", "xe"),
                ("temp2_label", "pkg"),
                ("temp2_input", "44000"),
                ("fan1_input", "2550"),
            ],
        );
        assert_eq!(
            sample(&root).1,
            GpuReading {
                usage: None,
                temperature: Some(57.0),
                fan_rpm: Some(1300.0),
            }
        );
        fs::write(gpu.join("fan2_input"), "invalid").unwrap();
        assert_eq!(sample(&root).1.fan_rpm, Some(0.0));
        fs::remove_file(gpu.join("fan1_input")).unwrap();
        assert_eq!(sample(&root).1.temperature, Some(44.0));
        assert_eq!(sample(&root).1.fan_rpm, Some(2550.0));
        fs::write(root.join("hwmon2/temp2_label"), "vram").unwrap();
        assert_eq!(sample(&root).1.temperature, None);
        assert_eq!(sample(&root).1.fan_rpm, Some(2550.0));
        fs::remove_dir_all(root).unwrap();
    }

    fn fixture(name: &str) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!(
            "crypto-top-hwmon-{name}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&root).unwrap();
        root
    }

    fn write_device(path: &Path, files: &[(&str, &str)]) {
        fs::create_dir(path).unwrap();
        for (name, contents) in files {
            fs::write(path.join(name), contents).unwrap();
        }
    }
}
