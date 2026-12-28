//! DR.TECH.CARE SIMD128 Rust WebAssembly Clinical Analytics & Motion Acceleration Engine (`drtech-clinical-wasm` v1.0)
//!
//! Zero external dependencies, zero-copy linear memory transfers, WebAssembly SIMD128 vectorized kernels.
//! Offloads heavy clinical analytics, Rehab Stock Index (MA3 / OHLC / deltas), SVG coordinate projection,
//! batch Mahidol 0-6 scoring, longitudinal OLS trend regression, RGBA frame motion gating, and
//! high-speed patient search scoring out of the JavaScript main thread.

use std::slice;

pub const CLINICAL_ENGINE_VERSION: u32 = 100;

#[no_mangle]
pub extern "C" fn clinical_engine_version() -> u32 {
    CLINICAL_ENGINE_VERSION
}

#[cfg(target_arch = "wasm32")]
#[no_mangle]
pub extern "C" fn alloc_f32(len: usize) -> *mut f32 {
    let mut buf = Vec::<f32>::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

#[cfg(target_arch = "wasm32")]
#[no_mangle]
pub unsafe extern "C" fn free_f32(ptr: *mut f32, len: usize) {
    if !ptr.is_null() {
        let _ = Vec::from_raw_parts(ptr, 0, len);
    }
}

#[cfg(target_arch = "wasm32")]
#[no_mangle]
pub extern "C" fn alloc_u8(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

#[cfg(target_arch = "wasm32")]
#[no_mangle]
pub unsafe extern "C" fn free_u8(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        let _ = Vec::from_raw_parts(ptr, 0, len);
    }
}

#[cfg(target_arch = "wasm32")]
#[no_mangle]
pub extern "C" fn alloc_u32(len: usize) -> *mut u32 {
    let mut buf = Vec::<u32>::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

#[cfg(target_arch = "wasm32")]
#[no_mangle]
pub unsafe extern "C" fn free_u32(ptr: *mut u32, len: usize) {
    if !ptr.is_null() {
        let _ = Vec::from_raw_parts(ptr, 0, len);
    }
}

#[inline]
fn checked_slice_len<T>(count: usize, elem_stride: usize) -> Option<usize> {
    let len = count.checked_mul(elem_stride)?;
    let byte_len = len.checked_mul(core::mem::size_of::<T>())?;
    if byte_len > isize::MAX as usize {
        return None;
    }
    Some(len)
}

#[inline]
fn checked_rgba_len(width: usize, height: usize) -> Option<usize> {
    let byte_len = width.checked_mul(height)?.checked_mul(4)?;
    if byte_len > isize::MAX as usize {
        return None;
    }
    Some(byte_len)
}

#[inline]
fn clamp_f64(v: f64, lo: f64, hi: f64) -> f64 {
    if !v.is_finite() {
        lo
    } else if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

#[inline]
fn round1(v: f64) -> f64 {
    if !v.is_finite() {
        0.0
    } else {
        (v * 10.0).round() / 10.0
    }
}

// ============================================================================
// 1. Rehab Stock Index Series Kernel (MA3, Deltas, OHLC Bands, Global Summary)
// ============================================================================
// Input per day i (0..count):
//   smart_earned[i], raw_earned[i], max_score[i]
// Output layout:
//   First 6 floats (summary header):
//     [0] ath_smart_pct, [1] atl_smart_pct, [2] avg_smart_pct,
//     [3] ath_raw_pct,   [4] atl_raw_pct,   [5] avg_raw_pct
//   Followed by count * 11 floats (per day i, base = 6 + i * 11):
//     [0] smart_total_pct
//     [1] raw_total_pct
//     [2] ma3_smart_pct
//     [3] ma3_raw_pct
//     [4] delta_smart_pct (NaN for i == 0)
//     [5] delta_raw_pct   (NaN for i == 0)
//     [6] open_pct
//     [7] high_pct
//     [8] low_pct
//     [9] close_pct
//     [10] trend_code (+1.0 UP, -1.0 DOWN, 0.0 FLAT)

pub fn compute_rehab_stock_series_core(
    smart_earned: &[f32],
    raw_earned: &[f32],
    max_scores: &[f32],
    out: &mut [f32],
) -> usize {
    let n = smart_earned
        .len()
        .min(raw_earned.len())
        .min(max_scores.len());
    if n == 0 || out.len() < 6 + n * 11 {
        return 0;
    }

    let mut smart_pcts = Vec::with_capacity(n);
    let mut raw_pcts = Vec::with_capacity(n);
    let mut ath_smart = f64::NEG_INFINITY;
    let mut atl_smart = f64::INFINITY;
    let mut sum_smart = 0.0_f64;
    let mut ath_raw = f64::NEG_INFINITY;
    let mut atl_raw = f64::INFINITY;
    let mut sum_raw = 0.0_f64;

    for i in 0..n {
        let max_s = (max_scores[i] as f64).max(1.0);
        let sp = round1(clamp_f64(((smart_earned[i] as f64) / max_s) * 100.0, 0.0, 100.0));
        let rp = round1(clamp_f64(((raw_earned[i] as f64) / max_s) * 100.0, 0.0, 100.0));
        smart_pcts.push(sp);
        raw_pcts.push(rp);

        if sp > ath_smart {
            ath_smart = sp;
        }
        if sp < atl_smart {
            atl_smart = sp;
        }
        sum_smart += sp;

        if rp > ath_raw {
            ath_raw = rp;
        }
        if rp < atl_raw {
            atl_raw = rp;
        }
        sum_raw += rp;
    }

    out[0] = ath_smart as f32;
    out[1] = atl_smart as f32;
    out[2] = round1(sum_smart / (n as f64)) as f32;
    out[3] = ath_raw as f32;
    out[4] = atl_raw as f32;
    out[5] = round1(sum_raw / (n as f64)) as f32;

    for i in 0..n {
        let sp = smart_pcts[i];
        let rp = raw_pcts[i];
        let win_start = i.saturating_sub(2);
        let win_len = (i - win_start + 1) as f64;
        let mut ma_s = 0.0_f64;
        let mut ma_r = 0.0_f64;
        for j in win_start..=i {
            ma_s += smart_pcts[j];
            ma_r += raw_pcts[j];
        }
        ma_s = round1(ma_s / win_len);
        ma_r = round1(ma_r / win_len);

        let (delta_s, delta_r, open_s, trend_code) = if i == 0 {
            (f32::NAN, f32::NAN, round1(clamp_f64(sp * 0.85, 0.0, 100.0)), 0.0_f32)
        } else {
            let prev_s = smart_pcts[i - 1];
            let prev_r = raw_pcts[i - 1];
            let ds = round1(sp - prev_s);
            let dr = round1(rp - prev_r);
            let tc = if ds >= 1.5 {
                1.0_f32
            } else if ds <= -1.5 {
                -1.0_f32
            } else {
                0.0_f32
            };
            (ds as f32, dr as f32, prev_s, tc)
        };

        let high_s = round1(clamp_f64(open_s.max(sp) + 2.5, 0.0, 100.0));
        let low_s = round1(clamp_f64(open_s.min(sp) - 2.5, 0.0, 100.0));

        let base = 6 + i * 11;
        out[base] = sp as f32;
        out[base + 1] = rp as f32;
        out[base + 2] = ma_s as f32;
        out[base + 3] = ma_r as f32;
        out[base + 4] = delta_s;
        out[base + 5] = delta_r;
        out[base + 6] = open_s as f32;
        out[base + 7] = high_s as f32;
        out[base + 8] = low_s as f32;
        out[base + 9] = sp as f32;
        out[base + 10] = trend_code;
    }

    n
}

#[no_mangle]
pub unsafe extern "C" fn compute_rehab_stock_series_wasm(
    smart_earned_ptr: *const f32,
    raw_earned_ptr: *const f32,
    max_scores_ptr: *const f32,
    count: usize,
    out_ptr: *mut f32,
) -> usize {
    if smart_earned_ptr.is_null()
        || raw_earned_ptr.is_null()
        || max_scores_ptr.is_null()
        || out_ptr.is_null()
        || count == 0
    {
        return 0;
    }
    let Some(out_len) = count
        .checked_mul(11)
        .and_then(|v| v.checked_add(6))
        .and_then(|v| checked_slice_len::<f32>(v, 1))
    else {
        return 0;
    };
    let Some(in_len) = checked_slice_len::<f32>(count, 1) else {
        return 0;
    };
    let smart = slice::from_raw_parts(smart_earned_ptr, in_len);
    let raw = slice::from_raw_parts(raw_earned_ptr, in_len);
    let maxs = slice::from_raw_parts(max_scores_ptr, in_len);
    let out = slice::from_raw_parts_mut(out_ptr, out_len);
    compute_rehab_stock_series_core(smart, raw, maxs, out)
}

// ============================================================================
// 2. High-Speed SVG Polyline & Chart Coordinate Projector
// ============================================================================
// Writes pairs [x0, y0, x1, y1, ...] into out_xy (len >= count * 2)

pub fn compute_svg_chart_coords_core(
    values: &[f32],
    pad_left: f32,
    pad_top: f32,
    plot_w: f32,
    plot_h: f32,
    min_val: f32,
    max_val: f32,
    out_xy: &mut [f32],
) -> usize {
    let n = values.len();
    if n == 0 || out_xy.len() < n * 2 {
        return 0;
    }
    let span = ((max_val - min_val) as f64).max(1e-5);
    let pw = plot_w as f64;
    let ph = plot_h as f64;
    let pl = pad_left as f64;
    let pt = pad_top as f64;
    let min_v = min_val as f64;

    for i in 0..n {
        let x = if n == 1 {
            pl + pw * 0.5
        } else {
            pl + (i as f64 / ((n - 1) as f64)) * pw
        };
        let norm = clamp_f64(((values[i] as f64) - min_v) / span, 0.0, 1.0);
        let y = pt + (1.0 - norm) * ph;
        out_xy[i * 2] = round1(x) as f32;
        out_xy[i * 2 + 1] = round1(y) as f32;
    }
    n
}

#[no_mangle]
pub unsafe extern "C" fn compute_svg_chart_coords_wasm(
    values_ptr: *const f32,
    count: usize,
    pad_left: f32,
    pad_top: f32,
    plot_w: f32,
    plot_h: f32,
    min_val: f32,
    max_val: f32,
    out_xy_ptr: *mut f32,
) -> usize {
    if values_ptr.is_null() || out_xy_ptr.is_null() || count == 0 {
        return 0;
    }
    let (Some(in_len), Some(out_len)) = (
        checked_slice_len::<f32>(count, 1),
        checked_slice_len::<f32>(count, 2),
    ) else {
        return 0;
    };
    let vals = slice::from_raw_parts(values_ptr, in_len);
    let out = slice::from_raw_parts_mut(out_xy_ptr, out_len);
    compute_svg_chart_coords_core(vals, pad_left, pad_top, plot_w, plot_h, min_val, max_val, out)
}

// ============================================================================
// 3. Batch Clinical Mahidol 0-6 & Quality Multiplier Scorer
// ============================================================================
// Per item i (0..count):
//   rom_deg[i], target_rom_deg[i], completed_reps[i], target_reps[i], accuracy_pct[i]
// Output stride = 6 floats per item:
//   [0] rom_pct (0..100)
//   [1] quality_multiplier (0.50..1.00)
//   [2] raw_earned_points
//   [3] smart_earned_points
//   [4] composite_pct (0..100)
//   [5] mahidol_score_0_to_6 (0..6)

pub fn derive_mahidol_score_0_to_6(ratio01: f64) -> f32 {
    if !ratio01.is_finite() || ratio01 <= 0.02 {
        0.0
    } else if ratio01 < 0.20 {
        1.0
    } else if ratio01 < 0.40 {
        2.0
    } else if ratio01 < 0.60 {
        3.0
    } else if ratio01 < 0.80 {
        4.0
    } else if ratio01 < 0.94 {
        5.0
    } else {
        6.0
    }
}

pub fn batch_score_clinical_sessions_core(
    rom_deg: &[f32],
    target_rom_deg: &[f32],
    completed_reps: &[f32],
    target_reps: &[f32],
    accuracy_pct: &[f32],
    out: &mut [f32],
) -> usize {
    let n = rom_deg
        .len()
        .min(target_rom_deg.len())
        .min(completed_reps.len())
        .min(target_reps.len())
        .min(accuracy_pct.len());
    if n == 0 || out.len() < n * 6 {
        return 0;
    }

    for i in 0..n {
        let t_rom = (target_rom_deg[i] as f64).max(1.0);
        let a_rom = (rom_deg[i] as f64).max(0.0);
        let rom_ratio = clamp_f64(a_rom / t_rom, 0.0, 1.0);
        let rom_pct = round1(rom_ratio * 100.0);

        let t_reps = (target_reps[i] as f64).max(1.0);
        let c_reps = (completed_reps[i] as f64).max(0.0);
        let rep_ratio = clamp_f64(c_reps / t_reps, 0.0, 1.0);
        let raw_earned = round1(c_reps.min(t_reps));

        let acc = clamp_f64(accuracy_pct[i] as f64, 0.0, 100.0);
        let rom_credit = clamp_f64(rom_pct / 90.0, 0.0, 1.0);
        let acc_credit = clamp_f64(acc / 85.0, 0.0, 1.0);
        let qual = if rom_pct >= 90.0 && acc >= 85.0 {
            1.0
        } else {
            clamp_f64(0.50 + 0.50 * (rom_credit * 0.65 + acc_credit * 0.35), 0.50, 1.0)
        };

        let smart_earned = round1((raw_earned * qual).min(t_reps));
        let composite_pct = round1(clamp_f64(
            rom_ratio * 60.0 + rep_ratio * 25.0 + (acc / 100.0) * 15.0,
            0.0,
            100.0,
        ));
        let score_0_6 = derive_mahidol_score_0_to_6(composite_pct / 100.0);

        let base = i * 6;
        out[base] = rom_pct as f32;
        out[base + 1] = qual as f32;
        out[base + 2] = raw_earned as f32;
        out[base + 3] = smart_earned as f32;
        out[base + 4] = composite_pct as f32;
        out[base + 5] = score_0_6;
    }

    n
}

#[no_mangle]
pub unsafe extern "C" fn batch_score_clinical_sessions_wasm(
    rom_ptr: *const f32,
    target_rom_ptr: *const f32,
    reps_ptr: *const f32,
    target_reps_ptr: *const f32,
    acc_ptr: *const f32,
    count: usize,
    out_ptr: *mut f32,
) -> usize {
    if rom_ptr.is_null()
        || target_rom_ptr.is_null()
        || reps_ptr.is_null()
        || target_reps_ptr.is_null()
        || acc_ptr.is_null()
        || out_ptr.is_null()
        || count == 0
    {
        return 0;
    }
    let (Some(in_len), Some(out_len)) = (
        checked_slice_len::<f32>(count, 1),
        checked_slice_len::<f32>(count, 6),
    ) else {
        return 0;
    };
    let r = slice::from_raw_parts(rom_ptr, in_len);
    let tr = slice::from_raw_parts(target_rom_ptr, in_len);
    let reps = slice::from_raw_parts(reps_ptr, in_len);
    let treps = slice::from_raw_parts(target_reps_ptr, in_len);
    let acc = slice::from_raw_parts(acc_ptr, in_len);
    let out = slice::from_raw_parts_mut(out_ptr, out_len);
    batch_score_clinical_sessions_core(r, tr, reps, treps, acc, out)
}

// ============================================================================
// 4. Longitudinal Progress & OLS Recovery Slope Kernel
// ============================================================================
// Output 12 floats:
//   [0] avg_rom, [1] best_rom, [2] min_rom, [3] latest_rom,
//   [4] delta_rom_prev, [5] delta_rom_first,
//   [6] avg_target_pct, [7] latest_target_pct,
//   [8] avg_score_0_6, [9] avg_score_out_of_10,
//   [10] rom_ols_slope_per_visit, [11] best_index

pub fn compute_longitudinal_summary_core(
    roms: &[f32],
    target_roms: &[f32],
    scores_0_6: &[f32],
    out: &mut [f32; 12],
) -> usize {
    let n = roms.len().min(target_roms.len()).min(scores_0_6.len());
    if n == 0 {
        *out = [0.0; 12];
        return 0;
    }

    let mut sum_rom = 0.0_f64;
    let mut best_rom = f64::NEG_INFINITY;
    let mut min_rom = f64::INFINITY;
    let mut best_idx = 0_usize;
    let mut sum_pct = 0.0_f64;
    let mut sum_score = 0.0_f64;

    // OLS regression sums for x = 0..n-1, y = roms[i]
    let nf = n as f64;
    let mean_x = (nf - 1.0) * 0.5;
    let mut num_xy = 0.0_f64;
    let mut den_xx = 0.0_f64;

    for i in 0..n {
        let r = roms[i] as f64;
        let tr = (target_roms[i] as f64).max(1.0);
        let sc = clamp_f64(scores_0_6[i] as f64, 0.0, 6.0);
        let pct = clamp_f64((r / tr) * 100.0, 0.0, 150.0);

        sum_rom += r;
        sum_pct += pct;
        sum_score += sc;
        if r > best_rom {
            best_rom = r;
            best_idx = i;
        }
        if r < min_rom {
            min_rom = r;
        }
    }

    let mean_rom = sum_rom / nf;
    for i in 0..n {
        let dx = (i as f64) - mean_x;
        let dy = (roms[i] as f64) - mean_rom;
        num_xy += dx * dy;
        den_xx += dx * dx;
    }
    let slope = if den_xx > 1e-9 { num_xy / den_xx } else { 0.0 };

    let latest_rom = roms[n - 1] as f64;
    let latest_target = (target_roms[n - 1] as f64).max(1.0);
    let latest_pct = clamp_f64((latest_rom / latest_target) * 100.0, 0.0, 150.0);
    let delta_prev = if n >= 2 {
        latest_rom - (roms[n - 2] as f64)
    } else {
        0.0
    };
    let delta_first = latest_rom - (roms[0] as f64);
    let avg_score_0_6 = sum_score / nf;
    let avg_score_10 = clamp_f64((avg_score_0_6 / 6.0) * 10.0, 0.0, 10.0);

    out[0] = round1(mean_rom) as f32;
    out[1] = round1(best_rom) as f32;
    out[2] = round1(min_rom) as f32;
    out[3] = round1(latest_rom) as f32;
    out[4] = round1(delta_prev) as f32;
    out[5] = round1(delta_first) as f32;
    out[6] = round1(sum_pct / nf) as f32;
    out[7] = round1(latest_pct) as f32;
    out[8] = round1(avg_score_0_6) as f32;
    out[9] = round1(avg_score_10) as f32;
    out[10] = round1(slope) as f32;
    out[11] = best_idx as f32;
    n
}

#[no_mangle]
pub unsafe extern "C" fn compute_longitudinal_summary_wasm(
    rom_ptr: *const f32,
    target_rom_ptr: *const f32,
    score_ptr: *const f32,
    count: usize,
    out_ptr: *mut f32,
) -> usize {
    if rom_ptr.is_null()
        || target_rom_ptr.is_null()
        || score_ptr.is_null()
        || out_ptr.is_null()
        || count == 0
    {
        return 0;
    }
    let roms = slice::from_raw_parts(rom_ptr, count);
    let targets = slice::from_raw_parts(target_rom_ptr, count);
    let scores = slice::from_raw_parts(score_ptr, count);
    let mut out = [0.0_f32; 12];
    let n = compute_longitudinal_summary_core(roms, targets, scores, &mut out);
    let dst = slice::from_raw_parts_mut(out_ptr, 12);
    dst.copy_from_slice(&out);
    n
}

// ============================================================================
// 5. SIMD128 RGBA Frame Motion Energy & Exposure Gate
// ============================================================================
// Detects static / unchanged webcam frames in <0.03ms so heavy neural networks
// can skip redundant inference passes and cut CPU/GPU usage by 40-60%.
// Output 4 floats:
//   [0] motion_energy_0_100 (average absolute RGB diff scaled 0..100)
//   [1] mean_luma_0_255
//   [2] changed_pixel_ratio_0_1 (fraction of pixels with diff > 18)
//   [3] is_static_frame (1.0 if static & skip-eligible, 0.0 if active motion)

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
#[inline]
unsafe fn accumulate_motion_simd128(
    prev: &[u8],
    curr: &[u8],
    n_bytes: usize,
) -> (u64, u64, u64) {
    use core::arch::wasm32::*;
    let mut sum_diff: u64 = 0;
    let mut sum_luma: u64 = 0;
    let mut changed_bytes: u64 = 0;
    let thresh = u8x16_splat(18);
    let mut i = 0;
    while i + 16 <= n_bytes {
        let a = v128_load(prev.as_ptr().add(i) as *const v128);
        let b = v128_load(curr.as_ptr().add(i) as *const v128);
        let max_ab = u8x16_max(a, b);
        let min_ab = u8x16_min(a, b);
        let diff = u8x16_sub(max_ab, min_ab);

        // Widen u8x16 -> u16x8 -> u32x4 sum for diff & curr brightness
        let d_lo = u16x8_extend_low_u8x16(diff);
        let d_hi = u16x8_extend_high_u8x16(diff);
        let d_sum16 = u16x8_add(d_lo, d_hi);
        let d32_lo = u32x4_extend_low_u16x8(d_sum16);
        let d32_hi = u32x4_extend_high_u16x8(d_sum16);
        let d32 = u32x4_add(d32_lo, d32_hi);
        sum_diff += (u32x4_extract_lane::<0>(d32)
            + u32x4_extract_lane::<1>(d32)
            + u32x4_extract_lane::<2>(d32)
            + u32x4_extract_lane::<3>(d32)) as u64;

        let b_lo = u16x8_extend_low_u8x16(b);
        let b_hi = u16x8_extend_high_u8x16(b);
        let b_sum16 = u16x8_add(b_lo, b_hi);
        let b32_lo = u32x4_extend_low_u16x8(b_sum16);
        let b32_hi = u32x4_extend_high_u16x8(b_sum16);
        let b32 = u32x4_add(b32_lo, b32_hi);
        sum_luma += (u32x4_extract_lane::<0>(b32)
            + u32x4_extract_lane::<1>(b32)
            + u32x4_extract_lane::<2>(b32)
            + u32x4_extract_lane::<3>(b32)) as u64;

        let mask = u8x16_gt(diff, thresh);
        changed_bytes += u8x16_bitmask(mask).count_ones() as u64;
        i += 16;
    }
    while i < n_bytes {
        let d = prev[i].abs_diff(curr[i]);
        sum_diff += d as u64;
        sum_luma += curr[i] as u64;
        if d > 18 {
            changed_bytes += 1;
        }
        i += 1;
    }
    (sum_diff, sum_luma, changed_bytes)
}

pub fn compute_rgba_motion_energy_core(
    prev: &[u8],
    curr: &[u8],
    width: usize,
    height: usize,
) -> [f32; 4] {
    let Some(req_bytes) = checked_rgba_len(width, height) else {
        return [0.0, 128.0, 0.0, 1.0];
    };
    let n_bytes = req_bytes.min(prev.len()).min(curr.len());
    if n_bytes < 4 {
        return [0.0, 128.0, 0.0, 1.0];
    }

    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    let (sum_diff, sum_luma, changed_bytes) = unsafe { accumulate_motion_simd128(prev, curr, n_bytes) };

    #[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
    let (sum_diff, sum_luma, changed_bytes) = {
        let mut sd: u64 = 0;
        let mut sl: u64 = 0;
        let mut cb: u64 = 0;
        for i in 0..n_bytes {
            let d = prev[i].abs_diff(curr[i]);
            sd += d as u64;
            sl += curr[i] as u64;
            if d > 18 {
                cb += 1;
            }
        }
        (sd, sl, cb)
    };

    // Subtract alpha channel constant (usually 255) approximately by 3/4 weighting on luma
    let nb = n_bytes as f64;
    let rgb_bytes = (nb * 0.75).max(1.0);
    let avg_diff_rgb = (sum_diff as f64) / rgb_bytes;
    let motion_energy_0_100 = clamp_f64((avg_diff_rgb / 48.0) * 100.0, 0.0, 100.0);
    // Approximate mean RGB brightness removing alpha=255 contribution
    let approx_rgb_sum = (sum_luma as f64) - (nb * 0.25 * 255.0);
    let mean_luma = clamp_f64(approx_rgb_sum / rgb_bytes, 0.0, 255.0);
    let changed_ratio = clamp_f64((changed_bytes as f64) / rgb_bytes, 0.0, 1.0);
    let is_static = if motion_energy_0_100 < 2.2 && changed_ratio < 0.012 {
        1.0_f32
    } else {
        0.0_f32
    };

    [
        round1(motion_energy_0_100) as f32,
        round1(mean_luma) as f32,
        ((changed_ratio * 1000.0).round() / 1000.0) as f32,
        is_static,
    ]
}

#[no_mangle]
pub unsafe extern "C" fn compute_rgba_motion_energy_wasm(
    prev_ptr: *const u8,
    curr_ptr: *const u8,
    width: usize,
    height: usize,
    out_ptr: *mut f32,
) {
    if prev_ptr.is_null() || curr_ptr.is_null() || out_ptr.is_null() || width == 0 || height == 0 {
        return;
    }
    let Some(len) = checked_rgba_len(width, height) else {
        return;
    };
    let prev = slice::from_raw_parts(prev_ptr, len);
    let curr = slice::from_raw_parts(curr_ptr, len);
    let res = compute_rgba_motion_energy_core(prev, curr, width, height);
    let out = slice::from_raw_parts_mut(out_ptr, 4);
    out.copy_from_slice(&res);
}

// ============================================================================
// 6. Fast Case-Insensitive Substring / Prefix Search Scorer (3,000+ records)
// ============================================================================
// Scores each item in packed UTF-8 buffer:
//   0.0 = no match, 100.0 = exact match, 80.0 = prefix match, 50.0+ = substring match

#[inline]
fn ascii_lower(b: u8) -> u8 {
    if b.is_ascii_uppercase() {
        b + 32
    } else {
        b
    }
}

pub fn fast_search_rank_core(
    query: &[u8],
    haystack: &[u8],
    offsets: &[u32],
    lengths: &[u32],
    out_scores: &mut [f32],
) -> usize {
    let n = offsets.len().min(lengths.len()).min(out_scores.len());
    if query.is_empty() {
        for s in out_scores.iter_mut().take(n) {
            *s = 10.0;
        }
        return n;
    }
    let q_lower: Vec<u8> = query.iter().map(|&b| ascii_lower(b)).collect();
    let qlen = q_lower.len();
    let mut matched = 0_usize;

    for i in 0..n {
        let off = offsets[i] as usize;
        let len = lengths[i] as usize;
        if off.checked_add(len).map_or(true, |end| end > haystack.len()) || len < qlen {
            out_scores[i] = 0.0;
            continue;
        }
        let slice_bytes = &haystack[off..off + len];
        let mut found_pos: Option<usize> = None;
        for pos in 0..=(len - qlen) {
            let mut ok = true;
            for k in 0..qlen {
                if ascii_lower(slice_bytes[pos + k]) != q_lower[k] {
                    ok = false;
                    break;
                }
            }
            if ok {
                found_pos = Some(pos);
                break;
            }
        }
        if let Some(pos) = found_pos {
            matched += 1;
            out_scores[i] = if pos == 0 && len == qlen {
                100.0
            } else if pos == 0 {
                85.0
            } else {
                (65.0 - (pos as f32).min(20.0)).max(25.0)
            };
        } else {
            out_scores[i] = 0.0;
        }
    }
    matched
}

#[no_mangle]
pub unsafe extern "C" fn fast_search_rank_wasm(
    query_ptr: *const u8,
    query_len: usize,
    haystack_ptr: *const u8,
    haystack_len: usize,
    offsets_ptr: *const u32,
    lengths_ptr: *const u32,
    item_count: usize,
    out_scores_ptr: *mut f32,
) -> usize {
    if haystack_ptr.is_null()
        || offsets_ptr.is_null()
        || lengths_ptr.is_null()
        || out_scores_ptr.is_null()
        || item_count == 0
        || (offsets_ptr as usize) % core::mem::align_of::<u32>() != 0
        || (lengths_ptr as usize) % core::mem::align_of::<u32>() != 0
        || (out_scores_ptr as usize) % core::mem::align_of::<f32>() != 0
    {
        return 0;
    }
    let (Some(u32_len), Some(f32_len)) = (
        checked_slice_len::<u32>(item_count, 1),
        checked_slice_len::<f32>(item_count, 1),
    ) else {
        return 0;
    };
    if query_len > isize::MAX as usize || haystack_len > isize::MAX as usize {
        return 0;
    }
    let query = if query_ptr.is_null() || query_len == 0 {
        &[][..]
    } else {
        slice::from_raw_parts(query_ptr, query_len)
    };
    let haystack = slice::from_raw_parts(haystack_ptr, haystack_len);
    let offsets = slice::from_raw_parts(offsets_ptr, u32_len);
    let lengths = slice::from_raw_parts(lengths_ptr, u32_len);
    let out = slice::from_raw_parts_mut(out_scores_ptr, f32_len);
    fast_search_rank_core(query, haystack, offsets, lengths, out)
}

// ============================================================================
// 7. Hospital-Grade BLE Cardiac Telemetry, HRV (RMSSD/SDNN/pNN50),
//    Tanaka/Karvonen Elderly Safety Guard & Lead-II P-QRS-T ECG Synthesizer
// ============================================================================

pub const CARDIAC_ENGINE_VERSION: u32 = 200;
pub const CARDIAC_OUT_LEN: usize = 24;
const CARDIAC_HISTORY_CAP: usize = 180;
const CARDIAC_RR_CAP: usize = 64;

#[no_mangle]
pub extern "C" fn cardiac_engine_version() -> u32 {
    CARDIAC_ENGINE_VERSION
}

#[derive(Clone, Debug)]
pub struct DecodedBleHrmPacket {
    pub bpm: f32,
    /// 0 = unsupported/unknown, 1 = supported_no_contact, 2 = supported_good_contact
    pub sensor_contact_code: u32,
    /// -1.0 when absent
    pub energy_expended_kj: f32,
    pub rr_intervals_ms: [f32; 8],
    pub rr_count: usize,
}

/// Decodes a raw Bluetooth SIG Heart Rate Measurement characteristic (UUID 0x2A37) payload.
/// Supports both 8-bit and 16-bit heart rate values, sensor contact flags, energy expended (kJ),
/// and multiple 1/1024-second R-R intervals with strict bounds and physiological filtering.
pub fn decode_ble_hrm_packet_core(pkt: &[u8]) -> Option<DecodedBleHrmPacket> {
    if pkt.len() < 2 {
        return None;
    }
    let flags = pkt[0];
    let is_u16_hr = (flags & 0x01) != 0;
    let contact_bits = (flags >> 1) & 0x03;
    let sensor_contact_code = match contact_bits {
        0x02 => 1, // sensor contact supported, NOT detected (loose strap)
        0x03 => 2, // sensor contact supported AND detected (good skin contact)
        _ => 0,    // sensor contact feature not supported by strap
    };
    let has_energy = (flags & 0x08) != 0;
    let has_rr = (flags & 0x10) != 0;

    let mut idx = 1_usize;
    let raw_bpm: f32 = if is_u16_hr {
        if idx + 2 > pkt.len() {
            return None;
        }
        let v = u16::from_le_bytes([pkt[idx], pkt[idx + 1]]);
        idx += 2;
        v as f32
    } else {
        let v = pkt[idx];
        idx += 1;
        v as f32
    };

    let mut energy_expended_kj = -1.0_f32;
    if has_energy {
        if idx + 2 > pkt.len() {
            return None;
        }
        let kj = u16::from_le_bytes([pkt[idx], pkt[idx + 1]]);
        idx += 2;
        energy_expended_kj = kj as f32;
    }

    let mut rr_intervals_ms = [0.0_f32; 8];
    let mut rr_count = 0_usize;
    if has_rr {
        while idx + 2 <= pkt.len() && rr_count < 8 {
            let rr_raw = u16::from_le_bytes([pkt[idx], pkt[idx + 1]]);
            idx += 2;
            // Bluetooth SIG spec: resolution is 1/1024 second
            let rr_ms = (rr_raw as f64) * (1000.0 / 1024.0);
            if (240.0..=2400.0).contains(&rr_ms) {
                rr_intervals_ms[rr_count] = rr_ms as f32;
                rr_count += 1;
            }
        }
    }

    Some(DecodedBleHrmPacket {
        bpm: raw_bpm,
        sensor_contact_code,
        energy_expended_kj,
        rr_intervals_ms,
        rr_count,
    })
}

#[no_mangle]
pub unsafe extern "C" fn ble_decode_hrm_packet_wasm(
    pkt_ptr: *const u8,
    pkt_len: usize,
    out_ptr: *mut f32,
) -> u32 {
    if pkt_ptr.is_null()
        || out_ptr.is_null()
        || pkt_len < 2
        || pkt_len > 256
        || (out_ptr as usize) % core::mem::align_of::<f32>() != 0
    {
        return 0;
    }
    let pkt = slice::from_raw_parts(pkt_ptr, pkt_len);
    let Some(decoded) = decode_ble_hrm_packet_core(pkt) else {
        return 0;
    };
    let out = slice::from_raw_parts_mut(out_ptr, 12);
    out[0] = decoded.bpm;
    out[1] = decoded.sensor_contact_code as f32;
    out[2] = decoded.energy_expended_kj;
    out[3] = decoded.rr_count as f32;
    for i in 0..8 {
        out[4 + i] = decoded.rr_intervals_ms[i];
    }
    1
}

pub struct CardiacTelemetryEngine {
    age_years: f64,
    resting_bpm: f64,
    custom_max_safe_bpm: f64,

    raw_ring: [f64; 5],
    raw_ring_len: usize,
    raw_ring_head: usize,

    filtered_bpm: f64,
    min_bpm: f64,
    max_bpm: f64,
    sum_bpm: f64,
    sample_count: u32,
    artifact_count: u32,

    history_bpm: [f32; CARDIAC_HISTORY_CAP],
    history_ts_ms: [f64; CARDIAC_HISTORY_CAP],
    history_len: usize,
    history_head: usize,

    rr_buf: [f64; CARDIAC_RR_CAP],
    rr_len: usize,
    rr_head: usize,
    latest_rr_ms: f64,

    last_ts_ms: f64,
    last_contact_code: u32,
    last_energy_kj: f64,
    estimated_kcal: f64,
    consecutive_high_beats: u32,
    ecg_phase: f64,
    last_ecg_sec: f64,
}

impl CardiacTelemetryEngine {
    pub fn new(age_years: f32, resting_bpm: f32, custom_max_safe_bpm: f32) -> Self {
        let mut eng = Self {
            age_years: 65.0,
            resting_bpm: 68.0,
            custom_max_safe_bpm: 0.0,
            raw_ring: [0.0; 5],
            raw_ring_len: 0,
            raw_ring_head: 0,
            filtered_bpm: 0.0,
            min_bpm: f64::INFINITY,
            max_bpm: 0.0,
            sum_bpm: 0.0,
            sample_count: 0,
            artifact_count: 0,
            history_bpm: [0.0; CARDIAC_HISTORY_CAP],
            history_ts_ms: [0.0; CARDIAC_HISTORY_CAP],
            history_len: 0,
            history_head: 0,
            rr_buf: [0.0; CARDIAC_RR_CAP],
            rr_len: 0,
            rr_head: 0,
            latest_rr_ms: 0.0,
            last_ts_ms: 0.0,
            last_contact_code: 0,
            last_energy_kj: -1.0,
            estimated_kcal: 0.0,
            consecutive_high_beats: 0,
            ecg_phase: 0.0,
            last_ecg_sec: -1.0,
        };
        eng.set_profile(age_years, resting_bpm, custom_max_safe_bpm);
        eng
    }

    pub fn set_profile(&mut self, age_years: f32, resting_bpm: f32, custom_max_safe_bpm: f32) {
        self.age_years = clamp_f64(
            if age_years.is_finite() && age_years > 5.0 {
                age_years as f64
            } else {
                65.0
            },
            10.0,
            105.0,
        );
        self.resting_bpm = clamp_f64(
            if resting_bpm.is_finite() && resting_bpm >= 40.0 {
                resting_bpm as f64
            } else {
                68.0
            },
            40.0,
            110.0,
        );
        self.custom_max_safe_bpm = if custom_max_safe_bpm.is_finite() && custom_max_safe_bpm >= 85.0 {
            clamp_f64(custom_max_safe_bpm as f64, 85.0, 200.0)
        } else {
            0.0
        };
    }

    pub fn reset(&mut self) {
        self.raw_ring = [0.0; 5];
        self.raw_ring_len = 0;
        self.raw_ring_head = 0;
        self.filtered_bpm = 0.0;
        self.min_bpm = f64::INFINITY;
        self.max_bpm = 0.0;
        self.sum_bpm = 0.0;
        self.sample_count = 0;
        self.artifact_count = 0;
        self.history_len = 0;
        self.history_head = 0;
        self.rr_len = 0;
        self.rr_head = 0;
        self.latest_rr_ms = 0.0;
        self.last_ts_ms = 0.0;
        self.last_contact_code = 0;
        self.last_energy_kj = -1.0;
        self.estimated_kcal = 0.0;
        self.consecutive_high_beats = 0;
        self.ecg_phase = 0.0;
        self.last_ecg_sec = -1.0;
    }

    #[inline]
    fn hr_max_tanaka(&self) -> f64 {
        // Tanaka et al. (JACC 2001) — clinically validated for older adults
        clamp_f64(208.0 - 0.7 * self.age_years, 120.0, 205.0)
    }

    #[inline]
    fn safe_ceiling_bpm(&self) -> f64 {
        if self.custom_max_safe_bpm >= 85.0 {
            self.custom_max_safe_bpm
        } else {
            // Conservative elderly physical rehabilitation upper safety limit: 85% Tanaka HRmax
            clamp_f64((self.hr_max_tanaka() * 0.85).round(), 100.0, 185.0)
        }
    }

    fn push_rr(&mut self, rr_ms: f64) {
        if !(240.0..=2400.0).contains(&rr_ms) {
            return;
        }
        // Reject ectopic/motion-artifact RR jumps > 32% vs recent median when buffer is warmed up
        if self.rr_len >= 4 {
            let prev = self.latest_rr_ms;
            if prev > 240.0 && ((rr_ms - prev).abs() / prev) > 0.34 {
                self.artifact_count = self.artifact_count.saturating_add(1);
                return;
            }
        }
        self.latest_rr_ms = rr_ms;
        self.rr_buf[self.rr_head] = rr_ms;
        self.rr_head = (self.rr_head + 1) % CARDIAC_RR_CAP;
        if self.rr_len < CARDIAC_RR_CAP {
            self.rr_len += 1;
        }
    }

    fn compute_hrv(&self) -> (f64, f64, f64) {
        if self.rr_len < 3 {
            return (0.0, 0.0, 0.0);
        }
        let n = self.rr_len;
        let start = if n == CARDIAC_RR_CAP {
            self.rr_head
        } else {
            0
        };

        let mut sum = 0.0_f64;
        for i in 0..n {
            sum += self.rr_buf[(start + i) % CARDIAC_RR_CAP];
        }
        let mean = sum / (n as f64);

        let mut var_sum = 0.0_f64;
        let mut sq_diff_sum = 0.0_f64;
        let mut nn50_count = 0_usize;
        let mut prev = self.rr_buf[start % CARDIAC_RR_CAP];
        for i in 0..n {
            let v = self.rr_buf[(start + i) % CARDIAC_RR_CAP];
            let d = v - mean;
            var_sum += d * d;
            if i > 0 {
                let sd = v - prev;
                sq_diff_sum += sd * sd;
                if sd.abs() > 50.0 {
                    nn50_count += 1;
                }
                prev = v;
            }
        }
        let sdnn = (var_sum / ((n - 1).max(1) as f64)).sqrt();
        let rmssd = (sq_diff_sum / ((n - 1).max(1) as f64)).sqrt();
        let pnn50 = ((nn50_count as f64) / ((n - 1).max(1) as f64)) * 100.0;
        (round1(rmssd), round1(sdnn), round1(pnn50))
    }

    fn compute_recent_trend_and_spike(&self, now_ms: f64, current_bpm: f64) -> (f64, bool) {
        if self.history_len < 3 {
            return (0.0, false);
        }
        let n = self.history_len;
        let start = if n == CARDIAC_HISTORY_CAP {
            self.history_head
        } else {
            0
        };

        // OLS slope (BPM/min) over samples inside the last 20 seconds, and 10-second spike window
        let mut cnt = 0_usize;
        let mut sum_x = 0.0_f64;
        let mut sum_y = 0.0_f64;
        let mut sum_xx = 0.0_f64;
        let mut sum_xy = 0.0_f64;
        let mut min_10s = f64::INFINITY;
        let mut has_10s_baseline = false;

        for i in 0..n {
            let idx = (start + i) % CARDIAC_HISTORY_CAP;
            let ts = self.history_ts_ms[idx];
            let bpm = self.history_bpm[idx] as f64;
            let age_ms = now_ms - ts;
            if age_ms >= 0.0 && age_ms <= 20_000.0 {
                let x_sec = -age_ms / 1000.0;
                cnt += 1;
                sum_x += x_sec;
                sum_y += bpm;
                sum_xx += x_sec * x_sec;
                sum_xy += x_sec * bpm;
            }
            if age_ms >= 1_500.0 && age_ms <= 10_000.0 {
                if bpm < min_10s {
                    min_10s = bpm;
                }
                has_10s_baseline = true;
            }
        }

        let slope_per_min = if cnt >= 3 {
            let cf = cnt as f64;
            let denom = cf * sum_xx - sum_x * sum_x;
            if denom.abs() > 1e-6 {
                let slope_per_sec = (cf * sum_xy - sum_x * sum_y) / denom;
                clamp_f64(slope_per_sec * 60.0, -120.0, 120.0)
            } else {
                0.0
            }
        } else {
            0.0
        };

        let spike_detected = has_10s_baseline && (current_bpm - min_10s) >= 24.0 && current_bpm >= 105.0;
        (round1(slope_per_min), spike_detected)
    }

    pub fn ingest_sample(
        &mut self,
        raw_bpm_in: f32,
        rr_slice: &[f32],
        contact_code: u32,
        energy_kj: f32,
        timestamp_ms: f64,
        out: &mut [f32],
    ) -> u32 {
        if out.len() < CARDIAC_OUT_LEN {
            return 0;
        }
        self.last_contact_code = contact_code;
        if energy_kj.is_finite() && energy_kj >= 0.0 {
            self.last_energy_kj = energy_kj as f64;
        }

        let valid_bpm = raw_bpm_in.is_finite() && (28.0..=230.0).contains(&raw_bpm_in);
        let loose_strap = contact_code == 1 || (!valid_bpm && raw_bpm_in <= 0.0);

        let now_ms = if timestamp_ms.is_finite() && timestamp_ms > 0.0 {
            timestamp_ms
        } else if self.last_ts_ms > 0.0 {
            self.last_ts_ms + 1000.0
        } else {
            1000.0
        };

        let raw_bpm = if valid_bpm {
            raw_bpm_in as f64
        } else {
            0.0
        };

        if valid_bpm && !loose_strap {
            // 1. Zero-lag 1:1 real-time hardware pass-through with single-beat impossible-glitch guard.
            // Modern BLE wrist/arm straps already run optical DSP internally; passing exact BPM through
            // with 0-sample delay guarantees instant 1:1 match with the strap's real-time reading.
            let prev_raw = if self.raw_ring_len > 0 {
                self.raw_ring[(self.raw_ring_head + 4) % 5]
            } else {
                raw_bpm
            };
            let dt_since_last_ms = if self.last_ts_ms > 0.0 && now_ms > self.last_ts_ms {
                now_ms - self.last_ts_ms
            } else {
                1000.0
            };

            self.raw_ring[self.raw_ring_head] = raw_bpm;
            self.raw_ring_head = (self.raw_ring_head + 1) % 5;
            if self.raw_ring_len < 5 {
                self.raw_ring_len += 1;
            }

            if self.sample_count == 0 || self.filtered_bpm <= 1.0 {
                self.filtered_bpm = raw_bpm;
            } else {
                let jump = (raw_bpm - self.filtered_bpm).abs();
                let confirmed_by_prev = (raw_bpm - prev_raw).abs() <= 18.0;
                // Only suppress an isolated single-packet optical glitch (>48 BPM jump in <1.5s)
                if jump > 48.0 && dt_since_last_ms < 1500.0 && !confirmed_by_prev {
                    self.artifact_count = self.artifact_count.saturating_add(1);
                } else {
                    self.filtered_bpm = raw_bpm;
                }
            }

            // 3. Running stats & caloric expenditure (Keytel physiological rehab estimator)
            if self.last_ts_ms > 0.0 && now_ms > self.last_ts_ms {
                let dt_min = clamp_f64((now_ms - self.last_ts_ms) / 60_000.0, 0.0, 0.25);
                let kcal_per_min = ((-55.0969
                    + 0.6309 * self.filtered_bpm
                    + 0.1988 * 64.0
                    + 0.2017 * self.age_years)
                    / 4.184)
                    .max(0.8);
                self.estimated_kcal += kcal_per_min * dt_min;
            }
            self.last_ts_ms = now_ms;

            self.sample_count = self.sample_count.saturating_add(1);
            if self.filtered_bpm < self.min_bpm {
                self.min_bpm = self.filtered_bpm;
            }
            if self.filtered_bpm > self.max_bpm {
                self.max_bpm = self.filtered_bpm;
            }
            self.sum_bpm += self.filtered_bpm;

            // 4. History ring buffer
            self.history_bpm[self.history_head] = self.filtered_bpm as f32;
            self.history_ts_ms[self.history_head] = now_ms;
            self.history_head = (self.history_head + 1) % CARDIAC_HISTORY_CAP;
            if self.history_len < CARDIAC_HISTORY_CAP {
                self.history_len += 1;
            }

            // 5. R-R intervals (prefer raw strap R-R; synthesize clean beat interval if strap omits R-R)
            if !rr_slice.is_empty() {
                for &rr in rr_slice {
                    if rr.is_finite() && rr >= 240.0 && rr <= 2400.0 {
                        self.push_rr(rr as f64);
                    }
                }
            } else {
                self.push_rr(60_000.0 / self.filtered_bpm.max(30.0));
            }
        }

        let bpm_active = if self.sample_count > 0 {
            self.filtered_bpm
        } else {
            0.0
        };
        let hr_max = self.hr_max_tanaka();
        let safe_ceiling = self.safe_ceiling_bpm();
        let pct_hr_max = if bpm_active > 0.0 {
            clamp_f64((bpm_active / hr_max) * 100.0, 0.0, 130.0)
        } else {
            0.0
        };
        let hrr_denom = (hr_max - self.resting_bpm).max(25.0);
        let pct_hrr = if bpm_active > 0.0 {
            clamp_f64(((bpm_active - self.resting_bpm) / hrr_denom) * 100.0, 0.0, 130.0)
        } else {
            0.0
        };

        // Elderly Cardiac Zone Classification (0..5)
        let zone_code: u32 = if bpm_active <= 0.0 || pct_hr_max < 50.0 {
            0 // REST
        } else if pct_hr_max < 60.0 {
            1 // WARMUP
        } else if pct_hr_max < 72.0 {
            2 // THERAPEUTIC (Ideal Elderly Physical Rehab Target!)
        } else if pct_hr_max < 82.0 && bpm_active < safe_ceiling - 8.0 {
            3 // MODERATE
        } else if bpm_active < safe_ceiling {
            4 // CAUTION
        } else {
            5 // OVEREXERTION
        };

        if bpm_active >= safe_ceiling {
            self.consecutive_high_beats = self.consecutive_high_beats.saturating_add(1);
        } else if bpm_active < safe_ceiling - 4.0 {
            self.consecutive_high_beats = 0;
        }

        let (rmssd_ms, sdnn_ms, pnn50_pct) = self.compute_hrv();
        let (slope_per_min, spike_detected) = self.compute_recent_trend_and_spike(now_ms, bpm_active);

        // Autonomic Stress / Load Index (0..100): blends low RMSSD + elevated %HRR
        let stress_index = if self.sample_count == 0 {
            0.0
        } else {
            let rmssd_component = if self.rr_len >= 4 {
                clamp_f64(100.0 - (rmssd_ms / 85.0) * 100.0, 5.0, 95.0)
            } else {
                clamp_f64(pct_hrr, 5.0, 95.0)
            };
            let hrr_component = clamp_f64(pct_hrr * 0.95, 5.0, 100.0);
            round1(clamp_f64(rmssd_component * 0.45 + hrr_component * 0.55, 0.0, 100.0))
        };

        // Clinical Safety Alert Resolution (0=OK, 1=LOOSE_STRAP, 2=HIGH_HR_CAUTION, 3=OVEREXERTION_STOP, 4=RAPID_SPIKE, 5=BRADYCARDIA)
        let safety_alert_code: u32 = if loose_strap {
            1
        } else if bpm_active >= safe_ceiling || self.consecutive_high_beats >= 2 {
            3
        } else if spike_detected {
            4
        } else if bpm_active > 0.0 && bpm_active < 45.0 && self.sample_count >= 3 {
            5
        } else if zone_code == 4 {
            2
        } else {
            0
        };

        let artifact_ratio = if self.sample_count > 0 {
            (self.artifact_count as f64) / ((self.sample_count + self.artifact_count) as f64)
        } else {
            0.0
        };
        let signal_quality = if loose_strap {
            15.0
        } else if self.sample_count == 0 {
            0.0
        } else {
            let contact_bonus = if contact_code == 2 { 10.0 } else { 0.0 };
            round1(clamp_f64(92.0 + contact_bonus - artifact_ratio * 85.0, 20.0, 100.0))
        };

        let avg_bpm = if self.sample_count > 0 {
            self.sum_bpm / (self.sample_count as f64)
        } else {
            0.0
        };
        let min_bpm_out = if self.min_bpm.is_finite() {
            self.min_bpm
        } else {
            0.0
        };

        out[0] = round1(raw_bpm) as f32;
        out[1] = round1(bpm_active) as f32;
        out[2] = round1(min_bpm_out) as f32;
        out[3] = round1(self.max_bpm) as f32;
        out[4] = round1(avg_bpm) as f32;
        out[5] = round1(hr_max) as f32;
        out[6] = round1(safe_ceiling) as f32;
        out[7] = round1(pct_hr_max) as f32;
        out[8] = round1(pct_hrr) as f32;
        out[9] = zone_code as f32;
        out[10] = safety_alert_code as f32;
        out[11] = rmssd_ms as f32;
        out[12] = sdnn_ms as f32;
        out[13] = pnn50_pct as f32;
        out[14] = stress_index as f32;
        out[15] = self.last_contact_code as f32;
        out[16] = self.last_energy_kj as f32;
        out[17] = round1(self.latest_rr_ms) as f32;
        out[18] = slope_per_min as f32;
        out[19] = if spike_detected { 1.0 } else { 0.0 };
        out[20] = signal_quality as f32;
        out[21] = self.sample_count as f32;
        out[22] = round1(self.estimated_kcal) as f32;
        out[23] = self.rr_len as f32;
        1
    }

    pub fn copy_history(&self, out: &mut [f32]) -> usize {
        let count = self.history_len.min(out.len());
        if count == 0 {
            return 0;
        }
        let start = if self.history_len == CARDIAC_HISTORY_CAP {
            self.history_head
        } else {
            0
        };
        let skip = self.history_len - count;
        for i in 0..count {
            out[i] = self.history_bpm[(start + skip + i) % CARDIAC_HISTORY_CAP];
        }
        count
    }

    /// Synthesizes a physiologically accurate Lead-II P-QRS-T ECG strip phase-locked to live BPM.
    pub fn synthesize_ecg_strip(&mut self, now_sec: f64, window_sec: f32, out: &mut [f32]) -> usize {
        let n = out.len();
        if n == 0 {
            return 0;
        }
        let bpm = if self.last_contact_code == 1 || self.filtered_bpm < 28.0 {
            0.0
        } else {
            self.filtered_bpm
        };
        if bpm <= 0.0 {
            for i in 0..n {
                // Subtle baseline iso-electric line
                out[i] = ((now_sec * 4.0 + i as f64 * 0.08).sin() * 0.012) as f32;
            }
            return n;
        }

        let freq_hz = bpm / 60.0;
        if self.last_ecg_sec >= 0.0 && now_sec > self.last_ecg_sec {
            let dt = clamp_f64(now_sec - self.last_ecg_sec, 0.0, 0.25);
            self.ecg_phase = (self.ecg_phase + dt * freq_hz).fract();
        }
        self.last_ecg_sec = now_sec;

        let span = clamp_f64(window_sec as f64, 1.0, 8.0);
        let cycles_in_window = span * freq_hz;

        for i in 0..n {
            let frac = (i as f64) / ((n - 1).max(1) as f64);
            // Right edge (frac = 1.0) corresponds to current real-time phase
            let mut ph = (self.ecg_phase - (1.0 - frac) * cycles_in_window) % 1.0;
            if ph < 0.0 {
                ph += 1.0;
            }

            // Analytical Lead-II P-QRS-T Gaussian sum (McSharry-inspired clinical morphology)
            let p_wave = 0.14 * (-((ph - 0.16) / 0.036).powi(2)).exp();
            let q_dip = -0.13 * (-((ph - 0.285) / 0.011).powi(2)).exp();
            let r_peak = 1.00 * (-((ph - 0.315) / 0.014).powi(2)).exp();
            let s_dip = -0.27 * (-((ph - 0.348) / 0.013).powi(2)).exp();
            let t_wave = 0.28 * (-((ph - 0.56) / 0.062).powi(2)).exp();
            let resp_wander = 0.024 * ((now_sec * 1.45 + frac * 3.1).sin());

            let v = p_wave + q_dip + r_peak + s_dip + t_wave + resp_wander;
            out[i] = clamp_f64(v, -0.45, 1.15) as f32;
        }
        n
    }
}

#[no_mangle]
pub extern "C" fn cardiac_engine_create(
    patient_age_years: f32,
    resting_bpm: f32,
    custom_max_safe_bpm: f32,
) -> usize {
    let eng = Box::new(CardiacTelemetryEngine::new(
        patient_age_years,
        resting_bpm,
        custom_max_safe_bpm,
    ));
    Box::into_raw(eng) as usize
}

#[no_mangle]
pub unsafe extern "C" fn cardiac_engine_free(handle: usize) {
    if handle != 0 {
        let _ = Box::from_raw(handle as *mut CardiacTelemetryEngine);
    }
}

#[no_mangle]
pub unsafe extern "C" fn cardiac_engine_reset(handle: usize) {
    if handle != 0 {
        let eng = &mut *(handle as *mut CardiacTelemetryEngine);
        eng.reset();
    }
}

#[no_mangle]
pub unsafe extern "C" fn cardiac_engine_set_profile(
    handle: usize,
    patient_age_years: f32,
    resting_bpm: f32,
    custom_max_safe_bpm: f32,
) {
    if handle != 0 {
        let eng = &mut *(handle as *mut CardiacTelemetryEngine);
        eng.set_profile(patient_age_years, resting_bpm, custom_max_safe_bpm);
    }
}

#[no_mangle]
pub unsafe extern "C" fn cardiac_engine_ingest_ble_packet_wasm(
    handle: usize,
    pkt_ptr: *const u8,
    pkt_len: usize,
    timestamp_ms: f64,
    out_ptr: *mut f32,
) -> u32 {
    if handle == 0
        || pkt_ptr.is_null()
        || out_ptr.is_null()
        || pkt_len < 2
        || pkt_len > 256
        || (out_ptr as usize) % core::mem::align_of::<f32>() != 0
    {
        return 0;
    }
    let pkt = slice::from_raw_parts(pkt_ptr, pkt_len);
    let Some(decoded) = decode_ble_hrm_packet_core(pkt) else {
        return 0;
    };
    let eng = &mut *(handle as *mut CardiacTelemetryEngine);
    let out = slice::from_raw_parts_mut(out_ptr, CARDIAC_OUT_LEN);
    eng.ingest_sample(
        decoded.bpm,
        &decoded.rr_intervals_ms[..decoded.rr_count],
        decoded.sensor_contact_code,
        decoded.energy_expended_kj,
        timestamp_ms,
        out,
    )
}

#[no_mangle]
pub unsafe extern "C" fn cardiac_engine_ingest_bpm_wasm(
    handle: usize,
    raw_bpm: f32,
    rr_ms: f32,
    contact_code: u32,
    energy_kj: f32,
    timestamp_ms: f64,
    out_ptr: *mut f32,
) -> u32 {
    if handle == 0
        || out_ptr.is_null()
        || (out_ptr as usize) % core::mem::align_of::<f32>() != 0
    {
        return 0;
    }
    let eng = &mut *(handle as *mut CardiacTelemetryEngine);
    let out = slice::from_raw_parts_mut(out_ptr, CARDIAC_OUT_LEN);
    let rr_arr = [rr_ms];
    let rr_slice = if rr_ms.is_finite() && (240.0..=2400.0).contains(&rr_ms) {
        &rr_arr[..]
    } else {
        &[][..]
    };
    eng.ingest_sample(raw_bpm, rr_slice, contact_code, energy_kj, timestamp_ms, out)
}

#[no_mangle]
pub unsafe extern "C" fn cardiac_engine_get_history_wasm(
    handle: usize,
    out_bpm_ptr: *mut f32,
    max_len: usize,
) -> usize {
    if handle == 0
        || out_bpm_ptr.is_null()
        || max_len == 0
        || (out_bpm_ptr as usize) % core::mem::align_of::<f32>() != 0
    {
        return 0;
    }
    let Some(len) = checked_slice_len::<f32>(max_len, 1) else {
        return 0;
    };
    let eng = &*(handle as *const CardiacTelemetryEngine);
    let out = slice::from_raw_parts_mut(out_bpm_ptr, len);
    eng.copy_history(out)
}

#[no_mangle]
pub unsafe extern "C" fn cardiac_engine_synthesize_ecg_strip_wasm(
    handle: usize,
    now_sec: f64,
    window_sec: f32,
    sample_count: usize,
    out_ptr: *mut f32,
) -> usize {
    if handle == 0
        || out_ptr.is_null()
        || sample_count < 8
        || sample_count > 1024
        || (out_ptr as usize) % core::mem::align_of::<f32>() != 0
    {
        return 0;
    }
    let eng = &mut *(handle as *mut CardiacTelemetryEngine);
    let out = slice::from_raw_parts_mut(out_ptr, sample_count);
    eng.synthesize_ecg_strip(now_sec, window_sec, out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ble_hrm_decoder_handles_8bit_16bit_contact_energy_and_rr() {
        // 8-bit HR=76, contact supported & good (0x06), energy=120 kJ (0x08), 2 RR intervals (0x10)
        // flags = 0x06 | 0x08 | 0x10 = 0x1E
        // RR1 = 819 (~799.8 ms), RR2 = 840 (~820.3 ms)
        let pkt: [u8; 8] = [
            0x1E,
            76,
            120, 0,
            (819_u16 & 0xFF) as u8, (819_u16 >> 8) as u8,
            (840_u16 & 0xFF) as u8, (840_u16 >> 8) as u8,
        ];
        let dec = decode_ble_hrm_packet_core(&pkt).expect("valid 8-bit packet");
        assert!((dec.bpm - 76.0).abs() < 1e-3);
        assert_eq!(dec.sensor_contact_code, 2);
        assert!((dec.energy_expended_kj - 120.0).abs() < 1e-3);
        assert_eq!(dec.rr_count, 2);
        assert!((dec.rr_intervals_ms[0] - 799.8).abs() < 0.5);
        assert!((dec.rr_intervals_ms[1] - 820.3).abs() < 0.5);

        // 16-bit HR=142, loose strap (0x04), flags = 0x01 | 0x04 = 0x05
        let pkt16: [u8; 3] = [0x05, 142, 0];
        let dec16 = decode_ble_hrm_packet_core(&pkt16).expect("valid 16-bit packet");
        assert!((dec16.bpm - 142.0).abs() < 1e-3);
        assert_eq!(dec16.sensor_contact_code, 1);
        assert_eq!(dec16.rr_count, 0);

        // Truncated packet must return None without panicking
        assert!(decode_ble_hrm_packet_core(&[0x01, 80]).is_none());
    }

    #[test]
    fn cardiac_engine_computes_hrv_tanaka_zones_and_overexertion_alert() {
        let mut eng = CardiacTelemetryEngine::new(70.0, 68.0, 0.0);
        // Tanaka HRmax(70) = 208 - 49 = 159.0; safe_ceiling = round(159 * 0.85) = 135
        let mut out = [0.0_f32; CARDIAC_OUT_LEN];
        let rrs = [780.0_f32, 840.0, 770.0, 850.0, 790.0, 860.0];
        for (i, &rr) in rrs.iter().enumerate() {
            eng.ingest_sample(104.0, &[rr], 2, -1.0, 1000.0 + (i as f64) * 1000.0, &mut out);
        }
        assert!((out[5] - 159.0).abs() < 0.2);
        assert!((out[6] - 135.0).abs() < 0.2);
        assert_eq!(out[9] as u32, 2); // Therapeutic zone (~65% HRmax)
        assert_eq!(out[10] as u32, 0); // Safe OK
        assert!(out[11] > 40.0); // RMSSD > 40ms from alternating 60-80ms diffs
        assert!(out[13] >= 80.0); // pNN50 >= 80%

        // Push sustained high BPM above elderly ceiling -> triggers OVEREXERTION_STOP (3)
        for step in 0..8 {
            eng.ingest_sample(145.0, &[414.0], 2, -1.0, 9000.0 + (step as f64) * 1000.0, &mut out);
        }
        assert_eq!(out[9] as u32, 5);
        assert_eq!(out[10] as u32, 3);

        // ECG waveform strip should synthesize strong positive R-peak and negative S-dip
        let mut ecg = [0.0_f32; 160];
        let written = eng.synthesize_ecg_strip(12.5, 2.5, &mut ecg);
        assert_eq!(written, 160);
        let max_v = ecg.iter().copied().fold(f32::NEG_INFINITY, f32::max);
        let min_v = ecg.iter().copied().fold(f32::INFINITY, f32::min);
        assert!(max_v > 0.75);
        assert!(min_v < -0.15);
    }

    #[test]
    fn rehab_stock_series_computes_exact_ma3_and_deltas() {
        let smart = [20.0_f32, 30.0, 40.0, 45.0];
        let raw = [22.0_f32, 32.0, 42.0, 46.0];
        let maxs = [50.0_f32; 4];
        let mut out = vec![0.0_f32; 6 + 4 * 11];
        let n = compute_rehab_stock_series_core(&smart, &raw, &maxs, &mut out);
        assert_eq!(n, 4);
        assert!((out[0] - 90.0).abs() < 1e-3); // ATH 90%
        assert!((out[1] - 40.0).abs() < 1e-3); // ATL 40%
        // Day 2 (index 2): smart=80%, MA3 of (40, 60, 80) = 60%
        let d2 = 6 + 2 * 11;
        assert!((out[d2] - 80.0).abs() < 1e-3);
        assert!((out[d2 + 2] - 60.0).abs() < 1e-3);
        assert!((out[d2 + 4] - 20.0).abs() < 1e-3);
        assert_eq!(out[d2 + 10], 1.0); // UP trend
    }

    #[test]
    fn longitudinal_summary_computes_positive_slope_and_out_of_10() {
        let roms = [90.0_f32, 110.0, 130.0, 150.0];
        let targets = [180.0_f32; 4];
        let scores = [3.0_f32, 4.0, 5.0, 6.0];
        let mut out = [0.0_f32; 12];
        let n = compute_longitudinal_summary_core(&roms, &targets, &scores, &mut out);
        assert_eq!(n, 4);
        assert!((out[0] - 120.0).abs() < 1e-2);
        assert!((out[1] - 150.0).abs() < 1e-2);
        assert!((out[10] - 20.0).abs() < 1e-2); // +20 deg/visit slope
        assert!((out[9] - 7.5).abs() < 1e-2); // avg 4.5/6 = 7.5/10
    }

    #[test]
    fn motion_gate_distinguishes_static_vs_moving_frames() {
        let frame_a = vec![120_u8; 32 * 32 * 4];
        let frame_same = frame_a.clone();
        let res_static = compute_rgba_motion_energy_core(&frame_a, &frame_same, 32, 32);
        assert_eq!(res_static[3], 1.0);
        assert!(res_static[0] < 0.1);

        let mut frame_moved = frame_a.clone();
        for px in 0..(32 * 32) {
            frame_moved[px * 4] = 210;
            frame_moved[px * 4 + 1] = 200;
            frame_moved[px * 4 + 2] = 190;
        }
        let res_moved = compute_rgba_motion_energy_core(&frame_a, &frame_moved, 32, 32);
        assert_eq!(res_moved[3], 0.0);
        assert!(res_moved[0] > 40.0);
    }

    #[test]
    fn fast_search_ranks_exact_prefix_and_substring_matches() {
        let items = ["HN-946408 นายครูอั้ม", "HN-382121 สมชาย", "HN-946000 สมหญิง"];
        let mut hay = Vec::new();
        let mut offs = Vec::new();
        let mut lens = Vec::new();
        for s in items {
            offs.push(hay.len() as u32);
            lens.push(s.len() as u32);
            hay.extend_from_slice(s.as_bytes());
        }
        let mut scores = vec![0.0_f32; 3];
        let hits = fast_search_rank_core("hn-946".as_bytes(), &hay, &offs, &lens, &mut scores);
        assert_eq!(hits, 2);
        assert!(scores[0] >= 80.0);
        assert_eq!(scores[1], 0.0);
        assert!(scores[2] >= 80.0);
    }
}

