use serde::Serialize;
use std::collections::BTreeMap;

/// Information about a single installed system font family.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontFamilyInfo {
    /// CSS `font-family` identifier.
    pub family: String,
    /// Localized or user-friendly display name (falls back to `family`).
    pub display_name: String,
    /// Whether this font family is detected as monospace via OS font traits/metadata.
    pub monospace: bool,
    /// Number of faces/weights registered in this family.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weights: Option<usize>,
}

/// Structured error payload for shell commands.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellError {
    pub code: String,
    pub message: String,
}

/// Structured response for `shell_list_fonts`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellListFontsResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fonts: Option<Vec<FontFamilyInfo>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<ShellError>,
}

impl ShellListFontsResponse {
    pub fn success(fonts: Vec<FontFamilyInfo>) -> Self {
        Self {
            ok: true,
            fonts: Some(fonts),
            error: None,
        }
    }

    pub fn failure(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            ok: false,
            fonts: None,
            error: Some(ShellError {
                code: code.into(),
                message: message.into(),
            }),
        }
    }
}

struct FamilyAccumulator {
    family: String,
    display_name: String,
    monospace: bool,
    weights: usize,
}

fn finalize_families(map: BTreeMap<String, FamilyAccumulator>) -> Vec<FontFamilyInfo> {
    let mut fonts: Vec<FontFamilyInfo> = map
        .into_values()
        .map(|acc| FontFamilyInfo {
            family: acc.family,
            display_name: acc.display_name,
            monospace: acc.monospace,
            weights: if acc.weights > 0 {
                Some(acc.weights)
            } else {
                None
            },
        })
        .collect();

    fonts.sort_by(|a, b| {
        a.family
            .to_lowercase()
            .cmp(&b.family.to_lowercase())
            .then_with(|| a.family.cmp(&b.family))
    });

    fonts
}

/// Enumerate locally installed system font families without network access or panicking.
pub fn list_installed_fonts() -> ShellListFontsResponse {
    match std::panic::catch_unwind(enumerate_system_fonts) {
        Ok(Ok(fonts)) => ShellListFontsResponse::success(fonts),
        Ok(Err(message)) => ShellListFontsResponse::failure("FONT_ENUMERATION_FAILED", message),
        Err(_) => ShellListFontsResponse::failure(
            "FONT_ENUMERATION_PANIC",
            "读取本机已安装字体时发生内部异常",
        ),
    }
}

#[cfg(target_os = "macos")]
fn enumerate_system_fonts() -> Result<Vec<FontFamilyInfo>, String> {
    use objc2_core_foundation::{CFArray, CFDictionary, CFNumber, CFString, CFType};
    use objc2_core_text::{
        kCTFontFamilyNameAttribute, kCTFontSymbolicTrait, kCTFontTraitsAttribute,
        CTFontCollection, CTFontDescriptor, CTFontSymbolicTraits,
    };
    use std::ptr;

    unsafe {
        let collection = CTFontCollection::from_available_fonts(None);
        let Some(descriptors_raw) = collection.matching_font_descriptors() else {
            return Ok(Vec::new());
        };

        let descriptors: &CFArray<CTFontDescriptor> = descriptors_raw.cast_unchecked();
        let mut families: BTreeMap<String, FamilyAccumulator> = BTreeMap::new();

        for descriptor in descriptors.iter() {

            let Some(family_attr) = descriptor.attribute(kCTFontFamilyNameAttribute) else {
                continue;
            };
            let Ok(family_cf) = family_attr.downcast::<CFString>() else {
                continue;
            };
            let family = family_cf.to_string();
            let trimmed_family = family.trim();
            // Skip macOS private internal system UI fonts (prefixed with '.')
            if trimmed_family.is_empty() || trimmed_family.starts_with('.') {
                continue;
            }

            let display_name = descriptor
                .localized_attribute(kCTFontFamilyNameAttribute, ptr::null_mut())
                .and_then(|attr| attr.downcast::<CFString>().ok())
                .map(|s| s.to_string())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty() && !s.starts_with('.'))
                .unwrap_or_else(|| trimmed_family.to_string());

            let mut is_monospace = false;
            if let Some(traits_attr) = descriptor.attribute(kCTFontTraitsAttribute) {
                if let Ok(traits_dict_raw) = traits_attr.downcast::<CFDictionary>() {
                    let traits_dict: &CFDictionary<CFString, CFType> =
                        traits_dict_raw.cast_unchecked();
                    if let Some(sym_attr) = traits_dict.get(kCTFontSymbolicTrait) {
                        if let Ok(sym_num) = sym_attr.downcast::<CFNumber>() {
                            if let Some(bits) = sym_num.as_i64() {
                                let traits = CTFontSymbolicTraits(bits as u32);
                                is_monospace =
                                    traits.contains(CTFontSymbolicTraits::TraitMonoSpace);
                            }
                        }
                    }
                }
            }

            let key = trimmed_family.to_lowercase();
            families
                .entry(key)
                .and_modify(|acc| {
                    acc.weights += 1;
                    acc.monospace |= is_monospace;
                    if acc.display_name == acc.family && display_name != trimmed_family {
                        acc.display_name = display_name.clone();
                    }
                })
                .or_insert_with(|| FamilyAccumulator {
                    family: trimmed_family.to_string(),
                    display_name,
                    monospace: is_monospace,
                    weights: 1,
                });
        }

        Ok(finalize_families(families))
    }
}

#[cfg(target_os = "linux")]
fn enumerate_system_fonts() -> Result<Vec<FontFamilyInfo>, String> {
    use std::process::Command;

    let output = Command::new("fc-list")
        .args(["--format=%{family[0]}\t%{spacing}\n"])
        .output()
        .map_err(|err| format!("调用 fontconfig (fc-list) 失败: {err}"))?;

    if !output.status.success() {
        return Err("fontconfig (fc-list) 返回非零退出码".to_string());
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut families: BTreeMap<String, FamilyAccumulator> = BTreeMap::new();

    for line in stdout.lines() {
        let mut parts = line.split('\t');
        let Some(raw_family) = parts.next() else {
            continue;
        };
        let family = raw_family.trim();
        if family.is_empty() || family.starts_with('.') {
            continue;
        }
        let spacing = parts
            .next()
            .and_then(|s| s.trim().parse::<i32>().ok())
            .unwrap_or(0);
        // fontconfig spacing: 100 = mono, 110 = charcell
        let is_monospace = spacing >= 100;

        let key = family.to_lowercase();
        families
            .entry(key)
            .and_modify(|acc| {
                acc.weights += 1;
                acc.monospace |= is_monospace;
            })
            .or_insert_with(|| FamilyAccumulator {
                family: family.to_string(),
                display_name: family.to_string(),
                monospace: is_monospace,
                weights: 1,
            });
    }

    Ok(finalize_families(families))
}

#[cfg(target_os = "windows")]
fn enumerate_system_fonts() -> Result<Vec<FontFamilyInfo>, String> {
    use std::process::Command;

    let script = concat!(
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ",
        "Add-Type -AssemblyName System.Drawing; ",
        "$fc = New-Object System.Drawing.Text.InstalledFontCollection; ",
        "foreach ($f in $fc.Families) { ",
        "  $mono = 0; ",
        "  try { ",
        "    $bmp = New-Object System.Drawing.Bitmap(1, 1); ",
        "    $g = [System.Drawing.Graphics]::FromImage($bmp); ",
        "    $font = New-Object System.Drawing.Font($f.Name, 12); ",
        "    $w1 = $g.MeasureString('iiii', $font).Width; ",
        "    $w2 = $g.MeasureString('WWWW', $font).Width; ",
        "    if ([Math]::Abs($w1 - $w2) -lt 0.5) { $mono = 1 }; ",
        "    $font.Dispose(); $g.Dispose(); $bmp.Dispose(); ",
        "  } catch {}; ",
        "  Write-Output ($f.Name + \"`t\" + $mono) ",
        "}"
    );

    let output = Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .output()
        .map_err(|err| format!("读取 Windows 系统字体失败: {err}"))?;

    if !output.status.success() {
        return Err("枚举 Windows 系统字体命令执行失败".to_string());
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut families: BTreeMap<String, FamilyAccumulator> = BTreeMap::new();

    for line in stdout.lines() {
        let mut parts = line.split('\t');
        let Some(raw_family) = parts.next() else {
            continue;
        };
        let family = raw_family.trim();
        if family.is_empty() || family.starts_with('@') {
            continue;
        }
        let is_monospace = parts.next().map(|s| s.trim() == "1").unwrap_or(false);
        let key = family.to_lowercase();
        families.entry(key).or_insert_with(|| FamilyAccumulator {
            family: family.to_string(),
            display_name: family.to_string(),
            monospace: is_monospace,
            weights: 1,
        });
    }

    Ok(finalize_families(families))
}

#[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
fn enumerate_system_fonts() -> Result<Vec<FontFamilyInfo>, String> {
    Err("当前操作系统暂不支持系统字体枚举".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    use std::time::Instant;

    #[test]
    fn lists_installed_system_fonts_uniquely_and_quickly() {
        let started = Instant::now();
        let resp = list_installed_fonts();
        let elapsed = started.elapsed();

        assert!(resp.ok, "expected ok=true, got error: {:?}", resp.error);
        let fonts = resp.fonts.expect("expected fonts list");
        assert!(!fonts.is_empty(), "expected non-empty system font list");

        // Verify unique families and no hidden dot-prefixed families
        let mut seen = HashSet::new();
        for font in &fonts {
            assert!(!font.family.is_empty());
            assert!(!font.display_name.is_empty());
            assert!(!font.family.starts_with('.'));
            assert!(
                seen.insert(font.family.to_lowercase()),
                "duplicate family found: {}",
                font.family
            );
        }

        // Verify sorted case-insensitively
        for window in fonts.windows(2) {
            let a = window[0].family.to_lowercase();
            let b = window[1].family.to_lowercase();
            assert!(a <= b, "fonts not sorted: {} > {}", window[0].family, window[1].family);
        }

        // Verify monospace detection finds at least one monospace font on macOS/desktop
        assert!(
            fonts.iter().any(|f| f.monospace),
            "expected at least one monospace font"
        );

        // NFR: <= 500ms
        assert!(
            elapsed.as_millis() <= 500,
            "font enumeration took {}ms, exceeding 500ms NFR",
            elapsed.as_millis()
        );
    }
}
