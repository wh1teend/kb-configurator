use std::{env, path::Path};

use anyhow::{Context, Result, ensure};

use crate::APP_NAME;

pub struct Login {
    #[cfg(target_os = "macos")]
    file: std::path::PathBuf,
    #[cfg(not(target_os = "macos"))]
    application: auto_launch::AutoLaunch,
}

impl Login {
    pub fn new() -> Result<Self> {
        #[cfg(target_os = "macos")]
        {
            let dirs = directories::BaseDirs::new().context("cannot locate the home directory")?;
            Ok(Self {
                file: dirs.home_dir().join("Library/LaunchAgents/io.github.wh1teend.text-slots-helper.plist"),
            })
        }
        #[cfg(not(target_os = "macos"))]
        {
            let path = env::current_exe().context("locating the helper executable")?;
            let path = executable_path(&path)?;
            let mut builder = auto_launch::AutoLaunchBuilder::new();
            #[cfg(target_os = "windows")]
            {
                builder.set_windows_enable_mode(auto_launch::WindowsEnableMode::CurrentUser);
            }
            #[cfg(target_os = "linux")]
            let path = desktop_exec(path)?;
            #[cfg(target_os = "windows")]
            let path = format!("\"{path}\"");
            let application = builder.set_app_name(APP_NAME).set_app_path(&path).build()?;
            Ok(Self { application })
        }
    }

    pub fn enabled(&self) -> Result<bool> {
        #[cfg(target_os = "macos")]
        return Ok(self.file.try_exists()?);
        #[cfg(not(target_os = "macos"))]
        Ok(self.application.is_enabled()?)
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<()> {
        #[cfg(target_os = "macos")]
        {
            use std::{fs, io::ErrorKind};

            if !enabled {
                return match fs::remove_file(&self.file) {
                    Ok(()) => Ok(()),
                    Err(err) if err.kind() == ErrorKind::NotFound => Ok(()),
                    Err(err) => Err(err.into()),
                };
            }
            let path = env::current_exe().context("locating the helper executable")?;
            let path = executable_path(&path)?;
            let escaped = path.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
            let parent = self.file.parent().context("no LaunchAgents directory")?;
            fs::create_dir_all(parent)?;
            fs::write(&self.file, format!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
                 <!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
                 <plist version=\"1.0\"><dict>\n\
                 <key>Label</key><string>io.github.wh1teend.{APP_NAME}</string>\n\
                 <key>ProgramArguments</key><array><string>{escaped}</string></array>\n\
                 <key>RunAtLoad</key><true/>\n\
                 </dict></plist>\n"
            ))?;
        }
        #[cfg(not(target_os = "macos"))]
        {
            if enabled {
                self.application.enable()?;
            } else {
                self.application.disable()?;
            }
        }
        Ok(())
    }
}

fn executable_path(path: &Path) -> Result<&str> {
    let path = path.to_str().context("login startup requires a UTF-8 executable path")?;
    ensure!(!path.chars().any(char::is_control), "login startup does not support control characters in the executable path");
    Ok(path)
}

#[cfg(target_os = "linux")]
fn desktop_exec(path: &str) -> Result<String> {
    ensure!(!path.contains('='), "XDG Autostart does not support '=' in an executable path");
    // Desktop entries decode string escapes before parsing the quoted Exec argument.
    let mut escaped = String::from("\"");
    for ch in path.chars() {
        match ch {
            '\\' => escaped.push_str("\\\\\\\\"),
            '"' | '$' | '`' => {
                escaped.push_str("\\\\");
                escaped.push(ch);
            }
            '%' => escaped.push_str("%%"),
            _ => escaped.push(ch),
        }
    }
    escaped.push('"');
    Ok(escaped)
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;

    #[test]
    fn escapes_desktop_exec_arguments() {
        assert_eq!(
            desktop_exec(r#"/home/A B/\$`"%/helper"#).unwrap(),
            r#""/home/A B/\\\\\\$\\`\\"%%/helper""#
        );
        assert!(desktop_exec("/bin/helper=bad").is_err());
    }
}
