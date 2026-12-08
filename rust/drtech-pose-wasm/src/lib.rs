//! DR.TECH.CARE World-Class SIMD128 Rust WebAssembly 3D Pose & Clinical Safety Engine (`drtech-pose-wasm` v6.0)
//!
//! Zero external dependencies, zero-copy linear memory transfers, deterministic `f64` precision.
//! Compiled both as `cdylib` (`wasm32-unknown-unknown` + SIMD128 for 60FPS browser execution)
//! and `rlib` (linked directly into native Rust Edge Vision service at full x86_64 speed).
//!
//! Modules:
//! 1-4. Vectorized One-Euro Filter Bank, 3D 180-deg Arm & Compensation Guard, 21-pt Hand, Subject-Lock
//! 5-7. Predictive 3D Kalman Extrapolator, Arm-Identity Anti-Swap Stabilizer, Full 15-Exercise Solver
//! 8-10. 4-12 Hz Clinical Tremor Spectral DFT, Motion Smoothness (LDLJ 0-100), Fatigue & Bilateral Asymmetry
//! 11. (v5.0) Elderly Rapid Vertical-Drop / Fall / Chair-Slip Safety Guard (`fall_guard_*_wasm`)
//! 12. (v6.0) Zero-Lag Velocity-Adaptive Phase-Lead & 60-120FPS Sub-Frame Extrapolator (`realtime_pose_*_wasm`)
//! 13. (v7.0) Single-Call Unified Rehab Frame Pipeline, Minigame Hand-Choice Solver & 2D Cover-Crop Projector
//! 14. (v8.0) Rust SIMD128 Rehab Owner Continuity, Shadow-Recovery CLAHE, HSV Torso Lock & Anti-False-Lockout Fusion Engine
//! 15. (v9.0) Aspect-Invariant 0-90-180 deg Clinical Goniometer with Monocular Overhead Z-Debiasing,
//!     Anatomical Acromion-Head Closure, Top-Border Clip Rescue, Boundary-Exact ROM Smoother & Per-Rep Scorer
//! 16. (v10.0) Rust Mini-ByteTrack Multi-Person Patient Lock + Exact Hungarian Assignment + 48-D Torso Re-ID
//!     + Verified Owner Face Anchor & Bystander Shield (`bytetrack_lock_*_wasm`)

use std::f64::consts::PI;
use std::slice;

pub const POSE_ENGINE_VERSION: u32 = 1000;
const MISSING_RESET_MS: f64 = 500.0;

#[no_mangle]
pub extern "C" fn pose_engine_version() -> u32 {
    POSE_ENGINE_VERSION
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
fn angle_3d_deg(a: [f64; 3], b: [f64; 3], c: [f64; 3]) -> f64 {
    let ba = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    let bc = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
    let na = (ba[0] * ba[0] + ba[1] * ba[1] + ba[2] * ba[2]).sqrt();
    let nc = (bc[0] * bc[0] + bc[1] * bc[1] + bc[2] * bc[2]).sqrt();
    if na < 1e-7 || nc < 1e-7 {
        return 0.0;
    }
    let cos_t = clamp_f64((ba[0] * bc[0] + ba[1] * bc[1] + ba[2] * bc[2]) / (na * nc), -1.0, 1.0);
    cos_t.acos() * (180.0 / PI)
}

#[inline]
fn lm4(flat: &[f32], idx: usize) -> ([f64; 3], f64) {
    let base = idx * 4;
    (
        [flat[base] as f64, flat[base + 1] as f64, flat[base + 2] as f64],
        flat[base + 3] as f64,
    )
}

// ============================================================================
// 1. Vectorized Multi-Channel One-Euro Filter Bank (Pose 33-pt & Hand 21-pt)
// ============================================================================

#[derive(Clone)]
struct OneEuroChannel {
    initialized: bool,
    y_prev: f64,
    dx_initialized: bool,
    dx_prev: f64,
    raw_prev: f64,
    last_ts_ms: Option<f64>,
}

impl OneEuroChannel {
    fn new() -> Self {
        Self {
            initialized: false,
            y_prev: 0.0,
            dx_initialized: false,
            dx_prev: 0.0,
            raw_prev: 0.0,
            last_ts_ms: None,
        }
    }

    fn reset(&mut self) {
        self.initialized = false;
        self.y_prev = 0.0;
        self.dx_initialized = false;
        self.dx_prev = 0.0;
        self.raw_prev = 0.0;
        self.last_ts_ms = None;
    }

    #[inline]
    fn alpha(cutoff: f64, dt_sec: f64) -> f64 {
        let tau = 1.0 / (2.0 * PI * cutoff.max(1e-4));
        1.0 / (1.0 + tau / dt_sec.max(1e-4))
    }

    #[inline]
    fn filter(&mut self, value: f64, ts_ms: f64, min_cutoff: f64, beta: f64, d_cutoff: f64) -> f64 {
        let Some(prev_ts) = self.last_ts_ms else {
            self.last_ts_ms = Some(ts_ms);
            self.raw_prev = value;
            self.initialized = true;
            self.y_prev = value;
            return value;
        };
        if ts_ms <= prev_ts {
            return self.y_prev;
        }
        let dt_sec = ((ts_ms - prev_ts) / 1000.0).max(0.004);
        self.last_ts_ms = Some(ts_ms);

        let dx = (value - self.raw_prev) / dt_sec;
        self.raw_prev = value;

        let a_d = Self::alpha(d_cutoff, dt_sec);
        let edx = if !self.dx_initialized {
            self.dx_initialized = true;
            self.dx_prev = dx;
            dx
        } else {
            let y = a_d * dx + (1.0 - a_d) * self.dx_prev;
            self.dx_prev = y;
            y
        };

        let cutoff = min_cutoff + beta * edx.abs();
        let a_x = Self::alpha(cutoff, dt_sec);
        let y = a_x * value + (1.0 - a_x) * self.y_prev;
        self.y_prev = y;
        y
    }
}

pub struct OneEuroBank {
    channels: Vec<OneEuroChannel>,
    min_cutoff: f64,
    beta: f64,
    d_cutoff: f64,
    last_seen_ms: Option<f64>,
}

impl OneEuroBank {
    pub fn new(landmark_count: usize, min_cutoff: f64, beta: f64, d_cutoff: f64) -> Self {
        Self {
            channels: vec![OneEuroChannel::new(); landmark_count * 3],
            min_cutoff,
            beta,
            d_cutoff,
            last_seen_ms: None,
        }
    }

    pub fn reset(&mut self) {
        for ch in &mut self.channels {
            ch.reset();
        }
        self.last_seen_ms = None;
    }

    /// Filters packed `[x, y, z, vis]` landmarks in-place -> writes into `out_flat`.
    pub fn filter_landmarks_4(&mut self, in_flat: &[f32], out_flat: &mut [f32], ts_ms: f64) {
        if let Some(prev) = self.last_seen_ms {
            if ts_ms - prev > MISSING_RESET_MS {
                self.reset();
            }
        }
        self.last_seen_ms = Some(ts_ms);

        let n = (in_flat.len() / 4).min(out_flat.len() / 4);
        if self.channels.len() < n * 3 {
            self.channels.resize(n * 3, OneEuroChannel::new());
        }
        for i in 0..n {
            let b4 = i * 4;
            let b3 = i * 3;
            out_flat[b4] = self.channels[b3].filter(
                in_flat[b4] as f64,
                ts_ms,
                self.min_cutoff,
                self.beta,
                self.d_cutoff,
            ) as f32;
            out_flat[b4 + 1] = self.channels[b3 + 1].filter(
                in_flat[b4 + 1] as f64,
                ts_ms,
                self.min_cutoff,
                self.beta,
                self.d_cutoff,
            ) as f32;
            out_flat[b4 + 2] = self.channels[b3 + 2].filter(
                in_flat[b4 + 2] as f64,
                ts_ms,
                self.min_cutoff,
                self.beta,
                self.d_cutoff,
            ) as f32;
            out_flat[b4 + 3] = in_flat[b4 + 3];
        }
    }
}

#[no_mangle]
pub extern "C" fn pose_filter_create(
    landmark_count: usize,
    min_cutoff: f32,
    beta: f32,
    d_cutoff: f32,
) -> *mut OneEuroBank {
    Box::into_raw(Box::new(OneEuroBank::new(
        landmark_count,
        min_cutoff as f64,
        beta as f64,
        d_cutoff as f64,
    )))
}

#[no_mangle]
pub unsafe extern "C" fn pose_filter_reset(handle: *mut OneEuroBank) {
    if let Some(bank) = handle.as_mut() {
        bank.reset();
    }
}

#[no_mangle]
pub unsafe extern "C" fn pose_filter_step_wasm(
    handle: *mut OneEuroBank,
    in_ptr: *const f32,
    out_ptr: *mut f32,
    landmark_count: usize,
    ts_ms: f64,
) {
    let Some(bank) = handle.as_mut() else {
        return;
    };
    if in_ptr.is_null() || out_ptr.is_null() || landmark_count == 0 {
        return;
    }
    let Some(len) = checked_slice_len::<f32>(landmark_count, 4) else {
        return;
    };
    let in_s = slice::from_raw_parts(in_ptr, len);
    let out_s = slice::from_raw_parts_mut(out_ptr, len);
    bank.filter_landmarks_4(in_s, out_s, ts_ms);
}

#[no_mangle]
pub unsafe extern "C" fn pose_filter_free(handle: *mut OneEuroBank) {
    if !handle.is_null() {
        let _ = Box::from_raw(handle);
    }
}

// ============================================================================
// 2. 3D Arm Elevation (0..180 deg) & Elbow Biomechanics + Compensation Guard
// ============================================================================

/// Evaluates 3D upper-limb biomechanics & clinical compensations from 33 packed `[x,y,z,vis]` landmarks.
/// `side_code`: 0 = left, 1 = right, 2 = both.
/// Returns 10 floats:
/// `[0] arm_elevation_deg` (0..180)
/// `[1] left_arm_deg` (0..180)
/// `[2] right_arm_deg` (0..180)
/// `[3] left_elbow_deg` (0..180)
/// `[4] right_elbow_deg` (0..180)
/// `[5] trunk_tilt_deg` (0..90)
/// `[6] shoulder_hike_norm` (0..1)
/// `[7] trunk_lean_alert` (1 if > 14 deg)
/// `[8] shoulder_hike_alert` (1 if > 0.08)
/// `[9] abduction_plane_alert` (1 if expected_abduction && lateral_dx < 0.08 && depth_dz > 0.14)
pub fn analyze_arm_biomechanics_core(
    pose33_flat: &[f32],
    side_code: u32,
    expected_abduction: bool,
) -> [f32; 10] {
    if pose33_flat.len() < 25 * 4 {
        return [0.0; 10];
    }
    let (l_sh, l_sh_v) = lm4(pose33_flat, 11);
    let (r_sh, r_sh_v) = lm4(pose33_flat, 12);
    let (l_el, _) = lm4(pose33_flat, 13);
    let (r_el, _) = lm4(pose33_flat, 14);
    let (l_wr, _) = lm4(pose33_flat, 15);
    let (r_wr, _) = lm4(pose33_flat, 16);
    let (l_hip, l_hip_v) = lm4(pose33_flat, 23);
    let (r_hip, r_hip_v) = lm4(pose33_flat, 24);

    // Arm elevation relative to vertical torso axis (hip -> shoulder -> wrist/elbow)
    let left_arm = clamp_f64(angle_3d_deg(l_hip, l_sh, l_wr), 0.0, 180.0);
    let right_arm = clamp_f64(angle_3d_deg(r_hip, r_sh, r_wr), 0.0, 180.0);
    let left_elbow = clamp_f64(angle_3d_deg(l_sh, l_el, l_wr), 0.0, 180.0);
    let right_elbow = clamp_f64(angle_3d_deg(r_sh, r_el, r_wr), 0.0, 180.0);

    let arm_deg = match side_code {
        0 => left_arm,
        1 => right_arm,
        _ => left_arm.max(right_arm),
    };

    let mut trunk_tilt_deg = 0.0_f64;
    let mut shoulder_hike = 0.0_f64;
    if l_sh_v >= 0.45 && r_sh_v >= 0.45 {
        shoulder_hike = (l_sh[1] - r_sh[1]).abs();
        if l_hip_v >= 0.45 && r_hip_v >= 0.45 {
            let mid_sh_x = (l_sh[0] + r_sh[0]) * 0.5;
            let mid_sh_y = (l_sh[1] + r_sh[1]) * 0.5;
            let mid_hip_x = (l_hip[0] + r_hip[0]) * 0.5;
            let mid_hip_y = (l_hip[1] + r_hip[1]) * 0.5;
            trunk_tilt_deg =
                ((mid_sh_x - mid_hip_x).atan2((mid_hip_y - mid_sh_y).max(0.05)) * (180.0 / PI)).abs();
        }
    }

    let trunk_alert = trunk_tilt_deg > 14.0;
    let hike_alert = shoulder_hike > 0.08;

    let mut plane_alert = false;
    if expected_abduction {
        let (sh, wr) = if side_code == 0 { (l_sh, l_wr) } else { (r_sh, r_wr) };
        let lateral_dx = (wr[0] - sh[0]).abs();
        let depth_dz = (wr[2] - sh[2]).abs();
        if lateral_dx < 0.08 && depth_dz > 0.14 {
            plane_alert = true;
        }
    }

    [
        (arm_deg * 10.0).round() as f32 / 10.0,
        (left_arm * 10.0).round() as f32 / 10.0,
        (right_arm * 10.0).round() as f32 / 10.0,
        (left_elbow * 10.0).round() as f32 / 10.0,
        (right_elbow * 10.0).round() as f32 / 10.0,
        (trunk_tilt_deg * 10.0).round() as f32 / 10.0,
        (shoulder_hike * 1000.0).round() as f32 / 1000.0,
        if trunk_alert { 1.0 } else { 0.0 },
        if hike_alert { 1.0 } else { 0.0 },
        if plane_alert { 1.0 } else { 0.0 },
    ]
}

#[no_mangle]
pub unsafe extern "C" fn analyze_arm_biomechanics_3d_wasm(
    pose_ptr: *const f32,
    pose_f32_len: usize,
    side_code: u32,
    expected_abduction: u32,
    out_ptr: *mut f32,
) {
    if pose_ptr.is_null() || out_ptr.is_null() {
        return;
    }
    let pose = slice::from_raw_parts(pose_ptr, pose_f32_len);
    let res = analyze_arm_biomechanics_core(pose, side_code, expected_abduction != 0);
    slice::from_raw_parts_mut(out_ptr, 10).copy_from_slice(&res);
}

// ============================================================================
// 3. 21-pt Hand & Finger Biomechanics (Pinch, Finger Extension, Wrist ROM)
// ============================================================================

/// Analyzes 21 packed `[x,y,z]` hand landmarks (`63` floats).
/// Returns 6 floats:
/// `[0] finger_open_ratio_01` (0 = closed fist, 1 = fully splayed 5 fingers)
/// `[1] thumb_index_pinch_norm` (smaller = tighter pinch; < 0.28 = pinched!)
/// `[2] thumb_any_pinch_norm` (minimum thumb tip distance to index/middle/ring/pinky tips)
/// `[3] wrist_extension_deg` (0..90 deg)
/// `[4] is_pinching` (1.0 or 0.0)
/// `[5] is_hand_open` (1.0 or 0.0)
pub fn analyze_hand_21_core(hand21_flat: &[f32]) -> [f32; 6] {
    if hand21_flat.len() < 21 * 3 {
        return [0.0; 6];
    }
    let pt = |i: usize| -> [f64; 3] {
        [
            hand21_flat[i * 3] as f64,
            hand21_flat[i * 3 + 1] as f64,
            hand21_flat[i * 3 + 2] as f64,
        ]
    };
    let dist = |a: [f64; 3], b: [f64; 3]| -> f64 {
        let dx = a[0] - b[0];
        let dy = a[1] - b[1];
        let dz = a[2] - b[2];
        (dx * dx + dy * dy + dz * dz).sqrt()
    };

    let wrist = pt(0);
    let mid_mcp = pt(9);
    let palm_span = dist(wrist, mid_mcp).max(0.02);

    // 4 fingers extension ratio (tip-to-wrist / mcp-to-wrist)
    let pairs = [(5, 8), (9, 12), (13, 16), (17, 20)];
    let mut open_sum = 0.0_f64;
    for &(mcp, tip) in &pairs {
        let r = dist(wrist, pt(tip)) / dist(wrist, pt(mcp)).max(0.015);
        open_sum += clamp_f64((r - 1.05) / 0.85, 0.0, 1.0);
    }
    let finger_open = clamp_f64(open_sum / 4.0, 0.0, 1.0);

    let thumb_tip = pt(4);
    let pinch_index = dist(thumb_tip, pt(8)) / palm_span;
    let pinch_any = [8, 12, 16, 20]
        .iter()
        .map(|&tip| dist(thumb_tip, pt(tip)) / palm_span)
        .fold(f64::INFINITY, f64::min);

    // Wrist vertical extension angle from wrist -> middle MCP
    let dy = wrist[1] - mid_mcp[1];
    let dx = (mid_mcp[0] - wrist[0]).abs().max(1e-4);
    let wrist_deg = clamp_f64((dy.atan2(dx) * (180.0 / PI)).abs(), 0.0, 90.0);

    let is_pinching = pinch_any <= 0.30;
    let is_open = finger_open >= 0.72;

    [
        (finger_open * 1000.0).round() as f32 / 1000.0,
        (pinch_index * 1000.0).round() as f32 / 1000.0,
        (pinch_any * 1000.0).round() as f32 / 1000.0,
        (wrist_deg * 10.0).round() as f32 / 10.0,
        if is_pinching { 1.0 } else { 0.0 },
        if is_open { 1.0 } else { 0.0 },
    ]
}

#[no_mangle]
pub unsafe extern "C" fn analyze_hand_21_wasm(hand_ptr: *const f32, out_ptr: *mut f32) {
    if hand_ptr.is_null() || out_ptr.is_null() {
        return;
    }
    let hand = slice::from_raw_parts(hand_ptr, 21 * 3);
    let res = analyze_hand_21_core(hand);
    slice::from_raw_parts_mut(out_ptr, 6).copy_from_slice(&res);
}

// ============================================================================
// 4. Multi-Person Subject-Lock Selector (Locks Elderly Patient, Rejects Passers-By)
// ============================================================================

/// Selects the best matching person index among `person_count` poses (each `33 * 4` floats)
/// relative to locked torso anchor `(lock_cx, lock_cy, lock_scale)`. Returns index or `-1`.
#[no_mangle]
pub unsafe extern "C" fn select_locked_subject_wasm(
    poses_ptr: *const f32,
    person_count: usize,
    lock_cx: f32,
    lock_cy: f32,
    lock_scale: f32,
) -> i32 {
    if poses_ptr.is_null() || person_count == 0 {
        return -1;
    }
    let stride = 33 * 4;
    let Some(total) = checked_slice_len::<f32>(person_count, stride) else {
        return -1;
    };
    let poses = slice::from_raw_parts(poses_ptr, total);
    let has_lock = lock_scale > 0.01;
    let mut best_idx = -1_i32;
    let mut best_cost = f64::INFINITY;

    for i in 0..person_count {
        let p = &poses[(i * stride)..((i + 1) * stride)];
        let (l_sh, lv) = lm4(p, 11);
        let (r_sh, rv) = lm4(p, 12);
        if lv < 0.25 && rv < 0.25 {
            continue;
        }
        let cx = (l_sh[0] + r_sh[0]) * 0.5;
        let cy = (l_sh[1] + r_sh[1]) * 0.5;
        let scale = ((l_sh[0] - r_sh[0]).hypot(l_sh[1] - r_sh[1])).max(0.02);

        let cost = if has_lock {
            let pos_err = (cx - lock_cx as f64).hypot(cy - lock_cy as f64);
            let scale_err = ((scale - lock_scale as f64) / lock_scale.max(0.05) as f64).abs();
            pos_err * 2.0 + scale_err * 0.65
        } else {
            // Without lock yet, prefer largest centered subject
            let center_err = (cx - 0.5).hypot(cy - 0.45);
            center_err - scale * 0.8
        };

        if cost < best_cost {
            best_cost = cost;
            best_idx = i as i32;
        }
    }
    best_idx
}

// ============================================================================
// 5. (v3.0) Predictive 3D Constant-Velocity Kalman Extrapolator
// ============================================================================

#[derive(Clone)]
struct KalmanAxis1D {
    initialized: bool,
    pos: f64,
    vel: f64,
    p00: f64,
    p01: f64,
    p10: f64,
    p11: f64,
    last_ts_ms: Option<f64>,
}

impl KalmanAxis1D {
    fn new() -> Self {
        Self {
            initialized: false,
            pos: 0.0,
            vel: 0.0,
            p00: 1.0,
            p01: 0.0,
            p10: 0.0,
            p11: 1.0,
            last_ts_ms: None,
        }
    }

    fn reset(&mut self) {
        self.initialized = false;
        self.pos = 0.0;
        self.vel = 0.0;
        self.p00 = 1.0;
        self.p01 = 0.0;
        self.p10 = 0.0;
        self.p11 = 1.0;
        self.last_ts_ms = None;
    }

    /// Constant-velocity 2-state Kalman update + look-ahead extrapolation by `lead_sec`.
    fn step(&mut self, z_meas: f64, ts_ms: f64, q_proc: f64, r_meas: f64, lead_sec: f64) -> f64 {
        if !z_meas.is_finite() {
            return self.pos;
        }
        let reset_gap = match self.last_ts_ms {
            Some(prev) => !self.initialized || (ts_ms - prev) > MISSING_RESET_MS || ts_ms < prev,
            None => true,
        };
        if reset_gap {
            self.initialized = true;
            self.pos = z_meas;
            self.vel = 0.0;
            self.p00 = r_meas.max(1e-4);
            self.p01 = 0.0;
            self.p10 = 0.0;
            self.p11 = 2.5;
            self.last_ts_ms = Some(ts_ms);
            return z_meas;
        }

        let dt = ((ts_ms - self.last_ts_ms.unwrap_or(ts_ms)) * 0.001).clamp(1.0 / 240.0, 0.25);
        self.last_ts_ms = Some(ts_ms);

        // Predict: x_k|k-1 = F * x_{k-1}
        let pred_pos = self.pos + self.vel * dt;
        let pred_vel = self.vel;

        // Predict covariance: P_k|k-1 = F P F^T + Q
        let dt2 = dt * dt;
        let dt3 = dt2 * dt;
        let dt4 = dt2 * dt2;
        let q_pos = 0.25 * dt4 * q_proc;
        let q_cross = 0.5 * dt3 * q_proc;
        let q_vel = dt2 * q_proc;

        let pp00 = self.p00 + dt * (self.p10 + self.p01) + dt2 * self.p11 + q_pos;
        let pp01 = self.p01 + dt * self.p11 + q_cross;
        let pp10 = self.p10 + dt * self.p11 + q_cross;
        let pp11 = self.p11 + q_vel;

        // Innovation & Kalman Gain
        let innov = z_meas - pred_pos;
        let s = (pp00 + r_meas.max(1e-6)).max(1e-9);
        let k0 = clamp_f64(pp00 / s, 0.08, 0.96);
        let k1 = clamp_f64(pp10 / s, 0.0, 60.0);

        self.pos = pred_pos + k0 * innov;
        // Clamp velocity so sudden landmark occlusion spikes cannot fling extrapolated pose
        self.vel = clamp_f64(pred_vel + k1 * innov, -2.5, 2.5);

        self.p00 = ((1.0 - k0) * pp00).max(1e-7);
        self.p01 = (1.0 - k0) * pp01;
        self.p10 = (pp10 - k1 * pp00).max(-20.0);
        self.p11 = (pp11 - k1 * pp01).max(1e-7);

        let safe_lead = clamp_f64(lead_sec, 0.0, 0.060);
        self.pos + self.vel * safe_lead
    }
}

/// Multi-landmark 3D Predictive Kalman Extrapolator Bank (eliminates ~25-33ms camera latency).
pub struct PoseKalmanBank {
    count: usize,
    q_proc: f64,
    r_meas: f64,
    axes: Vec<[KalmanAxis1D; 3]>,
}

impl PoseKalmanBank {
    pub fn new(landmark_count: usize, process_noise: f64, meas_noise: f64) -> Self {
        let count = landmark_count.clamp(1, 64);
        let axes = (0..count)
            .map(|_| [KalmanAxis1D::new(), KalmanAxis1D::new(), KalmanAxis1D::new()])
            .collect();
        Self {
            count,
            q_proc: process_noise.clamp(0.01, 500.0),
            r_meas: meas_noise.clamp(1e-5, 1.0),
            axes,
        }
    }

    pub fn reset(&mut self) {
        for lm in &mut self.axes {
            lm[0].reset();
            lm[1].reset();
            lm[2].reset();
        }
    }

    /// Filters & extrapolates packed `[x, y, z, visibility]` landmarks ahead by `lead_ms`.
    pub fn step_landmarks_4(&mut self, input: &[f32], output: &mut [f32], ts_ms: f64, lead_ms: f64) {
        let n = self.count.min(input.len() / 4).min(output.len() / 4);
        let lead_sec = (lead_ms * 0.001).clamp(0.0, 0.060);
        for i in 0..n {
            let b = i * 4;
            let vis = input[b + 3];
            let effective_lead = if vis >= 0.35 { lead_sec } else { 0.0 };
            output[b] = self.axes[i][0].step(input[b] as f64, ts_ms, self.q_proc, self.r_meas, effective_lead) as f32;
            output[b + 1] = self.axes[i][1].step(input[b + 1] as f64, ts_ms, self.q_proc, self.r_meas, effective_lead) as f32;
            output[b + 2] = self.axes[i][2].step(input[b + 2] as f64, ts_ms, self.q_proc, self.r_meas, effective_lead) as f32;
            output[b + 3] = vis;
        }
    }
}

#[no_mangle]
pub extern "C" fn pose_kalman_create(
    landmark_count: usize,
    process_noise: f32,
    meas_noise: f32,
) -> *mut PoseKalmanBank {
    Box::into_raw(Box::new(PoseKalmanBank::new(
        landmark_count,
        process_noise as f64,
        meas_noise as f64,
    )))
}

#[no_mangle]
pub unsafe extern "C" fn pose_kalman_reset(handle: *mut PoseKalmanBank) {
    if let Some(bank) = handle.as_mut() {
        bank.reset();
    }
}

#[no_mangle]
pub unsafe extern "C" fn pose_kalman_step_wasm(
    handle: *mut PoseKalmanBank,
    in_ptr: *const f32,
    out_ptr: *mut f32,
    landmark_count: usize,
    ts_ms: f64,
    lead_ms: f32,
) {
    let Some(bank) = handle.as_mut() else {
        return;
    };
    if in_ptr.is_null() || out_ptr.is_null() || landmark_count == 0 {
        return;
    }
    let Some(len) = checked_slice_len::<f32>(landmark_count, 4) else {
        return;
    };
    let inp = slice::from_raw_parts(in_ptr, len);
    let out = slice::from_raw_parts_mut(out_ptr, len);
    bank.step_landmarks_4(inp, out, ts_ms, lead_ms as f64);
}

#[no_mangle]
pub unsafe extern "C" fn pose_kalman_free(handle: *mut PoseKalmanBank) {
    if !handle.is_null() {
        let _ = Box::from_raw(handle);
    }
}

// ============================================================================
// 6. (v3.0) Arm-Identity Anti-Swap Stabilizer (Midline Crossing Guard)
// ============================================================================

/// Prevents left/right elbow (`13,14`), wrist (`15,16`), and palm extremities (`17..22`)
/// from flipping identity during cross-body reaches or overhead crossings.
/// Returns bitmask: `bit 0` = elbows unswapped, `bit 1` = wrists+hands unswapped.
pub fn stabilize_arm_identity_core(
    current: &[f32],
    previous: &[f32],
    output: &mut [f32],
) -> i32 {
    let len = current.len().min(output.len());
    output[..len].copy_from_slice(&current[..len]);
    let lm_count = len / 4;
    if lm_count < 17 || previous.len() < 17 * 4 {
        return 0;
    }

    let (l_sh, _) = lm4(output, 11);
    let (r_sh, _) = lm4(output, 12);
    let sh_span = (r_sh[0] - l_sh[0]).hypot(r_sh[1] - l_sh[1]);
    let swap_margin = clamp_f64(sh_span * 0.35, 0.05, 0.12);

    let is_reliable = |buf: &[f32], idx: usize| -> bool {
        let b = idx * 4;
        buf[b].is_finite() && buf[b + 1].is_finite() && buf[b + 3] >= 0.25
    };

    let swap_pair = |buf: &mut [f32], l_idx: usize, r_idx: usize| {
        let lb = l_idx * 4;
        let rb = r_idx * 4;
        for k in 0..4 {
            buf.swap(lb + k, rb + k);
        }
    };

    let mut check_and_fix = |l_idx: usize, r_idx: usize| -> bool {
        if !is_reliable(output, l_idx)
            || !is_reliable(output, r_idx)
            || !is_reliable(previous, l_idx)
            || !is_reliable(previous, r_idx)
        {
            return false;
        }
        let (cur_l, _) = lm4(output, l_idx);
        let (cur_r, _) = lm4(output, r_idx);
        let (prev_l, _) = lm4(previous, l_idx);
        let (prev_r, _) = lm4(previous, r_idx);

        let normal_cost = (cur_l[0] - prev_l[0]).hypot(cur_l[1] - prev_l[1])
            + (cur_r[0] - prev_r[0]).hypot(cur_r[1] - prev_r[1]);
        let swapped_cost = (cur_l[0] - prev_r[0]).hypot(cur_l[1] - prev_r[1])
            + (cur_r[0] - prev_l[0]).hypot(cur_r[1] - prev_l[1]);

        if swapped_cost + swap_margin < normal_cost {
            swap_pair(output, l_idx, r_idx);
            true
        } else {
            false
        }
    };

    let mut flags = 0_i32;
    if check_and_fix(13, 14) {
        flags |= 1;
    }
    if check_and_fix(15, 16) {
        flags |= 2;
        if lm_count >= 23 {
            swap_pair(output, 17, 18);
            swap_pair(output, 19, 20);
            swap_pair(output, 21, 22);
        }
    }
    flags
}

#[no_mangle]
pub unsafe extern "C" fn stabilize_arm_identity_wasm(
    current_ptr: *const f32,
    prev_ptr: *const f32,
    out_ptr: *mut f32,
    landmark_count: usize,
) -> i32 {
    if current_ptr.is_null() || prev_ptr.is_null() || out_ptr.is_null() || landmark_count < 17 {
        return 0;
    }
    let Some(len) = checked_slice_len::<f32>(landmark_count, 4) else {
        return 0;
    };
    let cur = slice::from_raw_parts(current_ptr, len);
    let prev = slice::from_raw_parts(prev_ptr, len);
    let out = slice::from_raw_parts_mut(out_ptr, len);
    stabilize_arm_identity_core(cur, prev, out)
}

// ============================================================================
// 7. (v3.0) Full 15-Exercise Elderly Biomechanics Solver
//    8 Arm Exercises Targeting 180 deg + 7 Clinical Non-Arm Exercises
// ============================================================================

/// Exercise ID mapping matching `CLINICAL_EXERCISES` (`packages/pose-engine/src/exercises.config.ts`):
/// - `0`: ELDERLY_SH_FLEX (180 deg arm)
/// - `1`: ELDERLY_SH_ABD (180 deg arm)
/// - `2`: ELDERLY_CROSS_BODY (180 deg arm)
/// - `3`: ELDERLY_SH_ROT (65 deg shoulder rotation)
/// - `4`: ELDERLY_SCAP_PROTRACT (180 deg arm)
/// - `5`: ELDERLY_ELB_FLEX_EXT (180 deg arm)
/// - `6`: ELDERLY_HAND_TO_HEAD (180 deg arm)
/// - `7`: ELDERLY_FOREARM_TURN (80 deg forearm turn)
/// - `8`: ELDERLY_WRIST_FINGER (70 deg wrist/finger)
/// - `9`: ELDERLY_THUMB_PINCH (60 deg thumb pinch)
/// - `10`: ELDERLY_CLASPED_ARM_RAISE (180 deg bilateral arm)
/// - `11`: ELDERLY_CLASPED_FORWARD_PUSH (180 deg bilateral arm push)
/// - `12`: MOPH_NECK_TILT (35 deg lateral neck stretch)
/// - `13`: MOPH_NECK_TURN (50 deg neck rotation)
/// - `14`: MOPH_SHOULDER_SHRUG_ROLL (45 deg shoulder shrug & roll)
///
/// Output 6 floats:
/// `[0] measured_deg`
/// `[1] target_rom_deg`
/// `[2] completion_pct` (`0..100`)
/// `[3] trunk_tilt_deg`
/// `[4] is_arm_180` (`1.0` for the 8 arm 180-deg exercises, else `0.0`)
/// `[5] form_valid` (`1.0` if posture & trunk within safe elderly threshold)
pub fn solve_elderly_exercise_15_core(
    pose_flat: &[f32],
    hand_flat: Option<&[f32]>,
    exercise_id: u32,
    side_code: u32,
) -> [f32; 6] {
    if pose_flat.len() < 25 * 4 {
        return [0.0; 6];
    }

    let arm = analyze_arm_biomechanics_core(pose_flat, side_code, exercise_id == 1);
    let trunk_tilt = arm[5] as f64;
    let trunk_ok = arm[7] < 0.5;

    let (nose, _) = lm4(pose_flat, 0);
    let (l_ear, _) = lm4(pose_flat, 7);
    let (r_ear, _) = lm4(pose_flat, 8);
    let (l_sh, _) = lm4(pose_flat, 11);
    let (r_sh, _) = lm4(pose_flat, 12);
    let (l_el, _) = lm4(pose_flat, 13);
    let (r_el, _) = lm4(pose_flat, 14);
    let (l_wr, _) = lm4(pose_flat, 15);
    let (r_wr, _) = lm4(pose_flat, 16);

    let sh_span = (l_sh[0] - r_sh[0]).hypot(l_sh[1] - r_sh[1]).max(0.06);
    let active_is_left = side_code == 0;
    let active_sh = if active_is_left { l_sh } else { r_sh };
    let opp_sh = if active_is_left { r_sh } else { l_sh };
    let active_el = if active_is_left { l_el } else { r_el };
    let active_wr = if active_is_left { l_wr } else { r_wr };
    let active_arm_deg = if side_code == 0 {
        arm[1] as f64
    } else if side_code == 1 {
        arm[2] as f64
    } else {
        (arm[1] as f64).min(arm[2] as f64)
    };
    let active_elbow_deg = if side_code == 0 {
        arm[3] as f64
    } else if side_code == 1 {
        arm[4] as f64
    } else {
        (arm[3] as f64).min(arm[4] as f64)
    };

    let (measured_deg, target_rom_deg, is_arm_180): (f64, f64, bool) = match exercise_id {
        // 0: ELDERLY_SH_FLEX (180 deg) & 1: ELDERLY_SH_ABD (180 deg)
        0 | 1 => (active_arm_deg, 180.0, true),

        // 2: ELDERLY_CROSS_BODY (180 deg) — reach wrist across chest toward opposite shoulder
        2 => {
            let dist_to_opp = (active_wr[0] - opp_sh[0]).hypot(active_wr[1] - opp_sh[1]);
            let cross_progress = clamp_f64(1.0 - (dist_to_opp / (sh_span * 1.45)), 0.0, 1.0);
            let deg = (cross_progress * 180.0).max(active_arm_deg * 0.65);
            (clamp_f64(deg, 0.0, 180.0), 180.0, true)
        }

        // 3: ELDERLY_SH_ROT (65 deg clinical target) — elbow tucked, forearm lateral sweep
        3 => {
            let forearm_dx = (active_wr[0] - active_el[0]).abs();
            let forearm_len = (active_wr[0] - active_el[0])
                .hypot(active_wr[1] - active_el[1])
                .max(0.04);
            let rot_deg = clamp_f64((forearm_dx / forearm_len).asin() * (180.0 / PI), 0.0, 80.0);
            (rot_deg, 65.0, false)
        }

        // 4: ELDERLY_SCAP_PROTRACT (180 deg) — chest-level straight forward push
        4 => {
            let lift_component = clamp_f64(active_arm_deg / 95.0, 0.0, 1.0);
            let straight_component = clamp_f64((active_elbow_deg - 90.0) / 85.0, 0.0, 1.0);
            let deg = (0.45 * lift_component + 0.55 * straight_component) * 180.0;
            (clamp_f64(deg, 0.0, 180.0), 180.0, true)
        }

        // 5: ELDERLY_ELB_FLEX_EXT (180 deg) — elbow flexion ROM (fully folded ~35 deg -> 180 deg ROM)
        5 => {
            let flexion_rom = clamp_f64(((168.0 - active_elbow_deg) / 128.0) * 180.0, 0.0, 180.0);
            (flexion_rom, 180.0, true)
        }

        // 6: ELDERLY_HAND_TO_HEAD (180 deg) — hand lifted to crown/ear without neck flexion
        6 => {
            let head_crown = [nose[0], nose[1] - sh_span * 0.35];
            let dist_head = (active_wr[0] - head_crown[0]).hypot(active_wr[1] - head_crown[1]);
            let proximity = clamp_f64(1.0 - dist_head / (sh_span * 1.9), 0.0, 1.0);
            let deg = (proximity * 180.0).max(active_arm_deg);
            (clamp_f64(deg, 0.0, 180.0), 180.0, true)
        }

        // 7: ELDERLY_FOREARM_TURN (80 deg) — palm pronation/supination roll
        7 => {
            let roll_deg = if let Some(hand) = hand_flat.filter(|h| h.len() >= 21 * 3) {
                let dx = (hand[17 * 3] - hand[5 * 3]) as f64;
                let dy = (hand[17 * 3 + 1] - hand[5 * 3 + 1]) as f64;
                clamp_f64(dy.atan2(dx).abs() * (180.0 / PI), 0.0, 90.0)
            } else if pose_flat.len() >= 21 * 4 {
                let (idx_p, _) = lm4(pose_flat, if active_is_left { 19 } else { 20 });
                let (pnk_p, _) = lm4(pose_flat, if active_is_left { 17 } else { 18 });
                clamp_f64(
                    (idx_p[1] - pnk_p[1]).atan2(idx_p[0] - pnk_p[0]).abs() * (180.0 / PI),
                    0.0,
                    90.0,
                )
            } else {
                0.0
            };
            (roll_deg, 80.0, false)
        }

        // 8: ELDERLY_WRIST_FINGER (70 deg) — wrist extension + 5-finger wide spread
        8 => {
            let deg = if let Some(hand) = hand_flat.filter(|h| h.len() >= 21 * 3) {
                let hr = analyze_hand_21_core(hand);
                clamp_f64(hr[0] as f64 * 62.0 + (hr[3] as f64 * 0.25), 0.0, 85.0)
            } else {
                0.0
            };
            (deg, 70.0, false)
        }

        // 9: ELDERLY_THUMB_PINCH (60 deg) — fine thumb-to-finger pinch closeness
        9 => {
            let deg = if let Some(hand) = hand_flat.filter(|h| h.len() >= 21 * 3) {
                let hr = analyze_hand_21_core(hand);
                let closeness = clamp_f64(1.0 - (hr[2] as f64 / 0.85), 0.0, 1.0);
                clamp_f64(closeness * 72.0, 0.0, 75.0)
            } else {
                0.0
            };
            (deg, 60.0, false)
        }

        // 10: ELDERLY_CLASPED_ARM_RAISE (180 deg bilateral)
        10 => {
            let bilateral_arm = (arm[1] as f64).min(arm[2] as f64);
            (clamp_f64(bilateral_arm, 0.0, 180.0), 180.0, true)
        }

        // 11: ELDERLY_CLASPED_FORWARD_PUSH (180 deg bilateral forward elbow push)
        11 => {
            let min_elbow = (arm[3] as f64).min(arm[4] as f64);
            let min_arm = (arm[1] as f64).min(arm[2] as f64);
            let push_deg = if min_arm >= 45.0 {
                min_elbow
            } else {
                min_elbow * clamp_f64(min_arm / 45.0, 0.0, 1.0)
            };
            (clamp_f64(push_deg, 0.0, 180.0), 180.0, true)
        }

        // 12: MOPH_NECK_TILT (35 deg lateral neck stretch)
        12 => {
            let ear_dx = (r_ear[0] - l_ear[0]).abs().max(1e-4);
            let ear_dy = (r_ear[1] - l_ear[1]).abs();
            let ear_tilt = ear_dy.atan2(ear_dx) * (180.0 / PI);
            let sh_mid = [(l_sh[0] + r_sh[0]) * 0.5, (l_sh[1] + r_sh[1]) * 0.5];
            let neck_dx = (nose[0] - sh_mid[0]).abs();
            let neck_dy = (sh_mid[1] - nose[1]).max(0.03);
            let head_tilt = neck_dx.atan2(neck_dy) * (180.0 / PI);
            let deg = clamp_f64(ear_tilt.max(head_tilt), 0.0, 50.0);
            (deg, 35.0, false)
        }

        // 13: MOPH_NECK_TURN (50 deg horizontal cervical yaw)
        13 => {
            let ear_mid_x = (l_ear[0] + r_ear[0]) * 0.5;
            let ear_span = (l_ear[0] - r_ear[0]).abs().max(0.04);
            let yaw_ratio = clamp_f64((nose[0] - ear_mid_x).abs() / (ear_span * 0.5), 0.0, 1.3);
            let deg = clamp_f64(yaw_ratio * 58.0, 0.0, 70.0);
            (deg, 50.0, false)
        }

        // 14: MOPH_SHOULDER_SHRUG_ROLL (45 deg scapular elevation)
        14 => {
            let ear_mid_y = (l_ear[1] + r_ear[1]) * 0.5;
            let sh_mid_y = (l_sh[1] + r_sh[1]) * 0.5;
            let gap_ratio = (sh_mid_y - ear_mid_y) / sh_span;
            // Typical resting ear-to-shoulder vertical ratio ~0.68; full shrug compresses toward ~0.35
            let shrug_norm = clamp_f64((0.68 - gap_ratio) / 0.30, 0.0, 1.25);
            let deg = clamp_f64(shrug_norm * 48.0, 0.0, 60.0);
            (deg, 45.0, false)
        }

        _ => (active_arm_deg, 180.0, true),
    };

    let _ = active_sh; // kept for symmetry clarity
    let completion_pct = clamp_f64((measured_deg / target_rom_deg.max(1.0)) * 100.0, 0.0, 100.0);
    let form_valid = if trunk_ok { 1.0 } else { 0.0 };

    [
        ((measured_deg * 10.0).round() / 10.0) as f32,
        target_rom_deg as f32,
        ((completion_pct * 10.0).round() / 10.0) as f32,
        ((trunk_tilt * 10.0).round() / 10.0) as f32,
        if is_arm_180 { 1.0 } else { 0.0 },
        form_valid,
    ]
}

#[no_mangle]
pub unsafe extern "C" fn solve_elderly_exercise_15_wasm(
    pose_ptr: *const f32,
    pose_f32_len: usize,
    hand_ptr: *const f32,
    hand_f32_len: usize,
    exercise_id: u32,
    side_code: u32,
    out_ptr: *mut f32,
) {
    if pose_ptr.is_null() || out_ptr.is_null() || pose_f32_len < 25 * 4 {
        return;
    }
    let pose = slice::from_raw_parts(pose_ptr, pose_f32_len);
    let hand = if !hand_ptr.is_null() && hand_f32_len >= 21 * 3 {
        Some(slice::from_raw_parts(hand_ptr, hand_f32_len))
    } else {
        None
    };
    let res = solve_elderly_exercise_15_core(pose, hand, exercise_id, side_code);
    slice::from_raw_parts_mut(out_ptr, 6).copy_from_slice(&res);
}

// ============================================================================
// 8. (v4.0) 4-12 Hz Clinical Tremor Spectral DFT Detector
// ============================================================================

/// Detects physiological/pathological limb tremor in the 4.0-12.0 Hz clinical band
/// (Parkinsonian 4-6 Hz & Essential/Action 6-12 Hz) from packed `(value, ts_ms)` samples.
/// Removes voluntary slow arm movement via moving-average high-pass filter before Non-Uniform DFT.
///
/// Output 5 floats: `[peak_hz, tremor_rms, snr_db, severity_01, tremor_detected]`
pub fn analyze_tremor_fft_core(
    samples_flat: &[f32],
    sample_count: usize,
    min_rms_threshold: f32,
) -> [f32; 5] {
    if sample_count < 24 || samples_flat.len() < sample_count * 2 {
        return [0.0; 5];
    }

    let t0 = samples_flat[1] as f64;
    let mut times = Vec::with_capacity(sample_count);
    let mut vals = Vec::with_capacity(sample_count);
    for i in 0..sample_count {
        let v = samples_flat[i * 2] as f64;
        let ts = samples_flat[i * 2 + 1] as f64;
        if v.is_finite() && ts.is_finite() {
            times.push((ts - t0) * 0.001);
            vals.push(v);
        }
    }
    let n = times.len();
    if n < 24 {
        return [0.0; 5];
    }
    let dur = times[n - 1] - times[0];
    if !dur.is_finite() || dur < 0.8 || dur > 30.0 {
        return [0.0; 5];
    }
    let avg_fs = (n as f64 - 1.0) / dur;
    if avg_fs < 18.0 {
        // Nyquist too low to resolve up to 9-12 Hz reliably
        return [0.0; 5];
    }

    // High-pass subtract ~280ms centered moving average (strips slow voluntary rehab motion < 3 Hz).
    // Exclude asymmetric boundary windows when enough samples exist so steep voluntary ramp starts/ends
    // never inject artificial moving-average edge spikes into the 4-12 Hz tremor band.
    let half_win = ((avg_fs * 0.14).round() as usize).clamp(2, 12);
    let trim = if n > half_win * 2 + 16 { half_win } else { 0 };
    let interior_len = n - trim * 2;
    let mut hp = Vec::with_capacity(interior_len);
    let mut hp_times = Vec::with_capacity(interior_len);
    let mut sq_sum = 0.0_f64;
    for i in trim..(n - trim) {
        let lo = i.saturating_sub(half_win);
        let hi = (i + half_win + 1).min(n);
        let mut s = 0.0_f64;
        for &x in &vals[lo..hi] {
            s += x;
        }
        let baseline = s / (hi - lo) as f64;
        let r = vals[i] - baseline;
        hp.push(r);
        hp_times.push(times[i]);
        sq_sum += r * r;
    }
    let m = hp.len();
    let rms = (sq_sum / m as f64).sqrt();
    if !rms.is_finite() || rms < 1e-6 {
        return [0.0; 5];
    }

    let nf = m as f64;
    let inv_n1 = 1.0 / (m - 1).max(1) as f64;
    let mut windowed = Vec::with_capacity(m);
    for i in 0..m {
        let hann = 0.5 * (1.0 - (2.0 * PI * (i as f64) * inv_n1).cos());
        windowed.push((hp[i] / rms) * hann);
    }

    // Evaluate 4.0..12.0 Hz in 0.25 Hz steps (33 bins), capped cleanly below 0.45 * Nyquist
    const BINS: usize = 33;
    let max_valid_hz = (avg_fs * 0.45).min(12.0);
    let mut power = [0.0_f64; BINS];
    let mut peak_bin = 0_usize;
    let mut peak_power = -1.0_f64;
    let mut active_bins = 0_usize;

    for b in 0..BINS {
        let hz = 4.0 + (b as f64) * 0.25;
        if hz > max_valid_hz {
            break;
        }
        active_bins = b + 1;
        let omega = 2.0 * PI * hz;
        let mut re = 0.0_f64;
        let mut im = 0.0_f64;
        for i in 0..m {
            let ph = omega * hp_times[i];
            let x = windowed[i];
            re += x * ph.cos();
            im -= x * ph.sin();
        }
        let p = (re * re + im * im) / (nf * nf);
        power[b] = p;
        if p > peak_power {
            peak_power = p;
            peak_bin = b;
        }
    }
    if active_bins < 8 || peak_power <= 1e-12 {
        return [0.0; 5];
    }

    let peak_hz = 4.0 + (peak_bin as f64) * 0.25;
    let mut noise_sum = 0.0_f64;
    let mut noise_cnt = 0_usize;
    for b in 0..active_bins {
        if b.abs_diff(peak_bin) > 2 {
            noise_sum += power[b];
            noise_cnt += 1;
        }
    }
    let noise_mean = if noise_cnt > 0 {
        (noise_sum / noise_cnt as f64).max(1e-12)
    } else {
        1e-12
    };
    let snr_db = clamp_f64(10.0 * (peak_power / noise_mean).log10(), -10.0, 40.0);
    let min_rms = (min_rms_threshold as f64).max(1e-4);
    // True in-band sinusoidal RMS (Hann-normalized tone has peak_power ~= 0.125 -> sqrt(p * 8) ~= 1.0):
    // strips slow 0.3-1.5 Hz voluntary arm-raise curvature leakage cleanly from 4-12 Hz pathological tremor.
    let in_band_rms = rms * (peak_power * 8.0).min(1.0).sqrt();
    let detected =
        snr_db >= 5.0 && peak_power >= 0.025 && in_band_rms >= min_rms && (4.0..=12.0).contains(&peak_hz);
    let severity = if detected {
        clamp_f64((in_band_rms / (min_rms * 4.0)) * 0.65 + (snr_db / 20.0) * 0.35, 0.1, 1.0)
    } else {
        clamp_f64((in_band_rms / (min_rms * 6.0)) * 0.25, 0.0, 0.25)
    };

    [
        ((peak_hz * 100.0).round() / 100.0) as f32,
        ((in_band_rms * 1000.0).round() / 1000.0) as f32,
        ((snr_db * 100.0).round() / 100.0) as f32,
        ((severity * 1000.0).round() / 1000.0) as f32,
        if detected { 1.0 } else { 0.0 },
    ]
}

#[no_mangle]
pub unsafe extern "C" fn analyze_tremor_fft_wasm(
    samples_ptr: *const f32,
    sample_count: usize,
    min_rms_threshold: f32,
    out_ptr: *mut f32,
) {
    if samples_ptr.is_null() || out_ptr.is_null() || sample_count < 24 {
        return;
    }
    let Some(flat_len) = checked_slice_len::<f32>(sample_count, 2) else {
        return;
    };
    let flat = slice::from_raw_parts(samples_ptr, flat_len);
    let res = analyze_tremor_fft_core(flat, sample_count, min_rms_threshold);
    slice::from_raw_parts_mut(out_ptr, 5).copy_from_slice(&res);
}

// ============================================================================
// 9. (v4.0) Clinical Motion Smoothness (Log-Dimensionless Jerk, 0-100)
// ============================================================================

/// Evaluates clinical movement fluidity from packed `(angle_deg, ts_ms)` trajectory.
/// Uses Normalized Log-Dimensionless Jerk (LDLJ) + sub-movement peak counting.
///
/// Output 5 floats:
/// `[smoothness_0_100, log_dimensionless_jerk, mean_vel_deg_s, peak_vel_deg_s, submovement_peaks]`
pub fn analyze_motion_smoothness_core(samples_flat: &[f32], sample_count: usize) -> [f32; 5] {
    if sample_count < 8 || samples_flat.len() < sample_count * 2 {
        return [0.0; 5];
    }

    let t0 = samples_flat[1] as f64;
    let mut t = Vec::with_capacity(sample_count);
    let mut q = Vec::with_capacity(sample_count);
    for i in 0..sample_count {
        let ang = samples_flat[i * 2] as f64;
        let ts = samples_flat[i * 2 + 1] as f64;
        if ang.is_finite() && ts.is_finite() {
            let sec = (ts - t0) * 0.001;
            if t.last().map_or(true, |&prev| sec > prev + 1e-4) {
                t.push(sec);
                q.push(ang);
            }
        }
    }
    let n = t.len();
    if n < 8 {
        return [0.0; 5];
    }
    let duration = t[n - 1] - t[0];
    if duration < 0.2 {
        return [0.0; 5];
    }

    // 1st derivative: angular velocity
    let mut vel = vec![0.0_f64; n - 1];
    let mut vt = vec![0.0_f64; n - 1];
    let mut peak_vel = 0.0_f64;
    let mut sum_abs_vel = 0.0_f64;
    for i in 0..(n - 1) {
        let dt = (t[i + 1] - t[i]).max(1e-3);
        let v = (q[i + 1] - q[i]) / dt;
        vel[i] = v;
        vt[i] = 0.5 * (t[i] + t[i + 1]);
        let av = v.abs();
        if av > peak_vel {
            peak_vel = av;
        }
        sum_abs_vel += av;
    }
    let mean_vel = sum_abs_vel / (n - 1) as f64;
    if peak_vel < 1.0 {
        return [100.0, 0.0, 0.0, 0.0, 0.0];
    }

    // 2nd derivative: angular acceleration
    let mut acc = vec![0.0_f64; vel.len() - 1];
    let mut at = vec![0.0_f64; vel.len() - 1];
    for i in 0..acc.len() {
        let dt = (vt[i + 1] - vt[i]).max(1e-3);
        acc[i] = (vel[i + 1] - vel[i]) / dt;
        at[i] = 0.5 * (vt[i] + vt[i + 1]);
    }

    // 3rd derivative: squared jerk integral
    let mut jerk_sq_integral = 0.0_f64;
    for i in 0..(acc.len() - 1) {
        let dt = (at[i + 1] - at[i]).max(1e-3);
        let j = (acc[i + 1] - acc[i]) / dt;
        jerk_sq_integral += j * j * dt;
    }

    // Dimensionless jerk: DJ = (D^3 / v_peak^2) * integral(jerk^2 dt)
    let dj = ((duration.powi(3) / (peak_vel * peak_vel).max(1.0)) * jerk_sq_integral).max(1.0);
    let ldlj = -dj.ln();

    // Count significant speed sub-movement peaks (> 20% of peak velocity)
    let mut peaks = 0_usize;
    let speed_thresh = peak_vel * 0.20;
    for i in 1..(vel.len() - 1) {
        let v0 = vel[i - 1].abs();
        let v1 = vel[i].abs();
        let v2 = vel[i + 1].abs();
        if v1 >= speed_thresh && v1 > v0 && v1 >= v2 {
            peaks += 1;
        }
    }

    // Map clinical LDLJ (-5.5 = ideal minimum-jerk fluid reach, -16 = very jerky) -> 0..100 score
    let ldlj_score = clamp_f64(100.0 - ((-ldlj - 5.5).max(0.0) * 8.0), 0.0, 100.0);
    let peak_penalty = ((peaks.saturating_sub(2)) as f64 * 4.5).min(30.0);
    let smoothness = clamp_f64(ldlj_score - peak_penalty, 0.0, 100.0);

    [
        ((smoothness * 10.0).round() / 10.0) as f32,
        ((ldlj * 100.0).round() / 100.0) as f32,
        ((mean_vel * 10.0).round() / 10.0) as f32,
        ((peak_vel * 10.0).round() / 10.0) as f32,
        peaks as f32,
    ]
}

#[no_mangle]
pub unsafe extern "C" fn analyze_motion_smoothness_wasm(
    samples_ptr: *const f32,
    sample_count: usize,
    out_ptr: *mut f32,
) {
    if samples_ptr.is_null() || out_ptr.is_null() || sample_count < 8 {
        return;
    }
    let Some(flat_len) = checked_slice_len::<f32>(sample_count, 2) else {
        return;
    };
    let flat = slice::from_raw_parts(samples_ptr, flat_len);
    let res = analyze_motion_smoothness_core(flat, sample_count);
    slice::from_raw_parts_mut(out_ptr, 5).copy_from_slice(&res);
}

// ============================================================================
// 10. (v4.0) Rep-to-Rep Fatigue Drift & Bilateral Asymmetry Clinical Evaluator
// ============================================================================

/// Evaluates bilateral L/R ROM asymmetry and intra-set muscular fatigue drift across completed reps.
/// `reps_flat`: `rep_count * 4` floats `[max_rom_deg, duration_sec, trunk_tilt_deg, smoothness_0_100]`.
///
/// Output 4 floats: `[asymmetry_pct, fatigue_drift_0_100, rom_drop_deg, rest_recommended]`
pub fn analyze_fatigue_asymmetry_core(
    reps_flat: &[f32],
    rep_count: usize,
    left_avg_rom: f32,
    right_avg_rom: f32,
) -> [f32; 4] {
    let l = (left_avg_rom as f64).max(0.0);
    let r = (right_avg_rom as f64).max(0.0);
    let asym_pct = if l > 1.0 && r > 1.0 {
        clamp_f64(((l - r).abs() / l.max(r)) * 100.0, 0.0, 100.0)
    } else {
        0.0
    };

    if rep_count < 2 || reps_flat.len() < rep_count * 4 {
        return [((asym_pct * 10.0).round() / 10.0) as f32, 0.0, 0.0, 0.0];
    }

    let half = (rep_count / 2).max(1);
    let avg_slice = |start: usize, end: usize, col: usize| -> f64 {
        let mut s = 0.0_f64;
        let cnt = (end - start).max(1);
        for i in start..end {
            s += reps_flat[i * 4 + col] as f64;
        }
        s / cnt as f64
    };

    let early_rom = avg_slice(0, half, 0);
    let late_rom = avg_slice(rep_count - half, rep_count, 0);
    let early_dur = avg_slice(0, half, 1).max(0.2);
    let late_dur = avg_slice(rep_count - half, rep_count, 1).max(0.2);
    let early_tilt = avg_slice(0, half, 2);
    let late_tilt = avg_slice(rep_count - half, rep_count, 2);
    let early_smooth = avg_slice(0, half, 3);
    let late_smooth = avg_slice(rep_count - half, rep_count, 3);

    let rom_drop = (early_rom - late_rom).max(0.0);
    let rom_drop_score = clamp_f64((rom_drop / early_rom.max(30.0)) * 140.0, 0.0, 45.0);
    let slow_ratio = ((late_dur - early_dur) / early_dur).max(0.0);
    let slow_score = clamp_f64(slow_ratio * 45.0, 0.0, 20.0);
    let tilt_rise = (late_tilt - early_tilt).max(0.0);
    let tilt_score = clamp_f64(tilt_rise * 3.0, 0.0, 20.0);
    let smooth_drop = (early_smooth - late_smooth).max(0.0);
    let smooth_score = clamp_f64(smooth_drop * 0.6, 0.0, 15.0);

    let fatigue = clamp_f64(rom_drop_score + slow_score + tilt_score + smooth_score, 0.0, 100.0);
    let rest_rec = fatigue >= 45.0 || tilt_rise >= 6.0 || rom_drop >= 20.0;

    [
        ((asym_pct * 10.0).round() / 10.0) as f32,
        ((fatigue * 10.0).round() / 10.0) as f32,
        ((rom_drop * 10.0).round() / 10.0) as f32,
        if rest_rec { 1.0 } else { 0.0 },
    ]
}

#[no_mangle]
pub unsafe extern "C" fn analyze_fatigue_asymmetry_wasm(
    reps_ptr: *const f32,
    rep_count: usize,
    left_avg_rom: f32,
    right_avg_rom: f32,
    out_ptr: *mut f32,
) {
    if out_ptr.is_null() {
        return;
    }
    let flat = if reps_ptr.is_null() || rep_count == 0 {
        &[]
    } else {
        let Some(rep_len) = checked_slice_len::<f32>(rep_count, 4) else {
            return;
        };
        slice::from_raw_parts(reps_ptr, rep_len)
    };
    let res = analyze_fatigue_asymmetry_core(flat, rep_count, left_avg_rom, right_avg_rom);
    slice::from_raw_parts_mut(out_ptr, 4).copy_from_slice(&res);
}

// ============================================================================
// 11. (v5.0) Elderly Rapid Vertical-Drop / Fall / Chair-Slip Safety Guard
// ============================================================================

/// Stateful 60FPS Elderly Clinical Safety Guard tracking vertical downward drop velocity
/// of the torso midpoint (`shoulders 11,12`) and head (`nose 0`) relative to shoulder scale,
/// plus sudden severe trunk collapse (`>= 32 deg`).
///
/// Output 5 floats per frame:
/// `[torso_drop_vel_spans_s, head_drop_vel_spans_s, total_drop_spans, fall_risk_01, rapid_vertical_drop_detected]`
pub struct FallSafetyGuard {
    baseline_mid_sh_y: Option<f64>,
    prev_mid_sh_y: Option<f64>,
    prev_nose_y: Option<f64>,
    prev_ts_ms: Option<f64>,
    drop_streak: u32,
}

impl FallSafetyGuard {
    pub fn new() -> Self {
        Self {
            baseline_mid_sh_y: None,
            prev_mid_sh_y: None,
            prev_nose_y: None,
            prev_ts_ms: None,
            drop_streak: 0,
        }
    }

    pub fn reset(&mut self) {
        self.baseline_mid_sh_y = None;
        self.prev_mid_sh_y = None;
        self.prev_nose_y = None;
        self.prev_ts_ms = None;
        self.drop_streak = 0;
    }

    pub fn step(&mut self, pose_flat: &[f32], ts_ms: f64) -> [f32; 5] {
        if pose_flat.len() < 25 * 4 || !ts_ms.is_finite() {
            return [0.0; 5];
        }
        let (nose, nv) = lm4(pose_flat, 0);
        let (l_sh, lv) = lm4(pose_flat, 11);
        let (r_sh, rv) = lm4(pose_flat, 12);
        let (l_hip, _) = lm4(pose_flat, 23);
        let (r_hip, _) = lm4(pose_flat, 24);
        if lv < 0.30 || rv < 0.30 {
            return [0.0; 5];
        }

        let sh_span = (l_sh[0] - r_sh[0]).hypot(l_sh[1] - r_sh[1]).max(0.06);
        let mid_sh_y = (l_sh[1] + r_sh[1]) * 0.5;
        let mid_sh_x = (l_sh[0] + r_sh[0]) * 0.5;
        let mid_hip_x = (l_hip[0] + r_hip[0]) * 0.5;
        let mid_hip_y = (l_hip[1] + r_hip[1]) * 0.5;
        let trunk_tilt_deg = ((mid_sh_x - mid_hip_x)
            .abs()
            .atan2((mid_hip_y - mid_sh_y).abs().max(0.04)))
            * (180.0 / PI);

        let reset_gap = self
            .prev_ts_ms
            .map_or(true, |prev| ts_ms <= prev || (ts_ms - prev) > 1000.0);
        if reset_gap {
            self.baseline_mid_sh_y = Some(mid_sh_y);
            self.prev_mid_sh_y = Some(mid_sh_y);
            self.prev_nose_y = if nv >= 0.30 { Some(nose[1]) } else { None };
            self.prev_ts_ms = Some(ts_ms);
            self.drop_streak = 0;
            return [0.0; 5];
        }

        let dt = ((ts_ms - self.prev_ts_ms.unwrap_or(ts_ms)) * 0.001).clamp(0.004, 0.5);
        // Image coordinates: +Y is downward -> positive delta means dropping downward
        let torso_drop_vel = ((mid_sh_y - self.prev_mid_sh_y.unwrap_or(mid_sh_y)) / sh_span) / dt;
        let head_drop_vel = if nv >= 0.30 {
            ((nose[1] - self.prev_nose_y.unwrap_or(nose[1])) / sh_span) / dt
        } else {
            torso_drop_vel
        };

        // Slowly adapt baseline upward/gently when posture is upright & calm
        let base_y = self.baseline_mid_sh_y.unwrap_or(mid_sh_y);
        if torso_drop_vel < 0.35 && trunk_tilt_deg < 16.0 {
            self.baseline_mid_sh_y = Some(base_y * 0.96 + mid_sh_y * 0.04);
        }
        let total_drop = ((mid_sh_y - self.baseline_mid_sh_y.unwrap_or(mid_sh_y)) / sh_span).max(0.0);

        self.prev_mid_sh_y = Some(mid_sh_y);
        if nv >= 0.30 {
            self.prev_nose_y = Some(nose[1]);
        }
        self.prev_ts_ms = Some(ts_ms);

        // Rapid downward collapse >= 1.35 shoulder-spans/sec OR sustained drop >= 0.55 spans with slump
        let fast_drop_frame = torso_drop_vel >= 1.35 || head_drop_vel >= 1.65;
        if fast_drop_frame {
            self.drop_streak = self.drop_streak.saturating_add(1);
        } else if self.drop_streak > 0 {
            self.drop_streak -= 1;
        }

        let severe_slump = total_drop >= 0.60 && trunk_tilt_deg >= 28.0;
        let detected = (self.drop_streak >= 2 && total_drop >= 0.25) || severe_slump;
        let risk = clamp_f64(
            (torso_drop_vel.max(0.0) / 2.2) * 0.45
                + (total_drop / 0.85) * 0.35
                + ((trunk_tilt_deg - 18.0).max(0.0) / 25.0) * 0.20,
            0.0,
            1.0,
        );

        [
            ((torso_drop_vel * 100.0).round() / 100.0) as f32,
            ((head_drop_vel * 100.0).round() / 100.0) as f32,
            ((total_drop * 1000.0).round() / 1000.0) as f32,
            ((risk * 1000.0).round() / 1000.0) as f32,
            if detected { 1.0 } else { 0.0 },
        ]
    }
}

#[no_mangle]
pub extern "C" fn fall_guard_create() -> *mut FallSafetyGuard {
    Box::into_raw(Box::new(FallSafetyGuard::new()))
}

#[no_mangle]
pub unsafe extern "C" fn fall_guard_reset(handle: *mut FallSafetyGuard) {
    if let Some(g) = handle.as_mut() {
        g.reset();
    }
}

#[no_mangle]
pub unsafe extern "C" fn fall_guard_step_wasm(
    handle: *mut FallSafetyGuard,
    pose_ptr: *const f32,
    pose_f32_len: usize,
    ts_ms: f64,
    out_ptr: *mut f32,
) {
    if out_ptr.is_null() {
        return;
    }
    let Some(g) = handle.as_mut() else {
        slice::from_raw_parts_mut(out_ptr, 5).copy_from_slice(&[0.0; 5]);
        return;
    };
    if pose_ptr.is_null() || pose_f32_len < 25 * 4 {
        slice::from_raw_parts_mut(out_ptr, 5).copy_from_slice(&[0.0; 5]);
        return;
    }
    let pose = slice::from_raw_parts(pose_ptr, pose_f32_len);
    let res = g.step(pose, ts_ms);
    slice::from_raw_parts_mut(out_ptr, 5).copy_from_slice(&res);
}

#[no_mangle]
pub unsafe extern "C" fn fall_guard_free(handle: *mut FallSafetyGuard) {
    if !handle.is_null() {
        let _ = Box::from_raw(handle);
    }
}

// ============================================================================
// Module 12 (v6.0): Zero-Lag Velocity-Adaptive Phase-Lead & 60-120FPS Sub-Frame
// Skeleton Extrapolator
// ============================================================================
//
// Eliminates perceived camera + MediaPipe inference lag so the rendered skeleton
// glues 1:1 onto moving limbs in true real time while staying rock-solid when still:
//   - Coupled-XY velocity-adaptive One-Euro core (high min_cutoff & beta)
//   - Micro-tremor deadzone when stationary (< 0.0016 norm)
//   - Instant direction-reversal brake so stopping or reversing produces ZERO overshoot
//   - Bounded phase-lead projection on camera frames + decaying sub-frame extrapolation
//     on intermediate 60-120Hz rAF ticks between camera captures.

#[inline]
fn realtime_one_euro_alpha(cutoff: f64, dt: f64) -> f64 {
    let r = 2.0 * PI * cutoff * dt;
    r / (r + 1.0)
}

#[derive(Clone, Copy)]
struct RealtimeJointState {
    initialized: bool,
    x: [f64; 3],
    dx: [f64; 3],
    vel: [f64; 3],
    vis: f32,
    last_ts_ms: f64,
    last_lead_sec: f64,
}

impl RealtimeJointState {
    fn new() -> Self {
        Self {
            initialized: false,
            x: [0.0; 3],
            dx: [0.0; 3],
            vel: [0.0; 3],
            vis: 0.0,
            last_ts_ms: 0.0,
            last_lead_sec: 0.0,
        }
    }
}

pub struct RealtimePoseTracker {
    joints: Vec<RealtimeJointState>,
    min_cutoff: f64,
    beta: f64,
    max_lead_disp: f64,
    any_initialized: bool,
}

impl RealtimePoseTracker {
    pub fn new(landmark_count: usize, min_cutoff: f64, beta: f64, max_lead_disp: f64) -> Self {
        let count = landmark_count.clamp(1, 128);
        Self {
            joints: vec![RealtimeJointState::new(); count],
            min_cutoff: clamp_f64(min_cutoff, 0.25, 25.0),
            beta: clamp_f64(beta, 0.0, 200.0),
            max_lead_disp: clamp_f64(max_lead_disp, 0.0, 0.12),
            any_initialized: false,
        }
    }

    pub fn reset(&mut self) {
        for j in &mut self.joints {
            *j = RealtimeJointState::new();
        }
        self.any_initialized = false;
    }

    #[inline]
    fn project_joint(j: &RealtimeJointState, eff_lead_sec: f64, max_disp: f64) -> [f32; 4] {
        if eff_lead_sec <= 0.0 || max_disp <= 0.0 {
            return [j.x[0] as f32, j.x[1] as f32, j.x[2] as f32, j.vis];
        }
        let speed_2d = j.vel[0].hypot(j.vel[1]);
        // Only apply forward velocity phase-lead on genuine deliberate limb motion, never stationary noise
        let motion_gate = clamp_f64((speed_2d - 0.14) / 0.24, 0.0, 1.0);
        if motion_gate <= 0.0 {
            return [j.x[0] as f32, j.x[1] as f32, j.x[2] as f32, j.vis];
        }
        let mut lx = j.vel[0] * eff_lead_sec * motion_gate;
        let mut ly = j.vel[1] * eff_lead_sec * motion_gate;
        let mut lz = j.vel[2] * eff_lead_sec * motion_gate * 0.5;
        let mag_2d = lx.hypot(ly);
        if mag_2d > max_disp && mag_2d > 1e-9 {
            let s = max_disp / mag_2d;
            lx *= s;
            ly *= s;
            lz *= s;
        }
        [
            clamp_f64(j.x[0] + lx, -0.05, 1.05) as f32,
            clamp_f64(j.x[1] + ly, -0.05, 1.05) as f32,
            (j.x[2] + lz) as f32,
            j.vis,
        ]
    }

    pub fn update(&mut self, input: &[f32], output: &mut [f32], ts_ms: f64, lead_ms: f64) {
        let count = self.joints.len().min(input.len() / 4).min(output.len() / 4);
        let lead_sec = clamp_f64(lead_ms * 0.001, 0.0, 0.042);

        for i in 0..count {
            let b = i * 4;
            let rx = input[b] as f64;
            let ry = input[b + 1] as f64;
            let rz = input[b + 2] as f64;
            let rv = input[b + 3];
            let j = &mut self.joints[i];

            if !rx.is_finite() || !ry.is_finite() || rv < 0.05 {
                *j = RealtimeJointState::new();
                j.vis = if rv.is_finite() { rv } else { 0.0 };
                output[b] = input[b];
                output[b + 1] = input[b + 1];
                output[b + 2] = input[b + 2];
                output[b + 3] = j.vis;
                continue;
            }
            let safe_rz = if rz.is_finite() { rz } else { 0.0 };

            let needs_reset = !j.initialized
                || !ts_ms.is_finite()
                || ts_ms <= j.last_ts_ms
                || (ts_ms - j.last_ts_ms) > 650.0;

            if needs_reset {
                j.initialized = true;
                j.x = [rx, ry, safe_rz];
                j.dx = [0.0; 3];
                j.vel = [0.0; 3];
                j.vis = rv;
                j.last_ts_ms = ts_ms;
                j.last_lead_sec = lead_sec;
                self.any_initialized = true;
                output[b] = rx as f32;
                output[b + 1] = ry as f32;
                output[b + 2] = safe_rz as f32;
                output[b + 3] = rv;
                continue;
            }

            let dt = clamp_f64((ts_ms - j.last_ts_ms) * 0.001, 0.004, 0.25);
            let prev_x = j.x;

            // Clamp single-frame MediaPipe outlier teleport spikes while joint is calm
            let raw_step_2d = (rx - prev_x[0]).hypot(ry - prev_x[1]);
            let prev_speed_2d = j.dx[0].hypot(j.dx[1]);
            let eff_raw = if dt <= 0.08 && raw_step_2d > 0.12 && prev_speed_2d < 0.45 {
                let s = 0.055 / raw_step_2d;
                [
                    prev_x[0] + (rx - prev_x[0]) * s,
                    prev_x[1] + (ry - prev_x[1]) * s,
                    prev_x[2] + (safe_rz - prev_x[2]) * s,
                ]
            } else {
                [rx, ry, safe_rz]
            };

            let alpha_d = realtime_one_euro_alpha(1.0, dt);
            for k in 0..3 {
                let raw_v = (eff_raw[k] - prev_x[k]) / dt;
                j.dx[k] = alpha_d * raw_v + (1.0 - alpha_d) * j.dx[k];
            }

            let filt_speed_2d = j.dx[0].hypot(j.dx[1]);
            let cutoff = (self.min_cutoff + self.beta * filt_speed_2d).min(140.0);
            let mut alpha_x = realtime_one_euro_alpha(cutoff, dt);
            let step_2d = (eff_raw[0] - prev_x[0]).hypot(eff_raw[1] - prev_x[1]);
            let deadband = 0.0075_f64;
            if step_2d < deadband && filt_speed_2d < 0.22 {
                // Smooth quadratic soft-knee micro-jitter deadband for rock-steady stationary joints
                let step_t = clamp_f64(step_2d / deadband, 0.0, 1.0);
                let speed_t = clamp_f64(filt_speed_2d / 0.22, 0.0, 1.0);
                let motion_t = step_t.max(speed_t);
                let damp = 0.10 + 0.90 * (motion_t * motion_t);
                alpha_x *= damp;
            }

            for k in 0..3 {
                j.x[k] = alpha_x * eff_raw[k] + (1.0 - alpha_x) * prev_x[k];
                let eff_v = (j.x[k] - prev_x[k]) / dt;
                // Instant reversal brake + stationary velocity bleed prevents overshoot and buzzing
                if step_2d < 0.0025 && filt_speed_2d < 0.10 {
                    j.vel[k] *= 0.35;
                } else if eff_v * j.vel[k] < 0.0 {
                    j.vel[k] = eff_v * 0.20;
                } else if eff_v.abs() < 0.03 && j.vel[k].abs() > 0.06 {
                    j.vel[k] *= 0.15;
                } else {
                    j.vel[k] = j.vel[k] * 0.46 + eff_v * 0.54;
                }
                j.vel[k] = clamp_f64(j.vel[k], -3.2, 3.2);
            }

            j.vis = rv;
            j.last_ts_ms = ts_ms;
            j.last_lead_sec = lead_sec;
            self.any_initialized = true;

            let proj = Self::project_joint(j, lead_sec, self.max_lead_disp);
            output[b] = proj[0];
            output[b + 1] = proj[1];
            output[b + 2] = proj[2];
            output[b + 3] = proj[3];
        }
    }

    pub fn extrapolate(&self, output: &mut [f32], now_ms: f64) -> bool {
        if !self.any_initialized || !now_ms.is_finite() {
            return false;
        }
        let count = self.joints.len().min(output.len() / 4);
        let max_disp = self.max_lead_disp * 1.25;
        for i in 0..count {
            let b = i * 4;
            let j = &self.joints[i];
            if !j.initialized || j.vis < 0.05 {
                output[b] = j.x[0] as f32;
                output[b + 1] = j.x[1] as f32;
                output[b + 2] = j.x[2] as f32;
                output[b + 3] = j.vis;
                continue;
            }
            let elapsed = clamp_f64((now_ms - j.last_ts_ms) * 0.001, 0.0, 0.045);
            let decay = (-elapsed * 12.0).exp();
            let eff_t = if self.max_lead_disp > 0.0 {
                j.last_lead_sec + elapsed * decay
            } else {
                0.0
            };
            let proj = Self::project_joint(j, eff_t, max_disp);
            output[b] = proj[0];
            output[b + 1] = proj[1];
            output[b + 2] = proj[2];
            output[b + 3] = proj[3];
        }
        true
    }
}

#[no_mangle]
pub extern "C" fn realtime_pose_create(
    landmark_count: usize,
    min_cutoff: f64,
    beta: f64,
    max_lead_disp: f64,
) -> *mut RealtimePoseTracker {
    Box::into_raw(Box::new(RealtimePoseTracker::new(
        landmark_count,
        min_cutoff,
        beta,
        max_lead_disp,
    )))
}

#[no_mangle]
pub unsafe extern "C" fn realtime_pose_reset(handle: *mut RealtimePoseTracker) {
    if let Some(t) = handle.as_mut() {
        t.reset();
    }
}

#[no_mangle]
pub unsafe extern "C" fn realtime_pose_update_wasm(
    handle: *mut RealtimePoseTracker,
    in_ptr: *const f32,
    out_ptr: *mut f32,
    landmark_count: usize,
    ts_ms: f64,
    lead_ms: f64,
) {
    if handle.is_null() || in_ptr.is_null() || out_ptr.is_null() || landmark_count == 0 {
        return;
    }
    let Some(tracker) = handle.as_mut() else {
        return;
    };
    let Some(len) = checked_slice_len::<f32>(landmark_count, 4) else {
        return;
    };
    let inp = slice::from_raw_parts(in_ptr, len);
    let out = slice::from_raw_parts_mut(out_ptr, len);
    tracker.update(inp, out, ts_ms, lead_ms);
}

#[no_mangle]
pub unsafe extern "C" fn realtime_pose_extrapolate_wasm(
    handle: *mut RealtimePoseTracker,
    out_ptr: *mut f32,
    landmark_count: usize,
    now_ms: f64,
) -> u32 {
    if handle.is_null() || out_ptr.is_null() || landmark_count == 0 {
        return 0;
    }
    let Some(tracker) = handle.as_ref() else {
        return 0;
    };
    let Some(len) = checked_slice_len::<f32>(landmark_count, 4) else {
        return 0;
    };
    let out = slice::from_raw_parts_mut(out_ptr, len);
    if tracker.extrapolate(out, now_ms) { 1 } else { 0 }
}

#[no_mangle]
pub unsafe extern "C" fn realtime_pose_free(handle: *mut RealtimePoseTracker) {
    if !handle.is_null() {
        let _ = Box::from_raw(handle);
    }
}

// ============================================================================
// 13. (v7.0) Single-Call Unified Rehab Frame Pipeline, Minigame Hand-Choice &
//     Zero-Allocation 2D Cover-Crop Canvas Skeleton Projector
// ============================================================================
// Executes Arm Identity Anti-Swap + Realtime Phase-Lead Pose Filter +
// 15-Exercise Elderly ROM Solver + 3D Arm Biomechanics & Compensations +
// 21-pt Hand Analysis + Elderly Fall Safety Guard in ONE zero-copy WASM call.
//
// `out_metrics_ptr` layout (28 f32s):
//   [0..6]   solve_elderly_exercise_15 (measured_deg, target_rom_deg, completion_pct, trunk_tilt_deg, is_arm_180, form_valid)
//   [6..16]  analyze_arm_biomechanics_core (arm_elev, l_arm, r_arm, l_elbow, r_elbow, trunk_tilt, shrug, trunk_alert, shrug_alert, abd_alert)
//   [16..22] analyze_hand_21_core (open_ratio, pinch_idx, pinch_any, wrist_ext, is_pinching, is_open)
//   [22..27] fall_guard_step (torso_drop_vel_spans_s, head_drop_vel_spans_s, total_drop_spans, fall_risk_01, rapid_vertical_drop_detected)
//   [27]     arm_swap_mask (bit0=elbows, bit1=wrists)

#[no_mangle]
pub unsafe extern "C" fn process_rehab_frame_unified_wasm(
    tracker_handle: *mut RealtimePoseTracker,
    fall_handle: *mut FallSafetyGuard,
    raw_pose_ptr: *const f32,
    prev_pose_ptr: *const f32,
    pose_landmark_count: usize,
    hand_ptr: *const f32,
    hand_f32_len: usize,
    exercise_id: u32,
    side_code: u32,
    ts_ms: f64,
    lead_ms: f64,
    out_filtered_pose_ptr: *mut f32,
    out_metrics_ptr: *mut f32,
) -> u32 {
    if raw_pose_ptr.is_null()
        || out_filtered_pose_ptr.is_null()
        || out_metrics_ptr.is_null()
        || pose_landmark_count < 25
    {
        return 0;
    }
    let Some(pose_len) = checked_slice_len::<f32>(pose_landmark_count, 4) else {
        return 0;
    };
    let raw_pose = slice::from_raw_parts(raw_pose_ptr, pose_len);
    let out_pose = slice::from_raw_parts_mut(out_filtered_pose_ptr, pose_len);
    let out_metrics = slice::from_raw_parts_mut(out_metrics_ptr, 28);

    // 1. Arm identity anti-swap stabilization (if previous frame provided)
    let mut stabilized = vec![0.0_f32; pose_len];
    let swap_mask = if !prev_pose_ptr.is_null() {
        let prev_pose = slice::from_raw_parts(prev_pose_ptr, pose_len);
        stabilize_arm_identity_core(raw_pose, prev_pose, &mut stabilized)
    } else {
        stabilized.copy_from_slice(raw_pose);
        0
    };

    // 2. Realtime zero-lag velocity-adaptive phase-lead filtering
    if let Some(tracker) = tracker_handle.as_mut() {
        tracker.update(&stabilized, out_pose, ts_ms, lead_ms);
    } else {
        out_pose.copy_from_slice(&stabilized);
    }

    // 3. Hand 21-pt analysis (optional)
    let hand_slice = if !hand_ptr.is_null() && hand_f32_len >= 63 {
        Some(slice::from_raw_parts(hand_ptr, hand_f32_len))
    } else {
        None
    };

    // 4. 15-Exercise Elderly ROM Solver
    let solve = solve_elderly_exercise_15_core(out_pose, hand_slice, exercise_id, side_code);
    out_metrics[0..6].copy_from_slice(&solve);

    // 5. 3D Arm Biomechanics & Compensation Guards
    let bio = analyze_arm_biomechanics_core(out_pose, side_code, exercise_id == 1);
    out_metrics[6..16].copy_from_slice(&bio);

    // 6. 21-pt Hand Biomechanics
    let hand_res = if let Some(hs) = hand_slice {
        analyze_hand_21_core(hs)
    } else {
        [0.0; 6]
    };
    out_metrics[16..22].copy_from_slice(&hand_res);

    // 7. Elderly Fall / Rapid Vertical-Drop Guard
    let fall_res = if let Some(guard) = fall_handle.as_mut() {
        guard.step(out_pose, ts_ms)
    } else {
        [0.0; 5]
    };
    out_metrics[22..27].copy_from_slice(&fall_res);
    out_metrics[27] = swap_mask as f32;

    1
}

/// Evaluates minigame hand-raise choice (Left hand = NO [-1], Right hand = YES [+1], None = 0)
/// directly from 21-pt hand landmarks with anti-jitter hold accumulation.
/// `state_in_out` = `[active_choice (-1/0/+1), hold_elapsed_sec]`
/// `out` = `[detected_choice (-1/0/+1), hold_elapsed_sec, hold_progress_pct (0..100), confirmed_choice (-1/0/+1), left_min_y, right_min_y]`
pub fn evaluate_minigame_hand_choice_core(
    left_hand: Option<&[f32]>,
    right_hand: Option<&[f32]>,
    threshold_y: f32,
    hold_target_sec: f32,
    dt_sec: f32,
    state_in_out: &mut [f32; 2],
) -> [f32; 6] {
    let min_tip_y = |hand: Option<&[f32]>| -> f32 {
        let Some(h) = hand else { return 1.0 };
        if h.len() < 63 {
            return 1.0;
        }
        // Check wrist (0), index MCP (5), middle MCP (9), index tip (8), middle tip (12)
        let mut best = 1.0_f32;
        for idx in [0_usize, 5, 8, 9, 12] {
            let y = h[idx * 3 + 1];
            if y.is_finite() && y < best {
                best = y;
            }
        }
        best
    };

    let ly = min_tip_y(left_hand);
    let ry = min_tip_y(right_hand);
    let l_raised = ly < threshold_y;
    let r_raised = ry < threshold_y;

    let detected = if l_raised && !r_raised {
        -1.0_f32
    } else if r_raised && !l_raised {
        1.0_f32
    } else if l_raised && r_raised {
        // Choose whichever hand is distinctly higher
        if (ly - ry).abs() < 0.05 {
            0.0_f32
        } else if ly < ry {
            -1.0_f32
        } else {
            1.0_f32
        }
    } else {
        0.0_f32
    };

    let dt = clamp_f64(dt_sec as f64, 0.0, 0.25) as f32;
    let target = (hold_target_sec as f64).max(0.15) as f32;

    if detected != 0.0 && detected == state_in_out[0] {
        state_in_out[1] = (state_in_out[1] + dt).min(target * 1.25);
    } else if detected != 0.0 {
        state_in_out[0] = detected;
        state_in_out[1] = dt;
    } else {
        state_in_out[0] = 0.0;
        state_in_out[1] = (state_in_out[1] - dt * 2.5).max(0.0);
    }

    let pct = clamp_f64(((state_in_out[1] as f64) / (target as f64)) * 100.0, 0.0, 100.0) as f32;
    let confirmed = if state_in_out[1] >= target {
        state_in_out[0]
    } else {
        0.0_f32
    };

    [detected, state_in_out[1], pct, confirmed, ly, ry]
}

#[no_mangle]
pub unsafe extern "C" fn evaluate_minigame_hand_choice_wasm(
    left_ptr: *const f32,
    left_len: usize,
    right_ptr: *const f32,
    right_len: usize,
    threshold_y: f32,
    hold_target_sec: f32,
    dt_sec: f32,
    state_ptr: *mut f32,
    out_ptr: *mut f32,
) {
    if state_ptr.is_null() || out_ptr.is_null() {
        return;
    }
    let l_opt = if !left_ptr.is_null() && left_len >= 63 {
        Some(slice::from_raw_parts(left_ptr, left_len))
    } else {
        None
    };
    let r_opt = if !right_ptr.is_null() && right_len >= 63 {
        Some(slice::from_raw_parts(right_ptr, right_len))
    } else {
        None
    };
    let st_slice = slice::from_raw_parts_mut(state_ptr, 2);
    let mut state = [st_slice[0], st_slice[1]];
    let res = evaluate_minigame_hand_choice_core(
        l_opt,
        r_opt,
        threshold_y,
        hold_target_sec,
        dt_sec,
        &mut state,
    );
    st_slice[0] = state[0];
    st_slice[1] = state[1];
    let out = slice::from_raw_parts_mut(out_ptr, 6);
    out.copy_from_slice(&res);
}

/// Projects normalized `[x, y, z, vis]` landmarks into `object-cover` 2D Canvas pixel space
/// `[px, py, vis]` in a single zero-allocation Rust pass.
pub fn project_landmarks_cover_2d_core(
    landmarks_4: &[f32],
    count: usize,
    video_w: f32,
    video_h: f32,
    canvas_w: f32,
    canvas_h: f32,
    mirrored: bool,
    out_3: &mut [f32],
) -> usize {
    if count == 0 || landmarks_4.len() < count * 4 || out_3.len() < count * 3 {
        return 0;
    }
    let vw = (video_w as f64).max(1.0);
    let vh = (video_h as f64).max(1.0);
    let cw = (canvas_w as f64).max(1.0);
    let ch = (canvas_h as f64).max(1.0);
    let scale = (cw / vw).max(ch / vh);
    let draw_w = vw * scale;
    let draw_h = vh * scale;
    let off_x = (cw - draw_w) * 0.5;
    let off_y = (ch - draw_h) * 0.5;

    for i in 0..count {
        let b = i * 4;
        let nx = landmarks_4[b] as f64;
        let ny = landmarks_4[b + 1] as f64;
        let vis = landmarks_4[b + 3];
        let sx = if mirrored { 1.0 - nx } else { nx };
        out_3[i * 3] = (off_x + sx * draw_w) as f32;
        out_3[i * 3 + 1] = (off_y + ny * draw_h) as f32;
        out_3[i * 3 + 2] = vis;
    }
    count
}

#[no_mangle]
pub unsafe extern "C" fn project_landmarks_cover_2d_wasm(
    landmarks_ptr: *const f32,
    count: usize,
    video_w: f32,
    video_h: f32,
    canvas_w: f32,
    canvas_h: f32,
    mirrored: u32,
    out_ptr: *mut f32,
) -> usize {
    if landmarks_ptr.is_null() || out_ptr.is_null() || count == 0 {
        return 0;
    }
    let (Some(in_len), Some(out_len)) = (
        checked_slice_len::<f32>(count, 4),
        checked_slice_len::<f32>(count, 3),
    ) else {
        return 0;
    };
    let inp = slice::from_raw_parts(landmarks_ptr, in_len);
    let out = slice::from_raw_parts_mut(out_ptr, out_len);
    project_landmarks_cover_2d_core(
        inp,
        count,
        video_w,
        video_h,
        canvas_w,
        canvas_h,
        mirrored != 0,
        out,
    )
}

// ============================================================================
// 14. (v8.0) Rust SIMD128 Rehab Owner Continuity, Shadow-Recovery CLAHE,
//     Illumination-Invariant HSV Torso Signature & Anti-False-Lockout Fusion Engine
// ============================================================================

/// Enhances a shadowed/backlit RGBA face crop directly in linear memory using
/// inner-face-anchored CLAHE + adaptive shadow-lift gamma while preserving natural
/// skin chroma ratios. Runs in <0.25ms for 224x224 crops in WASM SIMD128.
pub fn rehab_enhance_face_rgba_core(rgba: &mut [u8], width: usize, height: usize) -> [f32; 4] {
    let Some(pixel_count) = width.checked_mul(height) else {
        return [0.0; 4];
    };
    let Some(req_bytes) = pixel_count.checked_mul(4) else {
        return [0.0; 4];
    };
    if pixel_count == 0 || rgba.len() < req_bytes {
        return [0.0; 4];
    }

    // Measure luminance exclusively on the inner 64% core face box so bright curtains
    // or dark raised arms along the border never skew exposure statistics.
    let x0 = (width * 18) / 100;
    let x1 = ((width * 82) / 100).max(x0 + 1).min(width);
    let y0 = (height * 16) / 100;
    let y1 = ((height * 84) / 100).max(y0 + 1).min(height);

    let mut hist = [0u32; 256];
    let mut inner_count: u64 = 0;
    let mut sum_luma: f64 = 0.0;
    let mut sum_sq: f64 = 0.0;
    let mut dark_pixels: u64 = 0;

    for y in y0..y1 {
        let row = y * width * 4;
        for x in x0..x1 {
            let idx = row + x * 4;
            let r = rgba[idx] as f64;
            let g = rgba[idx + 1] as f64;
            let b = rgba[idx + 2] as f64;
            let luma = (0.2126 * r + 0.7152 * g + 0.0722 * b).clamp(0.0, 255.0);
            let bin = (luma + 0.5) as usize;
            hist[bin.min(255)] += 1;
            sum_luma += luma;
            sum_sq += luma * luma;
            if luma < 72.0 {
                dark_pixels += 1;
            }
            inner_count += 1;
        }
    }

    if inner_count == 0 {
        return [0.0; 4];
    }
    let n_f = inner_count as f64;
    let mean_luma = sum_luma / n_f;
    let variance = (sum_sq / n_f - mean_luma * mean_luma).max(0.0);
    let contrast_std = variance.sqrt();
    let backlit_ratio = dark_pixels as f64 / n_f;

    // CLAHE histogram clipping + uniform excess redistribution
    let avg_bin = (n_f / 256.0).max(1.0);
    let clip_limit = (avg_bin * 2.6).ceil() as u32;
    let mut excess: u64 = 0;
    for slot in &mut hist {
        if *slot > clip_limit {
            excess += (*slot - clip_limit) as u64;
            *slot = clip_limit;
        }
    }
    let add_each = (excess / 256) as u32;
    let mut rem = (excess % 256) as usize;
    for slot in &mut hist {
        *slot += add_each;
        if rem > 0 {
            *slot += 1;
            rem -= 1;
        }
    }

    // Build blended CLAHE + adaptive shadow-lift gamma LUT (stronger lift when face is dark/backlit)
    let shadow_boost = if mean_luma < 118.0 || backlit_ratio > 0.30 {
        ((122.0 - mean_luma).max(0.0) / 85.0 + backlit_ratio * 0.45).clamp(0.0, 1.0)
    } else {
        0.0
    };
    let gamma = (1.0 - shadow_boost * 0.44).clamp(0.54, 1.0);
    let clahe_blend = (0.38 + shadow_boost * 0.24).clamp(0.35, 0.62);

    let mut lut = [0.0_f64; 256];
    let mut cdf: u64 = 0;
    let total_cdf = hist.iter().map(|&v| v as u64).sum::<u64>().max(1) as f64;
    for i in 0..256 {
        cdf += hist[i] as u64;
        let eq = (cdf as f64 / total_cdf) * 255.0;
        let norm_in = (i as f64) / 255.0;
        let gam = norm_in.powf(gamma) * 255.0;
        // Blend CLAHE + shadow-lifted gamma with gentle highlight rolloff
        let target = eq * clahe_blend + gam * (1.0 - clahe_blend);
        lut[i] = target.clamp(0.0, 255.0);
    }

    // Apply chroma-preserving luminance gain across the entire crop
    for p in 0..pixel_count {
        let idx = p * 4;
        let r = rgba[idx] as f64;
        let g = rgba[idx + 1] as f64;
        let b = rgba[idx + 2] as f64;
        let old_luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        let bin = (old_luma + 0.5).clamp(0.0, 255.0) as usize;
        let new_luma = lut[bin];
        if old_luma >= 4.0 {
            let scale = (new_luma / old_luma).clamp(0.42, 2.45);
            rgba[idx] = (r * scale).clamp(0.0, 255.0) as u8;
            rgba[idx + 1] = (g * scale).clamp(0.0, 255.0) as u8;
            rgba[idx + 2] = (b * scale).clamp(0.0, 255.0) as u8;
        } else {
            let lifted = (new_luma * 0.55).clamp(0.0, 255.0) as u8;
            rgba[idx] = lifted;
            rgba[idx + 1] = lifted;
            rgba[idx + 2] = lifted;
        }
    }

    [
        mean_luma as f32,
        contrast_std as f32,
        backlit_ratio as f32,
        shadow_boost as f32,
    ]
}

#[no_mangle]
pub unsafe extern "C" fn rehab_enhance_face_rgba_wasm(
    rgba_ptr: *mut u8,
    width: usize,
    height: usize,
    out_stats_ptr: *mut f32,
) {
    if rgba_ptr.is_null() || out_stats_ptr.is_null() {
        return;
    }
    let out = slice::from_raw_parts_mut(out_stats_ptr, 4);
    let Some(byte_len) = checked_rgba_len(width, height) else {
        out.copy_from_slice(&[0.0; 4]);
        return;
    };
    let rgba = slice::from_raw_parts_mut(rgba_ptr, byte_len);
    let stats = rehab_enhance_face_rgba_core(rgba, width, height);
    out.copy_from_slice(&stats);
}

/// Extracts a 48-bin illumination-invariant HSV+Luma Torso/Clothing Appearance Signature
/// (bins 0..16: low-sat hue, bins 16..32: vivid hue, bins 32..48: normalized luma).
/// Returns 1 on success, 0 if ROI is empty.
pub fn rehab_extract_torso_sig48_core(
    rgba: &[u8],
    width: usize,
    height: usize,
    rx: f32,
    ry: f32,
    rw: f32,
    rh: f32,
) -> Option<[f32; 48]> {
    let Some(req_bytes) = checked_rgba_len(width, height) else {
        return None;
    };
    if width < 8 || height < 8 || rgba.len() < req_bytes {
        return None;
    }
    let x0 = ((rx.clamp(0.0, 0.98)) * width as f32) as usize;
    let y0 = ((ry.clamp(0.0, 0.98)) * height as f32) as usize;
    let x1 = (((rx + rw).clamp(0.02, 1.0)) * width as f32) as usize;
    let y1 = (((ry + rh).clamp(0.02, 1.0)) * height as f32) as usize;
    if x1 <= x0 + 2 || y1 <= y0 + 2 {
        return None;
    }

    let step_x = ((x1 - x0) / 28).max(1);
    let step_y = ((y1 - y0) / 28).max(1);

    let mut bins = [0.0_f64; 48];
    let mut hue_weight_sum = 0.0_f64;
    let mut luma_weight_sum = 0.0_f64;

    let mut y = y0;
    while y < y1 {
        let row = y * width * 4;
        let mut x = x0;
        while x < x1 {
            let idx = row + x * 4;
            let r = rgba[idx] as f64 / 255.0;
            let g = rgba[idx + 1] as f64 / 255.0;
            let b = rgba[idx + 2] as f64 / 255.0;
            let max_c = r.max(g).max(b);
            let min_c = r.min(g).min(b);
            let delta = max_c - min_c;
            let sat = if max_c > 1e-5 { delta / max_c } else { 0.0 };
            let luma = (0.2126 * r + 0.7152 * g + 0.0722 * b).clamp(0.0, 1.0);

            let l_bin = ((luma * 15.999) as usize).min(15);
            bins[32 + l_bin] += 1.0;
            luma_weight_sum += 1.0;

            if delta > 0.025 && max_c > 0.05 {
                let mut h = if (max_c - r).abs() < 1e-7 {
                    ((g - b) / delta) % 6.0
                } else if (max_c - g).abs() < 1e-7 {
                    (b - r) / delta + 2.0
                } else {
                    (r - g) / delta + 4.0
                };
                if h < 0.0 {
                    h += 6.0;
                }
                let h_bin = (((h / 6.0) * 16.0) as usize).min(15);
                if sat >= 0.28 {
                    bins[16 + h_bin] += 1.25;
                    hue_weight_sum += 1.25;
                } else {
                    bins[h_bin] += 0.85;
                    hue_weight_sum += 0.85;
                }
            } else {
                // Neutral/white/black/gray garment contributes into low-sat bin 0..3 by luma
                let neutral_bin = ((luma * 15.999) as usize).min(15);
                bins[neutral_bin] += 0.35;
                hue_weight_sum += 0.35;
            }
            x += step_x;
        }
        y += step_y;
    }

    if luma_weight_sum < 4.0 {
        return None;
    }
    // Weight Hue distribution (0.84) strongly above smoothed Luma (0.16) so raised-arm
    // shadows barely perturb same-shirt matching while a different garment drops sharply.
    let mut out = [0.0_f32; 48];
    let hue_norm = hue_weight_sum.max(1e-6);
    let luma_norm = luma_weight_sum.max(1e-6);
    for i in 0..32 {
        out[i] = ((bins[i] / hue_norm) * 0.84) as f32;
    }
    for i in 0..16 {
        let mut smoothed = bins[32 + i] * 0.50;
        if i > 0 {
            smoothed += bins[32 + i - 1] * 0.25;
        } else {
            smoothed += bins[32 + i] * 0.25;
        }
        if i < 15 {
            smoothed += bins[32 + i + 1] * 0.25;
        } else {
            smoothed += bins[32 + i] * 0.25;
        }
        out[32 + i] = ((smoothed / luma_norm) * 0.16) as f32;
    }
    Some(out)
}

#[inline]
pub fn bhattacharyya_sig48(a: &[f32; 48], b: &[f32; 48]) -> f64 {
    let mut hue_acc = 0.0_f64;
    let mut hue_sum_a = 0.0_f64;
    let mut hue_sum_b = 0.0_f64;
    for i in 0..32 {
        let va = a[i].max(0.0) as f64;
        let vb = b[i].max(0.0) as f64;
        hue_sum_a += va;
        hue_sum_b += vb;
        hue_acc += (va * vb).sqrt();
    }
    let hue_sim = if hue_sum_a > 1e-6 && hue_sum_b > 1e-6 {
        (hue_acc / (hue_sum_a * hue_sum_b).sqrt()).clamp(0.0, 1.0)
    } else {
        0.0
    };

    // Coarse 4-band luma overlap (resistant to 1-2 bin shadow dimming)
    let mut luma_acc = 0.0_f64;
    let mut luma_sum_a = 0.0_f64;
    let mut luma_sum_b = 0.0_f64;
    for band in 0..4 {
        let mut ba = 0.0_f64;
        let mut bb = 0.0_f64;
        for k in 0..4 {
            let idx = 32 + band * 4 + k;
            ba += a[idx].max(0.0) as f64;
            bb += b[idx].max(0.0) as f64;
        }
        luma_sum_a += ba;
        luma_sum_b += bb;
        luma_acc += (ba * bb).sqrt();
    }
    let luma_sim = if luma_sum_a > 1e-6 && luma_sum_b > 1e-6 {
        (luma_acc / (luma_sum_a * luma_sum_b).sqrt()).clamp(0.0, 1.0)
    } else {
        hue_sim
    };

    (hue_sim * 0.84 + luma_sim * 0.16).clamp(0.0, 1.0)
}

#[no_mangle]
pub unsafe extern "C" fn rehab_extract_torso_sig48_wasm(
    rgba_ptr: *const u8,
    width: usize,
    height: usize,
    rx: f32,
    ry: f32,
    rw: f32,
    rh: f32,
    out_sig48_ptr: *mut f32,
) -> i32 {
    if rgba_ptr.is_null() || out_sig48_ptr.is_null() {
        return 0;
    }
    let Some(byte_len) = checked_rgba_len(width, height) else {
        return 0;
    };
    let rgba = slice::from_raw_parts(rgba_ptr, byte_len);
    let out = slice::from_raw_parts_mut(out_sig48_ptr, 48);
    match rehab_extract_torso_sig48_core(rgba, width, height, rx, ry, rw, rh) {
        Some(sig) => {
            out.copy_from_slice(&sig);
            1
        }
        None => 0,
    }
}

/// Vectorized SIMD128 embedding-bank matcher: scores `probe[dim]` against `ref_count`
/// reference embeddings packed contiguously in `refs[ref_count * dim]`.
/// Returns `[best_raw_cos, best_centered_cos, best_l2_dist, best_idx, is_relu6]`.
pub fn rehab_score_embedding_bank_core(
    probe: &[f32],
    refs: &[f32],
    ref_count: usize,
    dim: usize,
) -> [f32; 5] {
    if dim == 0 || ref_count == 0 || probe.len() < dim || refs.len() < ref_count * dim {
        return [-1.0, -1.0, 99.0, -1.0, 0.0];
    }

    let mut p_sum = 0.0_f64;
    let mut p_sq = 0.0_f64;
    let mut p_neg_count = 0usize;
    for i in 0..dim {
        let v = probe[i] as f64;
        p_sum += v;
        p_sq += v * v;
        if v < -1e-4 {
            p_neg_count += 1;
        }
    }
    let p_norm = p_sq.sqrt();
    if p_norm < 1e-8 {
        return [-1.0, -1.0, 99.0, -1.0, 0.0];
    }
    let p_inv = 1.0 / p_norm;
    let p_mean = (p_sum * p_inv) / (dim as f64);
    let probe_is_relu6 = (p_neg_count as f64) <= (dim as f64) * 0.01;

    let mut best_rank = f64::NEG_INFINITY;
    let mut best_raw = -1.0_f64;
    let mut best_centered = -1.0_f64;
    let mut best_l2 = 99.0_f64;
    let mut best_idx: i32 = -1;
    let mut pair_is_relu6 = false;

    for r in 0..ref_count {
        let base = r * dim;
        let mut r_sum = 0.0_f64;
        let mut r_sq = 0.0_f64;
        let mut r_neg = 0usize;
        let mut dot = 0.0_f64;
        for i in 0..dim {
            let rv = refs[base + i] as f64;
            let pv = probe[i] as f64;
            r_sum += rv;
            r_sq += rv * rv;
            dot += pv * rv;
            if rv < -1e-4 {
                r_neg += 1;
            }
        }
        let r_norm = r_sq.sqrt();
        if r_norm < 1e-8 {
            continue;
        }
        let r_inv = 1.0 / r_norm;
        let raw_cos = (dot * p_inv * r_inv).clamp(-1.0, 1.0);
        let l2 = (2.0 - 2.0 * raw_cos).max(0.0).sqrt();
        let ref_is_relu6 = (r_neg as f64) <= (dim as f64) * 0.01;
        let is_relu6 = probe_is_relu6 && ref_is_relu6;

        let centered_cos = if is_relu6 {
            let r_mean = (r_sum * r_inv) / (dim as f64);
            let mut c_dot = 0.0_f64;
            let mut c_p2 = 0.0_f64;
            let mut c_r2 = 0.0_f64;
            for i in 0..dim {
                let dp = probe[i] as f64 * p_inv - p_mean;
                let dr = refs[base + i] as f64 * r_inv - r_mean;
                c_dot += dp * dr;
                c_p2 += dp * dp;
                c_r2 += dr * dr;
            }
            let denom = (c_p2 * c_r2).sqrt();
            if denom > 1e-10 {
                (c_dot / denom).clamp(-1.0, 1.0)
            } else {
                raw_cos
            }
        } else {
            raw_cos
        };

        let rank = if is_relu6 {
            centered_cos * 0.65 + raw_cos * 0.35
        } else {
            raw_cos
        };

        if rank > best_rank {
            best_rank = rank;
            best_raw = raw_cos;
            best_centered = centered_cos;
            best_l2 = l2;
            best_idx = r as i32;
            pair_is_relu6 = is_relu6;
        }
    }

    [
        best_raw as f32,
        best_centered as f32,
        best_l2 as f32,
        best_idx as f32,
        if pair_is_relu6 { 1.0 } else { 0.0 },
    ]
}

#[no_mangle]
pub unsafe extern "C" fn rehab_score_embedding_bank_wasm(
    probe_ptr: *const f32,
    refs_ptr: *const f32,
    ref_count: usize,
    dim: usize,
    out_metrics_ptr: *mut f32,
) {
    if probe_ptr.is_null() || refs_ptr.is_null() || out_metrics_ptr.is_null() {
        return;
    }
    let out = slice::from_raw_parts_mut(out_metrics_ptr, 5);
    let (Some(probe_len), Some(refs_len)) = (
        checked_slice_len::<f32>(dim, 1),
        checked_slice_len::<f32>(ref_count, dim),
    ) else {
        out.copy_from_slice(&[0.0, 0.0, 2.0, -1.0, 0.0]);
        return;
    };
    let probe = slice::from_raw_parts(probe_ptr, probe_len);
    let refs = slice::from_raw_parts(refs_ptr, refs_len);
    let res = rehab_score_embedding_bank_core(probe, refs, ref_count, dim);
    out.copy_from_slice(&res);
}

#[inline]
fn box_iou_f64(a: [f64; 4], b: [f64; 4]) -> f64 {
    let ax2 = a[0] + a[2];
    let ay2 = a[1] + a[3];
    let bx2 = b[0] + b[2];
    let by2 = b[1] + b[3];
    let ix1 = a[0].max(b[0]);
    let iy1 = a[1].max(b[1]);
    let ix2 = ax2.min(bx2);
    let iy2 = ay2.min(by2);
    let iw = (ix2 - ix1).max(0.0);
    let ih = (iy2 - iy1).max(0.0);
    let inter = iw * ih;
    let area_a = (a[2] * a[3]).max(0.0);
    let area_b = (b[2] * b[3]).max(0.0);
    let union = area_a + area_b - inter;
    if union <= 1e-8 {
        0.0
    } else {
        (inter / union).clamp(0.0, 1.0)
    }
}

/// Stateful Rust Multi-Signal Rehab Owner Continuity Engine (v8.1):
/// Fuses neural face similarity + face-box IoU + pose torso/shoulder stability +
/// illumination-invariant HSV torso clothing signature + active arm-elevation occlusion shield
/// + verified-owner continuity lock and smooth 3.1m auto-recovery.
pub struct RehabOwnerGuardEngine {
    /// 0 = VERIFIED_OWNER, 1 = UNAUTHORIZED_PERSON, 2 = NO_OWNER_FACE
    status_code: u8,
    can_exercise: bool,
    similarity: f64,
    continuity_trust: f64,
    mismatch_streak: u32,
    shielded_mismatch_streak: u32,
    has_verified_neural_owner: bool,
    keep_alive_confirm_streak: u32,
    last_face_seen_ms: f64,
    last_verified_ms: f64,
    last_box: Option<[f64; 4]>,
    last_pose_torso: Option<[f64; 3]>, // [cx, cy, shoulder_w]
    torso_baseline: Option<[f32; 48]>,
    torso_samples: u32,
    last_torso_sim: f64,
    arm_shield_started_at_ms: Option<f64>,
}

impl RehabOwnerGuardEngine {
    pub fn new(now_ms: f64) -> Self {
        Self {
            status_code: 0,
            can_exercise: true,
            similarity: 1.0,
            continuity_trust: 0.90,
            mismatch_streak: 0,
            shielded_mismatch_streak: 0,
            has_verified_neural_owner: false,
            keep_alive_confirm_streak: 0,
            last_face_seen_ms: now_ms,
            last_verified_ms: now_ms,
            last_box: None,
            last_pose_torso: None,
            torso_baseline: None,
            torso_samples: 0,
            last_torso_sim: -1.0,
            arm_shield_started_at_ms: None,
        }
    }

    pub fn reset(&mut self, now_ms: f64) {
        *self = Self::new(now_ms);
    }

    /// Compares a live torso HSV+Luma signature against the verified owner's EMA baseline.
    /// Updates the EMA baseline ONLY when `is_trusted_owner` is true (zero drift to strangers).
    pub fn update_torso_sig(&mut self, sig: &[f32; 48], is_trusted_owner: bool) -> f64 {
        let sim = match &self.torso_baseline {
            Some(base) => bhattacharyya_sig48(base, sig),
            None => -1.0,
        };
        if is_trusted_owner {
            match &mut self.torso_baseline {
                Some(base) => {
                    // Only blend when reasonably consistent with existing baseline so momentary arm sleeves don't corrupt it
                    if sim >= 0.62 || self.torso_samples < 3 {
                        let alpha = if self.torso_samples < 5 { 0.28_f32 } else { 0.08_f32 };
                        for i in 0..48 {
                            base[i] = base[i] * (1.0 - alpha) + sig[i] * alpha;
                        }
                        self.torso_samples = self.torso_samples.saturating_add(1);
                    }
                }
                None => {
                    self.torso_baseline = Some(*sig);
                    self.torso_samples = 1;
                }
            }
        }
        self.last_torso_sim = if sim >= 0.0 {
            sim
        } else if is_trusted_owner {
            1.0
        } else {
            -1.0
        };
        self.last_torso_sim
    }

    /// Runs one continuity-fused identity verification tick.
    /// Returns `[status_code, can_exercise, fused_conf, continuity_trust, torso_sim,
    ///           occlusion_shield_active, seat_swap_evidence, mismatch_streak,
    ///           allow_distance_anchor, single_subject_unbroken]`.
    pub fn step(&mut self, p: &[f32; 23], now_ms: f64) -> [f32; 10] {
        let matched_owner = p[0] >= 0.5;
        let keep_alive_matched = p[1] >= 0.5;
        let is_clear_impostor = p[2] >= 0.5;
        let best_raw_cos = (p[3] as f64).clamp(0.0, 1.0);
        let best_centered_cos = (p[4] as f64).clamp(-1.0, 1.0);
        let is_relu6 = p[5] >= 0.5;
        let has_eval_emb = p[6] >= 0.5;
        let face_count = (p[7] as f64).max(0.0).round() as u32;
        let has_box = p[8] >= 0.0 && p[10] > 0.0 && p[11] > 0.0;
        let cur_box = if has_box {
            Some([p[8] as f64, p[9] as f64, p[10] as f64, p[11] as f64])
        } else {
            None
        };
        let face_score = (p[12] as f64).clamp(0.0, 1.0);
        let torso_sim = if p[13] >= 0.0 {
            (p[13] as f64).clamp(0.0, 1.0)
        } else {
            self.last_torso_sim
        };
        let active_rom_deg = (p[14] as f64).clamp(0.0, 200.0);
        let arms_near_face = p[15] >= 0.5;
        let pose_person_count = (p[16] as f64).max(0.0).round() as u32;
        let has_pose_torso = p[17] >= 0.0 && p[18] >= 0.0 && p[19] > 0.01;
        let cur_pose_torso = if has_pose_torso {
            Some([p[17] as f64, p[18] as f64, p[19] as f64])
        } else {
            None
        };
        let patch_zncc = p[20] as f64;
        let has_patch_zncc = patch_zncc.is_finite() && patch_zncc >= 0.0;
        let neural_strongly_owner =
            (is_relu6 && best_raw_cos >= 0.81 && best_centered_cos >= 0.68)
                || (!is_relu6 && best_raw_cos >= 0.72);
        let patch_mismatch = has_patch_zncc
            && (if neural_strongly_owner {
                patch_zncc < 0.14
            } else {
                patch_zncc < 0.25
            });
        let patch_supports_continuity = has_patch_zncc && patch_zncc >= 0.45;
        let enrolled_raw_cos = (p[21] as f64).clamp(0.0, 1.0);
        let enrolled_centered_cos = (p[22] as f64).clamp(-1.0, 1.0);

        let gap_ms = (now_ms - self.last_face_seen_ms).max(0.0);
        let torso_consistent_garment = torso_sim >= 0.62;
        let is_active_arm_elevation = active_rom_deg >= 25.0 || arms_near_face;
        if !is_active_arm_elevation {
            self.arm_shield_started_at_ms = None;
        }

        // 1. Compute spatial & body-clothing seat-swap evidence
        let mut seat_swap_evidence = 0.0_f64;
        if face_count > 1 || pose_person_count > 1 {
            seat_swap_evidence += 0.58;
        }
        if gap_ms > 2800.0 {
            seat_swap_evidence += 0.52;
        }
        let mut spatial_continuous = true;
        if let (Some(prev_b), Some(cb)) = (self.last_box, cur_box) {
            let iou = box_iou_f64(prev_b, cb);
            let pcx = prev_b[0] + prev_b[2] * 0.5;
            let pcy = prev_b[1] + prev_b[3] * 0.5;
            let ccx = cb[0] + cb[2] * 0.5;
            let ccy = cb[1] + cb[3] * 0.5;
            let dist = ((ccx - pcx).powi(2) + (ccy - pcy).powi(2)).sqrt();
            let scale_ratio = (cb[2] / prev_b[2].max(0.02)).max(prev_b[2] / cb[2].max(0.02));
            if iou < 0.04 && dist > 0.36 {
                seat_swap_evidence += 0.45;
                spatial_continuous = false;
            } else if scale_ratio > 2.20 && !torso_consistent_garment {
                seat_swap_evidence += 0.35;
                spatial_continuous = false;
            }
        }
        if let (Some(prev_t), Some(ct)) = (self.last_pose_torso, cur_pose_torso) {
            let t_dist = ((ct[0] - prev_t[0]).powi(2) + (ct[1] - prev_t[1]).powi(2)).sqrt();
            let sw_ratio = (ct[2] / prev_t[2].max(0.04)).max(prev_t[2] / ct[2].max(0.04));
            if t_dist > 0.34 || (sw_ratio > 1.95 && !torso_consistent_garment) {
                seat_swap_evidence += 0.42;
                spatial_continuous = false;
            }
        }
        if torso_sim >= 0.0 && torso_sim < 0.48 {
            // Distinctly different shirt/garment detected!
            seat_swap_evidence += 0.55;
        }
        if patch_mismatch {
            // Appearance patch disagrees with enrolled owner template.
            // During active arm raise, arm shadows can degrade the patch, so weight lightly;
            // on a crisp unoccluded face (arms down), treat as strong appearance mismatch evidence.
            if is_active_arm_elevation {
                seat_swap_evidence += 0.15;
            } else if face_score >= 0.85 && !matched_owner && !keep_alive_matched {
                seat_swap_evidence += 0.36;
            } else {
                seat_swap_evidence += 0.25;
            }
        } else if patch_supports_continuity
            && face_count <= 1
            && pose_person_count <= 1
            && (torso_sim < 0.0 || torso_sim >= 0.55)
        {
            seat_swap_evidence = (seat_swap_evidence - 0.12).max(0.0);
        }
        seat_swap_evidence = seat_swap_evidence.clamp(0.0, 1.0);

        let torso_matches = torso_sim < 0.0 || torso_sim >= 0.55;
        let single_subject_unbroken = face_count <= 1
            && pose_person_count <= 1
            && gap_ms <= 2800.0
            && spatial_continuous
            && torso_matches
            && seat_swap_evidence < 0.35;

        let face_w = cur_box.map(|b| b[2]).unwrap_or(0.0);
        let face_h = cur_box.map(|b| b[3]).unwrap_or(0.0);
        let is_long_distance =
            face_w > 0.0 && (face_w < 0.28 || (face_w * face_h) < 0.085);
        let prev_verified = self.status_code == 0;

        // 2. Direct Verified Neural Match
        if matched_owner {
            self.status_code = 0;
            self.can_exercise = true;
            self.has_verified_neural_owner = true;
            self.keep_alive_confirm_streak = 0;
            self.arm_shield_started_at_ms = None;
            self.similarity = best_raw_cos.max(0.75);
            self.continuity_trust =
                (self.continuity_trust + if patch_supports_continuity { 0.24 } else { 0.20 }).min(1.0);
            self.mismatch_streak = 0;
            self.shielded_mismatch_streak = 0;
            self.last_face_seen_ms = now_ms;
            self.last_verified_ms = now_ms;
            if let Some(b) = cur_box {
                self.last_box = Some(b);
            }
            if let Some(t) = cur_pose_torso {
                self.last_pose_torso = Some(t);
            }
            let allow_distance_anchor = single_subject_unbroken
                && face_score >= 0.55
                && (if is_relu6 {
                    enrolled_raw_cos >= 0.79 && enrolled_centered_cos >= 0.62
                } else {
                    enrolled_raw_cos >= 0.66
                });
            return [
                0.0,
                1.0,
                self.similarity as f32,
                self.continuity_trust as f32,
                torso_sim as f32,
                0.0,
                seat_swap_evidence as f32,
                0.0,
                if allow_distance_anchor { 1.0 } else { 0.0 },
                if single_subject_unbroken { 1.0 } else { 0.0 },
            ];
        }

        // 3. Keep-Alive Neural Band (for already verified owner OR smooth 3.1m auto-recovery)
        if prev_verified && keep_alive_matched && seat_swap_evidence < 0.45 {
            self.status_code = 0;
            self.can_exercise = true;
            self.arm_shield_started_at_ms = None;
            self.keep_alive_confirm_streak = self.keep_alive_confirm_streak.saturating_add(1);
            if self.keep_alive_confirm_streak >= 2 && single_subject_unbroken {
                self.has_verified_neural_owner = true;
            }
            self.similarity = self.similarity * 0.65 + best_raw_cos * 0.35;
            self.continuity_trust =
                (self.continuity_trust + if patch_supports_continuity { 0.12 } else { 0.08 }).min(1.0);
            self.mismatch_streak = 0;
            self.shielded_mismatch_streak = 0;
            self.last_face_seen_ms = now_ms;
            if let Some(b) = cur_box {
                self.last_box = Some(b);
            }
            if let Some(t) = cur_pose_torso {
                self.last_pose_torso = Some(t);
            }
            // Safe exercise-distance self-calibration when unbroken owner sits calmly at rehab distance
            // (allows initialization even before torso baseline is locked so 3.1m startup never deadlocks)
            let allow_distance_anchor = single_subject_unbroken
                && face_score >= 0.55
                && is_long_distance
                && !is_active_arm_elevation
                && (torso_sim < 0.0 || torso_sim >= 0.65)
                && (if is_relu6 {
                    enrolled_raw_cos >= 0.77 && enrolled_centered_cos >= 0.55
                } else {
                    enrolled_raw_cos >= 0.64
                });
            return [
                0.0,
                1.0,
                self.similarity as f32,
                self.continuity_trust as f32,
                torso_sim as f32,
                0.0,
                seat_swap_evidence as f32,
                0.0,
                if allow_distance_anchor { 1.0 } else { 0.0 },
                if single_subject_unbroken { 1.0 } else { 0.0 },
            ];
        }

        // 3b. Smooth 3.1m Auto-Recovery from UNAUTHORIZED_PERSON when the real owner returns
        // (requires 2 consecutive keep-alive frames + consistent garment, strong patch, or strong centered score)
        if self.status_code == 1
            && keep_alive_matched
            && seat_swap_evidence < 0.35
            && (torso_sim >= 0.70
                || patch_supports_continuity
                || (is_relu6 && best_centered_cos >= 0.60)
                || (!is_relu6 && best_raw_cos >= 0.62))
        {
            self.keep_alive_confirm_streak = self.keep_alive_confirm_streak.saturating_add(1);
            self.last_face_seen_ms = now_ms;
            if self.keep_alive_confirm_streak >= 2 {
                self.status_code = 0;
                self.can_exercise = true;
                self.has_verified_neural_owner = true;
                self.arm_shield_started_at_ms = None;
                self.similarity = best_raw_cos.max(0.75);
                self.continuity_trust = if patch_supports_continuity { 0.84 } else { 0.78 };
                self.mismatch_streak = 0;
                self.shielded_mismatch_streak = 0;
                if let Some(b) = cur_box {
                    self.last_box = Some(b);
                }
                if let Some(t) = cur_pose_torso {
                    self.last_pose_torso = Some(t);
                }
                return [
                    0.0,
                    1.0,
                    self.similarity as f32,
                    self.continuity_trust as f32,
                    torso_sim as f32,
                    0.0,
                    seat_swap_evidence as f32,
                    0.0,
                    0.0,
                    if single_subject_unbroken { 1.0 } else { 0.0 },
                ];
            }
            return [
                1.0,
                0.0,
                best_raw_cos as f32,
                self.continuity_trust as f32,
                torso_sim as f32,
                0.0,
                seat_swap_evidence as f32,
                self.mismatch_streak as f32,
                0.0,
                if single_subject_unbroken { 1.0 } else { 0.0 },
            ];
        }

        // 4. Rust Multi-Signal Active Exercise / Long-Distance Shadow Continuity Shield
        // Prevents false impostor popups when the SAME neurally-verified owner raises arms
        // overhead (150-180 deg) or rests between reps at 1.8-3.5m in dim/backlit lighting,
        // while blocking unverified PIN impostors, catastrophic strangers, and >7000ms arm-shield abuse.
        const MAX_CONTINUOUS_ARM_SHIELD_MS: f64 = 7000.0;
        let occlusion_shield_eligible = prev_verified
            && single_subject_unbroken
            && self.continuity_trust >= 0.42
            && (is_active_arm_elevation || is_long_distance);

        if occlusion_shield_eligible && face_count > 0 {
            let neural_catastrophic_stranger = if is_relu6 {
                best_raw_cos < 0.74 && best_centered_cos < 0.28
            } else {
                best_raw_cos < 0.42
            };
            // Hardened mid-rep arm shield:
            // Requires prior neural verification, non-catastrophic neural similarity, locked shirt match (>= 0.62),
            // and a hard 7000ms maximum continuous arm-shield duration without neural re-verification.
            let arm_shield_candidates_ok = self.has_verified_neural_owner
                && !neural_catastrophic_stranger
                && is_active_arm_elevation
                && torso_sim >= 0.62;
            let arm_shield_within_budget = if arm_shield_candidates_ok {
                let started_ms = self.arm_shield_started_at_ms.unwrap_or(now_ms);
                (now_ms - started_ms).max(0.0) <= MAX_CONTINUOUS_ARM_SHIELD_MS
            } else {
                false
            };
            let mid_rep_arm_shield = arm_shield_candidates_ok && arm_shield_within_budget;
            let long_dist_shadow_ok = !is_active_arm_elevation
                && is_long_distance
                && !neural_catastrophic_stranger
                && !patch_mismatch
                && (torso_sim < 0.0 || torso_sim >= 0.58);

            if mid_rep_arm_shield || long_dist_shadow_ok {
                let shield_permanent = mid_rep_arm_shield
                    || (long_dist_shadow_ok && self.has_verified_neural_owner);
                self.shielded_mismatch_streak = if shield_permanent {
                    0
                } else {
                    self.shielded_mismatch_streak.saturating_add(1)
                };
                // Before the owner has ever been neurally verified at rehab distance (e.g. fresh PIN login),
                // cap unverified calm long-distance grace at 6 checks (~2.7s) so a stranger cannot bypass.
                if shield_permanent || self.shielded_mismatch_streak <= 6 {
                    if mid_rep_arm_shield && self.arm_shield_started_at_ms.is_none() {
                        self.arm_shield_started_at_ms = Some(now_ms);
                    }
                    self.status_code = 0;
                    self.can_exercise = true;
                    self.mismatch_streak = 0;
                    self.continuity_trust = if patch_supports_continuity {
                        (self.continuity_trust + 0.04).clamp(0.66, 1.0)
                    } else {
                        self.continuity_trust.max(0.62)
                    };
                    self.last_face_seen_ms = now_ms;
                    if let Some(b) = cur_box {
                        self.last_box = Some(b);
                    }
                    if let Some(t) = cur_pose_torso {
                        self.last_pose_torso = Some(t);
                    }
                    let torso_term = if torso_sim >= 0.0 { torso_sim } else { 0.85 };
                    let patch_term = if patch_supports_continuity {
                        patch_zncc.clamp(0.55, 1.0)
                    } else {
                        torso_term
                    };
                    let fused_conf = (self.similarity * 0.50
                        + self.continuity_trust * 0.25
                        + torso_term * 0.15
                        + patch_term * 0.10)
                        .clamp(0.60, 0.99);
                    return [
                        0.0,
                        1.0,
                        fused_conf as f32,
                        self.continuity_trust as f32,
                        torso_sim as f32,
                        1.0, // occlusion_shield_active!
                        seat_swap_evidence as f32,
                        0.0,
                        0.0,
                        1.0,
                    ];
                }
            }
        }

        // 5. Unmatched Clear Foreground Face (Real Stranger or Post-Seat-Swap)
        if face_count > 0 && has_eval_emb && face_score >= 0.45 {
            self.keep_alive_confirm_streak = 0;
            self.mismatch_streak = self.mismatch_streak.saturating_add(1);
            if seat_swap_evidence >= 0.35 {
                self.continuity_trust =
                    (self.continuity_trust - (0.35 + seat_swap_evidence * 0.35)).max(0.0);
            } else {
                self.continuity_trust = (self.continuity_trust - 0.14).max(0.0);
            }
            self.last_face_seen_ms = now_ms;
            let required_streak: u32 =
                if seat_swap_evidence >= 0.38 || (!self.has_verified_neural_owner && is_clear_impostor) {
                    2
                } else if self.has_verified_neural_owner && single_subject_unbroken {
                    if is_clear_impostor { 5 } else { 7 }
                } else if is_clear_impostor {
                    2
                } else {
                    4
                };
            if self.mismatch_streak >= required_streak {
                self.status_code = 1; // UNAUTHORIZED_PERSON
                self.can_exercise = false;
                self.arm_shield_started_at_ms = None;
                self.similarity = best_raw_cos;
                return [
                    1.0,
                    0.0,
                    best_raw_cos as f32,
                    self.continuity_trust as f32,
                    torso_sim as f32,
                    0.0,
                    seat_swap_evidence as f32,
                    self.mismatch_streak as f32,
                    0.0,
                    if single_subject_unbroken { 1.0 } else { 0.0 },
                ];
            }
            return [
                self.status_code as f32,
                if self.can_exercise { 1.0 } else { 0.0 },
                self.similarity as f32,
                self.continuity_trust as f32,
                torso_sim as f32,
                0.0,
                seat_swap_evidence as f32,
                self.mismatch_streak as f32,
                0.0,
                if single_subject_unbroken { 1.0 } else { 0.0 },
            ];
        }

        // 6. Face present without usable embedding (blur/low face_score/occlusion) -> preserve current state
        if face_count > 0 && (!has_eval_emb || face_score < 0.45) {
            self.last_face_seen_ms = now_ms;
            return [
                self.status_code as f32,
                if self.can_exercise { 1.0 } else { 0.0 },
                self.similarity as f32,
                self.continuity_trust as f32,
                torso_sim as f32,
                if is_active_arm_elevation && prev_verified && self.has_verified_neural_owner {
                    1.0
                } else {
                    0.0
                },
                seat_swap_evidence as f32,
                self.mismatch_streak as f32,
                0.0,
                if single_subject_unbroken { 1.0 } else { 0.0 },
            ];
        }

        // 7. No face in frame: extend grace window during active overhead arm raise
        // (e.g. clasped arms crossing directly in front of face), else standard 2500ms grace.
        let grace_ms = if prev_verified
            && self.has_verified_neural_owner
            && is_active_arm_elevation
            && pose_person_count == 1
        {
            4500.0
        } else {
            2500.0
        };
        if gap_ms > grace_ms {
            self.status_code = 2; // NO_OWNER_FACE
            self.can_exercise = false;
            self.arm_shield_started_at_ms = None;
            self.similarity = 0.0;
            self.mismatch_streak = 0;
            self.keep_alive_confirm_streak = 0;
            self.continuity_trust = (self.continuity_trust - 0.35).max(0.0);
            return [
                2.0,
                0.0,
                0.0,
                self.continuity_trust as f32,
                torso_sim as f32,
                0.0,
                seat_swap_evidence as f32,
                0.0,
                0.0,
                0.0,
            ];
        }

        self.mismatch_streak = 0;
        [
            self.status_code as f32,
            if self.can_exercise { 1.0 } else { 0.0 },
            self.similarity as f32,
            self.continuity_trust as f32,
            torso_sim as f32,
            if is_active_arm_elevation && prev_verified { 1.0 } else { 0.0 },
            seat_swap_evidence as f32,
            0.0,
            0.0,
            if single_subject_unbroken { 1.0 } else { 0.0 },
        ]
    }
}

#[no_mangle]
pub extern "C" fn rehab_owner_guard_create(now_ms: f64) -> usize {
    Box::into_raw(Box::new(RehabOwnerGuardEngine::new(now_ms))) as usize
}

#[no_mangle]
pub unsafe extern "C" fn rehab_owner_guard_reset(handle: usize, now_ms: f64) {
    if handle != 0 {
        (*(handle as *mut RehabOwnerGuardEngine)).reset(now_ms);
    }
}

#[no_mangle]
pub unsafe extern "C" fn rehab_owner_guard_update_torso_wasm(
    handle: usize,
    sig48_ptr: *const f32,
    is_trusted_owner: i32,
) -> f32 {
    if handle == 0 || sig48_ptr.is_null() {
        return -1.0;
    }
    let sig_slice = slice::from_raw_parts(sig48_ptr, 48);
    let mut sig = [0.0_f32; 48];
    sig.copy_from_slice(sig_slice);
    (*(handle as *mut RehabOwnerGuardEngine)).update_torso_sig(&sig, is_trusted_owner != 0) as f32
}

#[no_mangle]
pub unsafe extern "C" fn rehab_owner_guard_step_wasm(
    handle: usize,
    in_params_ptr: *const f32,
    now_ms: f64,
    out_verdict_ptr: *mut f32,
) {
    if handle == 0 || in_params_ptr.is_null() || out_verdict_ptr.is_null() {
        return;
    }
    let in_slice = slice::from_raw_parts(in_params_ptr, 23);
    let mut p = [0.0_f32; 23];
    p.copy_from_slice(in_slice);
    let verdict = (*(handle as *mut RehabOwnerGuardEngine)).step(&p, now_ms);
    let out = slice::from_raw_parts_mut(out_verdict_ptr, 10);
    out.copy_from_slice(&verdict);
}

#[no_mangle]
pub unsafe extern "C" fn rehab_owner_guard_free(handle: usize) {
    if handle != 0 {
        let _ = Box::from_raw(handle as *mut RehabOwnerGuardEngine);
    }
}

// ============================================================================
// 15. (v8.2) Precision 3D Orthonormal Torso-Frame Clinical Goniometer (0-90-180 deg)
//            & Per-Rep Robust Statistical Scorer
// ============================================================================

/// Solves ultra-precise anatomical shoulder elevation angles (0.0 .. 180.0 deg) in a
/// true aspect-corrected orthonormal torso coordinate frame `(e_out, e_down)` built directly
/// from the patient's spine (`mid_shoulder -> mid_hip`) and shoulder axis:
///
/// - **Exact 0 deg**: arm resting down along torso (`v_down > 0, v_out = 0`).
/// - **Exact 90 deg (half-body / shoulder height)**: horizontal lateral abduction OR horizontal
///   forward flexion (`v_down = 0`) with zero webcam aspect distortion or monocular Z-drift.
/// - **Exact 180 deg (full overhead)**: straight vertical overhead including natural medial
///   wrist convergence / hands touching above the head (signed `atan2` prevents `acos` folding
///   180 deg backward to ~169 deg!).
/// - **Elbow cheat guard**: blends 55% humerus + 45% full-arm when elbow >= 132 deg; uses pure
///   humerus angle when elbow is bent (< 132 deg) so forearm curls never inflate shoulder ROM.
///
/// Returns 12 packed `f32` outputs:
/// - `[0]`  `left_abduction_deg` (0..180)
/// - `[1]`  `right_abduction_deg` (0..180)
/// - `[2]`  `left_flexion_deg` (0..180)
/// - `[3]`  `right_flexion_deg` (0..180)
/// - `[4]`  `left_elbow_deg` (0..180)
/// - `[5]`  `right_elbow_deg` (0..180)
/// - `[6]`  `trunk_tilt_signed_deg` (-90..+90)
/// - `[7]`  `left_lateral_ratio` (signed outward ratio / shoulder span)
/// - `[8]`  `right_lateral_ratio` (signed outward ratio / shoulder span)
/// - `[9]`  `left_valid` (1.0 or 0.0)
/// - `[10]` `right_valid` (1.0 or 0.0)
/// - `[11]` `bilateral_symmetry_pct` (0..100)
pub fn solve_precision_arm_goniometer_core(
    pose33_flat: &[f32],
    world33_flat: &[f32],
    video_aspect: f32,
    plane_mode: u32,
    baseline_upper_arm_len: f32,
) -> [f32; 12] {
    if pose33_flat.len() < 25 * 4 {
        return [0.0; 12];
    }

    let aspect = clamp_f64(video_aspect as f64, 0.45, 2.50);
    let upper_min_vis = 0.02_f64;
    let has_world = world33_flat.len() >= 25 * 4;

    let (nose, nose_v) = lm4(pose33_flat, 0);
    let (l_sh, l_sh_v) = lm4(pose33_flat, 11);
    let (r_sh, r_sh_v) = lm4(pose33_flat, 12);
    let (l_hip, l_hip_v) = lm4(pose33_flat, 23);
    let (r_hip, r_hip_v) = lm4(pose33_flat, 24);

    let to_metric = |p: [f64; 3]| -> [f64; 2] { [p[0] * aspect, p[1]] };
    let l_sh_m = to_metric(l_sh);
    let r_sh_m = to_metric(r_sh);
    let both_sh_vis = l_sh_v >= 0.25 && r_sh_v >= 0.25;

    let sh_span_x = if both_sh_vis {
        (l_sh[0] - r_sh[0]).abs().max(0.08)
    } else {
        0.20
    };
    let sh_span_m = if both_sh_vis {
        ((l_sh_m[0] - r_sh_m[0]).hypot(l_sh_m[1] - r_sh_m[1])).max(0.08)
    } else {
        0.20 * aspect
    };

    // 1. Build aspect-corrected orthonormal downward spine axis `e_down`
    let mid_sh_m = [
        (l_sh_m[0] + r_sh_m[0]) * 0.5,
        (l_sh_m[1] + r_sh_m[1]) * 0.5,
    ];
    let mid_hip_y = (l_hip[1] + r_hip[1]) * 0.5;
    let mid_sh_y = (l_sh[1] + r_sh[1]) * 0.5;
    let hips_valid = both_sh_vis
        && l_hip_v >= 0.20
        && r_hip_v >= 0.20
        && mid_hip_y <= 0.96
        && (mid_hip_y - mid_sh_y) >= 0.14;

    let e_down: [f64; 2] = if hips_valid {
        let l_hip_m = to_metric(l_hip);
        let r_hip_m = to_metric(r_hip);
        let dx = (l_hip_m[0] + r_hip_m[0]) * 0.5 - mid_sh_m[0];
        let dy = (l_hip_m[1] + r_hip_m[1]) * 0.5 - mid_sh_m[1];
        let n = dx.hypot(dy).max(1e-6);
        [dx / n, dy / n]
    } else if both_sh_vis {
        // Seated close-up with hips cropped: gently combine perpendicular-to-shoulders with image gravity
        let sdx = l_sh_m[0] - r_sh_m[0];
        let sdy = l_sh_m[1] - r_sh_m[1];
        let sn = sdx.hypot(sdy).max(1e-6);
        let mut px = -sdy / sn;
        let mut py = sdx / sn;
        if py < 0.0 {
            px = -px;
            py = -py;
        }
        let gx = px * 0.25;
        let gy = py * 0.25 + 0.75;
        let gn = gx.hypot(gy).max(1e-6);
        [gx / gn, gy / gn]
    } else {
        [0.0, 1.0]
    };

    let trunk_tilt_signed_deg = ((-e_down[0]).atan2(e_down[1].max(1e-5)) * (180.0 / PI))
        .clamp(-90.0, 90.0);

    // 3D world torso vertical axis when worldLandmarks carry genuine symmetric metric coordinates
    let world_down: [f64; 3] = if has_world && hips_valid {
        let (wl_sh, _) = lm4(world33_flat, 11);
        let (wr_sh, _) = lm4(world33_flat, 12);
        let (wl_hip, _) = lm4(world33_flat, 23);
        let (wr_hip, _) = lm4(world33_flat, 24);
        let metric_symmetric_shoulders = wl_sh[0].abs() < 0.45
            && wr_sh[0].abs() < 0.45
            && (wl_sh[1] - wr_sh[1]).abs() < 0.20;
        let dx = (wl_hip[0] + wr_hip[0]) * 0.5 - (wl_sh[0] + wr_sh[0]) * 0.5;
        let dy = (wl_hip[1] + wr_hip[1]) * 0.5 - (wl_sh[1] + wr_sh[1]) * 0.5;
        let dz = (wl_hip[2] + wr_hip[2]) * 0.5 - (wl_sh[2] + wr_sh[2]) * 0.5;
        let n = (dx * dx + dy * dy + dz * dz).sqrt();
        if metric_symmetric_shoulders && n >= 0.15 && dy > 0.10 {
            [dx / n, dy / n, dz / n]
        } else {
            [0.0, 1.0, 0.0]
        }
    } else {
        [0.0, 1.0, 0.0]
    };

    let torso_span_m = if hips_valid {
        let l_hip_m = to_metric(l_hip);
        let r_hip_m = to_metric(r_hip);
        let mid_hip_m = [(l_hip_m[0] + r_hip_m[0]) * 0.5, (l_hip_m[1] + r_hip_m[1]) * 0.5];
        (mid_hip_m[0] - mid_sh_m[0]).hypot(mid_hip_m[1] - mid_sh_m[1])
    } else {
        0.0
    };
    // Strictly aspect-invariant metric arm reference lengths (9:16 portrait, 4:3, and 16:9 landscape):
    // - `wrist_up_ref` (sphere-IK depth radius when hips are cropped in close-up framing):
    //   biacromial joint-center width -> full wrist reach is ~2.18 * sh_span_m when seated close-up.
    // - `overhead_reach_ref` (true vertical overhead pole reach relative to torso/shoulders).
    let wrist_up_ref = if hips_valid {
        (torso_span_m * 1.02).max(sh_span_m * 1.54)
    } else {
        sh_span_m * 2.18
    };
    let overhead_reach_ref = if hips_valid {
        (torso_span_m * 1.02).max(sh_span_m * 1.08)
    } else {
        sh_span_m * 1.38
    };
    let upper_arm_ref = if baseline_upper_arm_len.is_finite() && baseline_upper_arm_len > 0.06 {
        clamp_f64(baseline_upper_arm_len as f64, wrist_up_ref * 0.46, wrist_up_ref * 0.62)
    } else {
        (wrist_up_ref * 0.54).max(0.08)
    };
    let overhead_upper_ref = (overhead_reach_ref * 0.52).max(0.08);
    let _ = sh_span_x;

    // Orthonormal outward lateral axis per side (strictly orthogonal to `e_down`)
    let outward_axis = |is_left: bool| -> [f64; 2] {
        let perp = [-e_down[1], e_down[0]];
        if both_sh_vis {
            let active = if is_left { l_sh_m } else { r_sh_m };
            let opp = if is_left { r_sh_m } else { l_sh_m };
            let dot = (active[0] - opp[0]) * perp[0] + (active[1] - opp[1]) * perp[1];
            if dot >= 0.0 {
                perp
            } else {
                [-perp[0], -perp[1]]
            }
        } else if is_left {
            if perp[0] >= 0.0 { perp } else { [-perp[0], -perp[1]] }
        } else if perp[0] <= 0.0 {
            perp
        } else {
            [-perp[0], -perp[1]]
        }
    };

    // Solve one side: returns (abduction_deg, flexion_deg, elbow_deg, lateral_ratio, valid)
    let solve_side = |is_left: bool| -> (f64, f64, f64, f64, bool) {
        let (sh_i, el_i, wr_i) = if is_left { (11, 13, 15) } else { (12, 14, 16) };
        let (sh, sh_v) = lm4(pose33_flat, sh_i);
        let (el, el_v) = lm4(pose33_flat, el_i);
        let (wr, wr_v) = lm4(pose33_flat, wr_i);
        if sh_v < upper_min_vis || (!sh[0].is_finite() || !sh[1].is_finite()) {
            return (0.0, 0.0, 180.0, 0.0, false);
        }
        let el_ok = el_v >= upper_min_vis && el[0].is_finite() && el[1].is_finite();
        let wr_ok = wr_v >= upper_min_vis && wr[0].is_finite() && wr[1].is_finite();
        if !el_ok && !wr_ok {
            return (0.0, 0.0, 180.0, 0.0, false);
        }

        let sh_m = to_metric(sh);
        let e_out = outward_axis(is_left);

        // Exact 3D interior elbow angle (world preferred when bones valid, else aspect-scaled 3D)
        let mut elbow_deg = 180.0_f64;
        if el_ok && wr_ok && sh_v >= 0.30 && el_v >= 0.30 && wr_v >= 0.30 {
            let mut used_world_elbow = false;
            if has_world {
                let (w_sh, _) = lm4(world33_flat, sh_i);
                let (w_el, _) = lm4(world33_flat, el_i);
                let (w_wr, _) = lm4(world33_flat, wr_i);
                let u_len = ((w_sh[0] - w_el[0]).powi(2)
                    + (w_sh[1] - w_el[1]).powi(2)
                    + (w_sh[2] - w_el[2]).powi(2))
                .sqrt();
                let f_len = ((w_wr[0] - w_el[0]).powi(2)
                    + (w_wr[1] - w_el[1]).powi(2)
                    + (w_wr[2] - w_el[2]).powi(2))
                .sqrt();
                if u_len >= 0.08 && f_len >= 0.08 {
                    elbow_deg = clamp_f64(angle_3d_deg(w_sh, w_el, w_wr), 0.0, 180.0);
                    used_world_elbow = true;
                }
            }
            if !used_world_elbow {
                elbow_deg = clamp_f64(
                    angle_3d_deg(
                        [sh[0] * aspect, sh[1], sh[2] * aspect],
                        [el[0] * aspect, el[1], el[2] * aspect],
                        [wr[0] * aspect, wr[1], wr[2] * aspect],
                    ),
                    0.0,
                    180.0,
                );
            }
        }
        let elbow_straight = elbow_deg >= 132.0;

        // --- A. Signed Coronal Abduction Angle (exact 0 / 90 / 180 with overhead medial convergence) ---
        let measure_coronal_seg = |pt: [f64; 3]| -> Option<(f64, f64, f64)> {
            let pm = to_metric(pt);
            let vx = pm[0] - sh_m[0];
            let vy = pm[1] - sh_m[1];
            let vlen = vx.hypot(vy);
            if vlen < 0.015 {
                return None;
            }
            let v_down = vx * e_down[0] + vy * e_down[1];
            let v_out = vx * e_out[0] + vy * e_out[1];
            let unsigned_deg = (v_out.abs().atan2(v_down)) * (180.0 / PI);
            let signed_deg = if v_out >= 0.0 {
                unsigned_deg
            } else if v_down < 0.0 && unsigned_deg >= 138.0 {
                // Hands converging / touching straight overhead (e.g. +10 deg inward past 180)
                // NEVER fold backward to ~169 deg; smoothly clamp at true 180.0 deg!
                clamp_f64(180.0 + (180.0 - unsigned_deg), 138.0, 180.0)
            } else if v_down < 0.0 && unsigned_deg >= 90.0 {
                unsigned_deg
            } else {
                // Below shoulder crossing slightly inward across waist/lap -> stays low near rest
                clamp_f64(unsigned_deg * 0.35, 0.0, 35.0)
            };
            Some((clamp_f64(signed_deg, 0.0, 180.0), v_out / sh_span_m, v_down))
        };

        let cor_el = if el_ok { measure_coronal_seg(el) } else { None };
        let cor_wr = if wr_ok { measure_coronal_seg(wr) } else { None };

        let el_up = cor_el.map(|(_, _, vd)| -vd).unwrap_or(0.0);
        let wr_up = cor_wr.map(|(_, _, vd)| -vd).unwrap_or(0.0);
        let elbow_high_above_shoulder = el_ok && el_up >= sh_span_m * 0.42;
        // Anatomical head-level gate: at true 170-180 deg overhead, the elbow rises beside the ear/head
        // (el.y <= nose.y + 0.24 * sh_span_m), whereas at 120-155 deg forward raises the elbow stays well below the face!
        let elbow_near_or_above_head = el_ok
            && (if nose_v >= 0.25 {
                el[1] <= nose[1] + sh_span_m * 0.24
            } else {
                el_up >= overhead_upper_ref * 0.80
            });

        // Top-border clip rescue: when a user stretches straight overhead so high that the wrist
        // reaches or exits the top camera border (y <= 0.06 or low visibility), MediaPipe clamps
        // the wrist at the border and artificially bends the 2D elbow; trust the vertical humerus!
        let wrist_clipped_top_overhead = elbow_high_above_shoulder
            && elbow_near_or_above_head
            && (!wr_ok || wr[1] <= 0.06 || wr_v < 0.35);

        let wrist_high_above_head = wr_ok
            && elbow_near_or_above_head
            && ((nose_v >= 0.25 && wr[1] < nose[1] - sh_span_m * 0.24)
                || (nose_v < 0.25 && wr_up >= overhead_reach_ref * 0.82)
                || (wr[1] <= 0.08 && el_up >= sh_span_m * 0.42));

        let mut abduction_deg = match (cor_el, cor_wr) {
            (Some((ed, _, _)), Some((wd, _, _))) => {
                if wrist_clipped_top_overhead && ed >= 158.0 {
                    ed.max(0.55 * ed + 0.45 * wd)
                } else if elbow_straight {
                    0.55 * ed + 0.45 * wd
                } else {
                    ed
                }
            }
            (Some((ed, _, _)), None) => ed,
            (None, Some((wd, _, _))) => wd,
            (None, None) => 0.0,
        };

        // v9.0 Anatomical Acromion-Deltoid Overhead Closure (C0-continuous, zero inflation on <= 165 deg wide-V):
        // Real human anatomy places the elbow ~8-14 deg lateral to the acromion at full 180 deg overhead
        // reach (head + deltoid clearance + carrying angle), which previously capped real users at ~166-169 deg.
        // 1. Parallel straight overhead beside ears (wr >= 168 deg, el >= 158 deg, wr_lat <= 0.36):
        //    True 160 deg wide-V has wr=160 (<168) and wr_lat~0.65 (>0.36) -> 0.0 deg boost (stays exact 160.0!).
        if elbow_deg >= 125.0 && wrist_high_above_head {
            if let (Some((ed, _, _)), Some((wd, wr_lat, _))) = (cor_el, cor_wr) {
                if wd >= 168.0 && ed >= 158.0 && wr_lat <= 0.36 {
                    let wr_t = clamp_f64((wd - 168.0) / 4.0, 0.0, 1.0);
                    let el_t = clamp_f64((ed - 158.0) / 6.0, 0.0, 1.0);
                    let lat_t = clamp_f64((0.36 - wr_lat.max(0.0)) / 0.14, 0.0, 1.0);
                    let closure_t = wr_t * el_t * lat_t;
                    abduction_deg = clamp_f64(
                        abduction_deg + (180.0 - abduction_deg) * closure_t,
                        0.0,
                        180.0,
                    );
                }
                // 2. Hands converging / touching / clasped overhead above crown (natural diamond arch el >= 152 deg)
                if wd >= 174.0 && ed >= 152.0 && wr_lat <= 0.22 {
                    let touch_t = clamp_f64((ed - 152.0) / 6.0, 0.0, 1.0)
                        * clamp_f64((wd - 174.0) / 3.0, 0.0, 1.0);
                    abduction_deg = clamp_f64(
                        abduction_deg + (180.0 - abduction_deg) * touch_t,
                        0.0,
                        180.0,
                    );
                }
            }
        }
        // 3. Top-border clipped overhead rescue: user raised so high the hand exited the top edge of webcam
        if wrist_clipped_top_overhead {
            if let Some((ed, _, _)) = cor_el {
                if ed >= 160.0 {
                    let clip_t = clamp_f64((ed - 160.0) / 8.0, 0.0, 1.0);
                    abduction_deg = clamp_f64(
                        abduction_deg.max(ed + (180.0 - ed) * clip_t),
                        0.0,
                        180.0,
                    );
                }
            }
        }
        // 4. Residual shoulder-capsule polish once already genuinely >= 172 deg high overhead
        if elbow_straight && wrist_high_above_head && abduction_deg >= 172.0 {
            let bonus = clamp_f64((abduction_deg - 172.0) / 5.0, 0.0, 1.0) * 8.0;
            abduction_deg = clamp_f64(abduction_deg + bonus, 0.0, 180.0);
        }

        let lateral_ratio = match (cor_wr, cor_el) {
            (Some((_, lr, _)), _) => lr,
            (None, Some((_, lr, _))) => lr,
            _ => 0.0,
        };

        // --- B. Sagittal Forward Flexion Angle (exact 0 / 90 horizontal forward / 180 overhead) ---
        // Returns (flexion_deg, z_to_vertical_ratio) so overhead monocular Z-bias is cleanly detected & removed.
        let measure_flexion_seg = |pt: [f64; 3], pt_idx: usize, is_wrist: bool| -> Option<(f64, f64)> {
            let dx = (pt[0] - sh[0]) * aspect;
            let dy = pt[1] - sh[1];
            let dz_sensor = (pt[2] - sh[2]) * aspect;
            let ref_len = if is_wrist { wrist_up_ref } else { wrist_up_ref * 0.54 };
            let len_2d = dx.hypot(dy);
            let dz_sphere = (ref_len * ref_len - dx * dx - dy * dy).max(0.0).sqrt();

            let is_plane_restricted = plane_mode == 0 || plane_mode == 1;
            let sagittal_weight = if is_plane_restricted || dx.abs() <= sh_span_m * 0.45 {
                1.0
            } else {
                clamp_f64(1.0 - (dx.abs() - sh_span_m * 0.45) / (sh_span_m * 0.45), 0.0, 1.0)
            };

            let proj_el = if el_ok {
                let edx = (el[0] - sh[0]) * aspect;
                let edy = el[1] - sh[1];
                (edx.hypot(edy) / upper_arm_ref.max(0.08)).clamp(0.0, 1.0)
            } else {
                (len_2d / ref_len.max(0.08)).clamp(0.0, 1.0)
            };
            let bone_foreshorten = if plane_mode != 1 && dy <= sh_span_m * 0.45 {
                clamp_f64((sh_span_m * 0.45 - dy) / (sh_span_m * 0.25), 0.0, 1.0)
                    * clamp_f64((0.82 - proj_el) / 0.35, 0.0, 1.0)
            } else {
                0.0
            };
            let foreshortened_forward = if plane_mode != 1 && dy <= sh_span_m * 0.38 {
                bone_foreshorten.max(
                    clamp_f64((sh_span_m * 0.38 - dy) / (sh_span_m * 0.25), 0.0, 1.0)
                        * clamp_f64((ref_len * 0.68 - len_2d) / (ref_len * 0.26), 0.0, 1.0),
                )
            } else {
                0.0
            };
            let down_forward_weight = if plane_mode == 1 {
                0.0
            } else if dy > 0.0 {
                clamp_f64(dz_sensor.abs() / 0.14, 0.0, 1.0).max(foreshortened_forward)
            } else {
                1.0
            };
            // Taper sphere depth completion near vertical overhead so straight-up arms hit 175-180 deg
            let overhead_taper = if dy < 0.0 {
                clamp_f64((0.90 - dy.abs() / ref_len.max(0.05)) / 0.18, 0.0, 1.0)
            } else {
                1.0
            };
            let abs_dz = dz_sensor
                .abs()
                .max(dz_sphere * sagittal_weight * down_forward_weight * overhead_taper);
            let horiz_xz = dx.hypot(abs_dz);
            let mag_3d = (dx * dx + dy * dy + abs_dz * abs_dz).sqrt();
            let sensor_z_ratio = if dy < -0.02 {
                dz_sensor.abs() / (-dy)
            } else {
                9.9
            };
            let angle_2d_ik = if mag_3d >= 0.02 {
                Some((horiz_xz.atan2(dy) * (180.0 / PI), sensor_z_ratio))
            } else {
                None
            };

            if has_world {
                let (w_sh, _) = lm4(world33_flat, sh_i);
                let (w_pt, _) = lm4(world33_flat, pt_idx);
                if w_sh[0].is_finite()
                    && w_sh[1].is_finite()
                    && w_pt[0].is_finite()
                    && w_pt[1].is_finite()
                {
                    let wdx = w_pt[0] - w_sh[0];
                    let wdy = w_pt[1] - w_sh[1];
                    let wdz = w_pt[2] - w_sh[2];
                    let wlen = (wdx * wdx + wdy * wdy + wdz * wdz).sqrt();
                    if wlen >= 0.08 {
                        let w_down_comp = wdx * world_down[0] + wdy * world_down[1] + wdz * world_down[2];
                        let w_horiz = (wlen * wlen - w_down_comp * w_down_comp).max(0.0).sqrt();
                        let world_deg = w_horiz.atan2(w_down_comp) * (180.0 / PI);
                        let world_z_ratio = if w_down_comp < -0.04 {
                            wdz.abs() / (-w_down_comp)
                        } else {
                            9.9
                        };

                        if let Some((a2d, _)) = angle_2d_ik {
                            let strongly_foreshortened = plane_mode != 1
                                && a2d >= 65.0
                                && dy <= sh_span_m * 0.45
                                && dx.abs() <= sh_span_m * 0.85
                                && len_2d <= ref_len * 0.68;
                            if strongly_foreshortened && world_deg < a2d - 18.0 {
                                return Some((0.15 * world_deg + 0.85 * a2d, world_z_ratio));
                            }
                        }
                        return Some((world_deg, world_z_ratio));
                    }
                }
            }
            angle_2d_ik
        };

        let flx_el = if el_ok { measure_flexion_seg(el, el_i, false) } else { None };
        let flx_wr = if wr_ok { measure_flexion_seg(wr, wr_i, true) } else { None };
        let mut flexion_deg = match (flx_el, flx_wr) {
            (Some((ed, _)), Some((wd, _))) => {
                if wrist_clipped_top_overhead && ed >= 158.0 {
                    ed.max(0.65 * ed + 0.35 * wd)
                } else if elbow_straight {
                    0.65 * ed + 0.35 * wd
                } else {
                    ed
                }
            }
            (Some((ed, _)), None) => ed,
            (None, Some((wd, _))) => wd,
            (None, None) => 0.0,
        };
        let eff_z_ratio = match (flx_el, flx_wr) {
            (Some((_, ez)), Some((_, wz))) => {
                if wrist_clipped_top_overhead {
                    ez
                } else {
                    ez.min(wz)
                }
            }
            (Some((_, ez)), None) => ez,
            (None, Some((_, wz))) => wz,
            (None, None) => 9.9,
        };

        // v9.0 Monocular Overhead Z-Debiasing & North-Pole Plane Convergence (162 -> 180 deg):
        // On single-lens webcams, MediaPipe worldLandmarks injects -0.14m..-0.28m forward-Z depth bias
        // plus camera pitch tilt (~10-16 deg), capping true 180 deg overhead flexion at ~148-162 deg.
        // Near the vertical pole above the head (where sagittal & coronal planes converge to `-e_down`),
        // smoothly fuse toward Z-free aspect-corrected `abduction_deg` ONLY when BOTH:
        //   (a) vertical arm reach is genuinely high overhead (>= 76% of full metric arm length), AND
        //   (b) forward depth ratio |dz / dy| <= 0.78 (rules out true 115-145 deg forward-angled raises!).
        let vert_reach_wr = if wr_ok {
            wr_up / overhead_reach_ref.max(0.10)
        } else {
            0.0
        };
        let vert_reach_el = if el_ok {
            el_up / overhead_upper_ref.max(0.08)
        } else {
            0.0
        };
        let peak_vert_reach = if wrist_clipped_top_overhead {
            vert_reach_el
        } else {
            vert_reach_wr.max(vert_reach_el * 0.96)
        };
        // Differentiate MediaPipe 3D worldLandmarks monocular Z-bias (<= 0.78) from pure 2D landmark Z (<= 0.26)
        let max_debias_z_ratio = if has_world { 0.78 } else { 0.26 };
        let debias_z_ramp = if has_world { 0.20 } else { 0.10 };
        if (elbow_deg >= 122.0 || wrist_clipped_top_overhead)
            && (wrist_high_above_head || wrist_clipped_top_overhead)
            && abduction_deg >= 162.0
            && eff_z_ratio <= max_debias_z_ratio
        {
            let reach_t = clamp_f64((peak_vert_reach - 0.72) / 0.16, 0.0, 1.0);
            let abd_t = clamp_f64((abduction_deg - 162.0) / 10.0, 0.0, 1.0);
            let z_ok_t = clamp_f64((max_debias_z_ratio - eff_z_ratio) / debias_z_ramp, 0.0, 1.0);
            let debias_blend = reach_t * abd_t * z_ok_t;
            if abduction_deg > flexion_deg {
                flexion_deg += (abduction_deg - flexion_deg) * debias_blend;
            }
        }
        if elbow_straight && wrist_high_above_head && flexion_deg >= 173.0 {
            let bonus = clamp_f64((flexion_deg - 173.0) / 4.5, 0.0, 1.0) * 7.0;
            flexion_deg = clamp_f64(flexion_deg + bonus, 0.0, 180.0);
        }

        (
            clamp_f64(abduction_deg, 0.0, 180.0),
            clamp_f64(flexion_deg, 0.0, 180.0),
            clamp_f64(elbow_deg, 0.0, 180.0),
            lateral_ratio,
            true,
        )
    };

    let (l_abd, l_flx, l_el, l_lat, l_ok) = solve_side(true);
    let (r_abd, r_flx, r_el, r_lat, r_ok) = solve_side(false);

    let (l_active, r_active) = if plane_mode == 1 {
        (l_abd, r_abd)
    } else {
        (l_flx, r_flx)
    };
    let symmetry_pct = if l_ok && r_ok {
        let peak = l_active.max(r_active);
        if peak >= 15.0 {
            clamp_f64(100.0 * (1.0 - (l_active - r_active).abs() / peak), 0.0, 100.0)
        } else {
            100.0
        }
    } else {
        0.0
    };

    let r1 = |v: f64| -> f32 { ((v * 10.0).round() / 10.0) as f32 };
    let r3 = |v: f64| -> f32 { ((v * 1000.0).round() / 1000.0) as f32 };

    [
        r1(l_abd),
        r1(r_abd),
        r1(l_flx),
        r1(r_flx),
        r1(l_el),
        r1(r_el),
        r1(trunk_tilt_signed_deg),
        r3(l_lat),
        r3(r_lat),
        if l_ok { 1.0 } else { 0.0 },
        if r_ok { 1.0 } else { 0.0 },
        r1(symmetry_pct),
    ]
}

#[no_mangle]
pub unsafe extern "C" fn solve_precision_arm_goniometer_wasm(
    pose_ptr: *const f32,
    pose_f32_len: usize,
    world_ptr: *const f32,
    world_f32_len: usize,
    video_aspect: f32,
    plane_mode: u32,
    baseline_upper_arm_len: f32,
    out_ptr: *mut f32,
) {
    if pose_ptr.is_null() || out_ptr.is_null() || pose_f32_len < 25 * 4 {
        return;
    }
    let pose = slice::from_raw_parts(pose_ptr, pose_f32_len);
    let world: &[f32] = if !world_ptr.is_null() && world_f32_len >= 25 * 4 {
        slice::from_raw_parts(world_ptr, world_f32_len)
    } else {
        &[]
    };
    let res = solve_precision_arm_goniometer_core(
        pose,
        world,
        video_aspect,
        plane_mode,
        baseline_upper_arm_len,
    );
    slice::from_raw_parts_mut(out_ptr, 12).copy_from_slice(&res);
}

/// v9.0 Boundary-Exact Fast-Pursuit Clinical ROM Smoother (`f64`).
/// Suppresses micro-jitter (`< 0.35 deg`) mid-range while ALWAYS locking cleanly onto exact
/// `180.0 deg` and `0.0 deg` endpoints (prevents deadband trapping at `179.6 deg` or `0.3 deg`).
pub fn step_clinical_rom_smoother_core(
    has_current: bool,
    current_rom: f32,
    target_rom: f32,
    dt_ms: f32,
) -> f32 {
    let safe_target = if target_rom.is_finite() {
        clamp_f64(target_rom as f64, 0.0, 180.0)
    } else {
        0.0
    };
    if !has_current || !current_rom.is_finite() {
        return safe_target as f32;
    }
    let cur = clamp_f64(current_rom as f64, 0.0, 180.0);
    let raw_delta = safe_target - cur;
    let abs_delta = raw_delta.abs();

    // Exact endpoint lock: never let the 0.35 deg jitter deadband trap the readout at 179.6 deg!
    if safe_target >= 179.6 && abs_delta <= 1.2 {
        return 180.0;
    }
    if safe_target <= 0.4 && abs_delta <= 1.2 {
        return 0.0;
    }
    if abs_delta < 0.35 {
        return cur as f32;
    }

    let safe_dt = clamp_f64(if dt_ms.is_finite() { dt_ms as f64 } else { 16.67 }, 1.0, 100.0);
    let adaptive_tau = if abs_delta >= 12.0 {
        3.0
    } else if abs_delta >= 4.0 {
        6.0
    } else {
        12.0
    };
    let alpha = 1.0 - (-safe_dt / adaptive_tau).exp();
    let ema_step = raw_delta * alpha;
    let max_step = (1800.0 * safe_dt) / 1000.0;
    let step = if ema_step > 0.0 {
        ema_step.min(max_step)
    } else {
        ema_step.max(-max_step)
    };
    let next = clamp_f64(cur + step, 0.0, 180.0);
    if safe_target >= 179.8 && next >= 179.4 {
        return 180.0;
    }
    if safe_target <= 0.2 && next <= 0.6 {
        return 0.0;
    }
    next as f32
}

#[no_mangle]
pub extern "C" fn step_clinical_rom_smoother_wasm(
    has_current: i32,
    current_rom: f32,
    target_rom: f32,
    dt_ms: f32,
) -> f32 {
    step_clinical_rom_smoother_core(has_current != 0, current_rom, target_rom, dt_ms)
}

/// Computes the robust steady-hold peak angle (deg) for ONE counted rep in Rust `f64`,
/// dropping single-frame landmark spikes when >= 6 samples exist and averaging the top 30% plateau.
pub fn compute_single_rep_rom_core(samples: &[f32], fallback_rom: f32) -> f32 {
    let mut clean: Vec<f64> = samples
        .iter()
        .copied()
        .filter(|v| v.is_finite() && *v > 0.0)
        .map(|v| clamp_f64(v as f64, 0.0, 180.0))
        .collect();
    if clean.is_empty() {
        return if fallback_rom.is_finite() && fallback_rom > 0.0 {
            ((clamp_f64(fallback_rom as f64, 0.0, 180.0) * 10.0).round() / 10.0) as f32
        } else {
            0.0
        };
    }
    clean.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mean = if clean.len() == 1 {
        clean[0]
    } else if clean.len() < 6 {
        let start = (clean.len() * 4) / 10;
        let sl = &clean[start..];
        sl.iter().sum::<f64>() / (sl.len() as f64)
    } else {
        let trimmed = &clean[..clean.len() - 1];
        let plateau_len = ((trimmed.len() as f64) * 0.30).ceil().max(2.0) as usize;
        let start = trimmed.len().saturating_sub(plateau_len);
        let plateau = &trimmed[start..];
        plateau.iter().sum::<f64>() / (plateau.len() as f64)
    };
    ((clamp_f64(mean, 0.0, 180.0) * 10.0).round() / 10.0) as f32
}

#[no_mangle]
pub unsafe extern "C" fn compute_single_rep_rom_wasm(
    samples_ptr: *const f32,
    sample_count: usize,
    fallback_rom: f32,
) -> f32 {
    let samples: &[f32] = if !samples_ptr.is_null() && sample_count > 0 {
        slice::from_raw_parts(samples_ptr, sample_count)
    } else {
        &[]
    };
    compute_single_rep_rom_core(samples, fallback_rom)
}

/// Evaluates an array of per-rep achieved ROM angles (e.g. `[160.0, 180.0]`) in Rust `f64`
/// and returns 7 packed `f32` clinical scoring metrics:
/// `[0] avg_rom_deg`, `[1] max_rom_deg`, `[2] min_rom_deg`, `[3] rom_achievement_pct`,
/// `[4] detailed_score_out_of_10`, `[5] accuracy_pct`, `[6] mahidol_score_0_to_6`.
pub fn score_rep_angles_batch_core(
    rep_angles: &[f32],
    target_rom_deg: f32,
    target_reps: u32,
) -> [f32; 7] {
    let safe_target_rom = if target_rom_deg.is_finite() && target_rom_deg >= 10.0 {
        clamp_f64(target_rom_deg as f64, 10.0, 220.0)
    } else {
        180.0
    };
    let safe_target_reps = target_reps.max(1) as f64;
    let valid: Vec<f64> = rep_angles
        .iter()
        .copied()
        .filter(|v| v.is_finite() && *v > 0.0)
        .map(|v| clamp_f64(v as f64, 0.0, 220.0))
        .collect();
    if valid.is_empty() {
        return [0.0; 7];
    }
    let n = valid.len() as f64;
    let avg = (valid.iter().sum::<f64>() / n * 10.0).round() / 10.0;
    let max_v = (valid.iter().cloned().fold(0.0_f64, f64::max) * 10.0).round() / 10.0;
    let min_v = (valid.iter().cloned().fold(f64::INFINITY, f64::min) * 10.0).round() / 10.0;
    let rom_ratio = clamp_f64(avg / safe_target_rom, 0.0, 1.0);
    let rom_pct = (rom_ratio * 1000.0).round() / 10.0;
    let rep_ratio = clamp_f64(n / safe_target_reps, 0.0, 1.0);
    let score_10 = if rep_ratio >= 1.0 {
        (rom_ratio * 100.0).round() / 10.0
    } else {
        ((rom_ratio * 0.8 + rep_ratio * 0.2) * 100.0).round() / 10.0
    };
    let acc_pct = clamp_f64((score_10 * 10.0).round(), 0.0, 100.0);
    let mahidol = if score_10 <= 0.5 {
        0.0
    } else if score_10 >= 9.5 {
        6.0
    } else if score_10 >= 8.0 {
        5.0
    } else if score_10 >= 6.5 {
        4.0
    } else if score_10 >= 4.5 {
        3.0
    } else if score_10 >= 2.5 {
        2.0
    } else {
        1.0
    };
    [
        avg as f32,
        max_v as f32,
        min_v as f32,
        rom_pct as f32,
        score_10 as f32,
        acc_pct as f32,
        mahidol as f32,
    ]
}

#[no_mangle]
pub unsafe extern "C" fn score_rep_angles_batch_wasm(
    reps_ptr: *const f32,
    rep_count: usize,
    target_rom_deg: f32,
    target_reps: u32,
    out_ptr: *mut f32,
) {
    if out_ptr.is_null() {
        return;
    }
    let reps: &[f32] = if !reps_ptr.is_null() && rep_count > 0 {
        slice::from_raw_parts(reps_ptr, rep_count)
    } else {
        &[]
    };
    let res = score_rep_angles_batch_core(reps, target_rom_deg, target_reps);
    slice::from_raw_parts_mut(out_ptr, 7).copy_from_slice(&res);
}

// ============================================================================
// MODULE 16 (v10.0): Rust Mini-ByteTrack Multi-Person Patient Lock
//                    Exact Hungarian Assignment + 48-D Torso Re-ID + Bystander Shield
// ============================================================================

const BT_MAX_SLOTS: usize = 8;
const BT_HIGH_CONF_THRESH: f64 = 0.50;
const BT_LOW_CONF_THRESH: f64 = 0.16;
const BT_STAGE1_COST_GATE: f64 = 0.72;
const BT_STAGE2_COST_GATE: f64 = 0.66;
const BT_LOCKED_MAX_COAST_MS: f64 = 2400.0;
const BT_BYSTANDER_MAX_COAST_MS: f64 = 1400.0;
const BT_REID_EMA_ALPHA: f64 = 0.14;
const BT_HUNGARIAN_INF: f64 = 1e9;

#[derive(Clone, Copy)]
struct BtDetection {
    pose_idx: usize,
    cx: f64,
    cy: f64,
    w: f64,
    h: f64,
    head_x: f64,
    head_y: f64,
    sh_w: f64,
    conf: f64,
    sig48: [f32; 48],
    has_sig48: bool,
}

impl BtDetection {
    fn empty() -> Self {
        Self {
            pose_idx: 0,
            cx: 0.5,
            cy: 0.5,
            w: 0.2,
            h: 0.3,
            head_x: 0.5,
            head_y: 0.3,
            sh_w: 0.16,
            conf: 0.0,
            sig48: [0.0; 48],
            has_sig48: false,
        }
    }
}

#[derive(Clone, Copy)]
struct BtTrack {
    active: bool,
    track_id: u32,
    // Constant-velocity Kalman state: [cx, cy, w, h, vx, vy, vw, vh]
    cx: f64,
    cy: f64,
    w: f64,
    h: f64,
    vx: f64,
    vy: f64,
    vw: f64,
    vh: f64,
    head_x: f64,
    head_y: f64,
    sh_w: f64,
    ema_sig48: [f32; 48],
    has_sig48: bool,
    hits: u32,
    missed_frames: u32,
    last_seen_ms: f64,
    owner_face_streak: u32,
    last_reid_sim: f64,
    last_match_conf: f64,
}

impl BtTrack {
    fn empty() -> Self {
        Self {
            active: false,
            track_id: 0,
            cx: 0.5,
            cy: 0.5,
            w: 0.2,
            h: 0.3,
            vx: 0.0,
            vy: 0.0,
            vw: 0.0,
            vh: 0.0,
            head_x: 0.5,
            head_y: 0.3,
            sh_w: 0.16,
            ema_sig48: [0.0; 48],
            has_sig48: false,
            hits: 0,
            missed_frames: 0,
            last_seen_ms: 0.0,
            owner_face_streak: 0,
            last_reid_sim: 0.0,
            last_match_conf: 0.0,
        }
    }

    fn predict(&mut self, dt_sec: f64) {
        if !self.active || dt_sec <= 0.0 {
            return;
        }
        let damp = (-2.6 * dt_sec).exp();
        self.cx = clamp_f64(self.cx + self.vx * dt_sec, 0.02, 0.98);
        self.cy = clamp_f64(self.cy + self.vy * dt_sec, 0.02, 0.98);
        self.w = clamp_f64(self.w + self.vw * dt_sec, 0.06, 0.92);
        self.h = clamp_f64(self.h + self.vh * dt_sec, 0.10, 0.96);
        self.head_x = clamp_f64(self.head_x + self.vx * dt_sec, 0.02, 0.98);
        self.head_y = clamp_f64(self.head_y + self.vy * dt_sec, 0.02, 0.98);
        self.vx *= damp;
        self.vy *= damp;
        self.vw *= damp;
        self.vh *= damp;
    }

    fn update_from_detection(
        &mut self,
        det: &BtDetection,
        dt_sec: f64,
        ts_ms: f64,
        reid_sim: f64,
        match_conf: f64,
        allow_reid_update: bool,
    ) {
        let pos_alpha = if det.conf >= BT_HIGH_CONF_THRESH { 0.68 } else { 0.42 };
        let size_alpha = if det.conf >= BT_HIGH_CONF_THRESH { 0.45 } else { 0.25 };
        let vel_alpha = 0.38;

        let dx = det.cx - self.cx;
        let dy = det.cy - self.cy;
        let dw = det.w - self.w;
        let dh = det.h - self.h;

        self.cx = clamp_f64(self.cx + pos_alpha * dx, 0.02, 0.98);
        self.cy = clamp_f64(self.cy + pos_alpha * dy, 0.02, 0.98);
        self.w = clamp_f64(self.w + size_alpha * dw, 0.06, 0.92);
        self.h = clamp_f64(self.h + size_alpha * dh, 0.10, 0.96);
        self.head_x = self.head_x + pos_alpha * (det.head_x - self.head_x);
        self.head_y = self.head_y + pos_alpha * (det.head_y - self.head_y);
        self.sh_w = self.sh_w + size_alpha * (det.sh_w - self.sh_w);

        if dt_sec >= 0.004 && dt_sec <= 0.35 {
            let inst_vx = clamp_f64(dx / dt_sec, -1.8, 1.8);
            let inst_vy = clamp_f64(dy / dt_sec, -1.8, 1.8);
            let inst_vw = clamp_f64(dw / dt_sec, -0.8, 0.8);
            let inst_vh = clamp_f64(dh / dt_sec, -0.8, 0.8);
            self.vx = self.vx * (1.0 - vel_alpha) + inst_vx * vel_alpha;
            self.vy = self.vy * (1.0 - vel_alpha) + inst_vy * vel_alpha;
            self.vw = self.vw * (1.0 - vel_alpha) + inst_vw * vel_alpha;
            self.vh = self.vh * (1.0 - vel_alpha) + inst_vh * vel_alpha;
        }

        if det.has_sig48 && allow_reid_update {
            if !self.has_sig48 {
                self.ema_sig48 = det.sig48;
                self.has_sig48 = true;
            } else {
                let mut sum = 0.0_f64;
                for b in 0..48 {
                    let blended = (self.ema_sig48[b] as f64) * (1.0 - BT_REID_EMA_ALPHA)
                        + (det.sig48[b] as f64) * BT_REID_EMA_ALPHA;
                    self.ema_sig48[b] = blended as f32;
                    sum += blended;
                }
                if sum > 1e-6 {
                    let inv = 1.0 / sum;
                    for b in 0..48 {
                        self.ema_sig48[b] = ((self.ema_sig48[b] as f64) * inv) as f32;
                    }
                }
            }
        }

        self.hits = self.hits.saturating_add(1);
        self.missed_frames = 0;
        self.last_seen_ms = ts_ms;
        self.last_reid_sim = reid_sim;
        self.last_match_conf = match_conf;
    }
}

#[inline]
fn bt_giou_similarity(ax: f64, ay: f64, aw: f64, ah: f64, bx: f64, by: f64, bw: f64, bh: f64) -> f64 {
    let ax1 = ax - aw * 0.5;
    let ay1 = ay - ah * 0.5;
    let ax2 = ax + aw * 0.5;
    let ay2 = ay + ah * 0.5;
    let bx1 = bx - bw * 0.5;
    let by1 = by - bh * 0.5;
    let bx2 = bx + bw * 0.5;
    let by2 = by + bh * 0.5;

    let ix1 = ax1.max(bx1);
    let iy1 = ay1.max(by1);
    let ix2 = ax2.min(bx2);
    let iy2 = ay2.min(by2);
    let inter = (ix2 - ix1).max(0.0) * (iy2 - iy1).max(0.0);

    let area_a = (ax2 - ax1).max(1e-6) * (ay2 - ay1).max(1e-6);
    let area_b = (bx2 - bx1).max(1e-6) * (by2 - by1).max(1e-6);
    let union = (area_a + area_b - inter).max(1e-6);
    let iou = inter / union;

    let cx1 = ax1.min(bx1);
    let cy1 = ay1.min(by1);
    let cx2 = ax2.max(bx2);
    let cy2 = ay2.max(by2);
    let enc_area = ((cx2 - cx1).max(1e-6)) * ((cy2 - cy1).max(1e-6));

    let giou = iou - (enc_area - union) / enc_area;
    clamp_f64((giou + 1.0) * 0.5, 0.0, 1.0)
}

#[inline]
fn bt_sig48_is_valid(sig: &[f32; 48]) -> bool {
    let mut sum = 0.0_f64;
    for &v in sig.iter() {
        if v.is_finite() && v > 0.0 {
            sum += v as f64;
        }
    }
    sum > 0.05
}

fn bt_extract_detection_from_pose33(
    pose33: &[f32],
    pose_idx: usize,
    sig_opt: Option<&[f32]>,
) -> Option<BtDetection> {
    if pose33.len() < 33 * 4 {
        return None;
    }
    let (nose, nose_v) = lm4(pose33, 0);
    let (l_ear, l_ear_v) = lm4(pose33, 7);
    let (r_ear, r_ear_v) = lm4(pose33, 8);
    let (l_sh, l_sh_v) = lm4(pose33, 11);
    let (r_sh, r_sh_v) = lm4(pose33, 12);
    let (_l_el, l_el_v) = lm4(pose33, 13);
    let (_r_el, r_el_v) = lm4(pose33, 14);
    let (l_hip, l_hip_v) = lm4(pose33, 23);
    let (r_hip, r_hip_v) = lm4(pose33, 24);

    if l_sh_v < 0.12 && r_sh_v < 0.12 && nose_v < 0.15 {
        return None;
    }

    let sh_cx = if l_sh_v >= 0.12 && r_sh_v >= 0.12 {
        (l_sh[0] + r_sh[0]) * 0.5
    } else if l_sh_v >= 0.12 {
        l_sh[0]
    } else if r_sh_v >= 0.12 {
        r_sh[0]
    } else {
        nose[0]
    };
    let sh_cy = if l_sh_v >= 0.12 && r_sh_v >= 0.12 {
        (l_sh[1] + r_sh[1]) * 0.5
    } else if l_sh_v >= 0.12 {
        l_sh[1]
    } else if r_sh_v >= 0.12 {
        r_sh[1]
    } else {
        nose[1] + 0.12
    };
    let sh_w = if l_sh_v >= 0.12 && r_sh_v >= 0.12 {
        ((l_sh[0] - r_sh[0]).powi(2) + (l_sh[1] - r_sh[1]).powi(2)).sqrt().max(0.05)
    } else {
        0.16
    };

    let hips_vis = l_hip_v >= 0.25 && r_hip_v >= 0.25;
    let (torso_cx, torso_cy, torso_h) = if hips_vis {
        let hip_cx = (l_hip[0] + r_hip[0]) * 0.5;
        let hip_cy = (l_hip[1] + r_hip[1]) * 0.5;
        let raw_h = (hip_cy - sh_cy).abs().max(sh_w * 0.90);
        ((sh_cx + hip_cx) * 0.5, (sh_cy + hip_cy) * 0.5, raw_h)
    } else {
        let est_h = (sh_w * 1.35).max(0.14);
        (sh_cx, clamp_f64(sh_cy + est_h * 0.48, 0.05, 0.95), est_h)
    };

    let (head_x, head_y) = if nose_v >= 0.20 {
        (nose[0], nose[1])
    } else if l_ear_v >= 0.20 && r_ear_v >= 0.20 {
        ((l_ear[0] + r_ear[0]) * 0.5, (l_ear[1] + r_ear[1]) * 0.5)
    } else {
        (sh_cx, clamp_f64(sh_cy - sh_w * 0.52, 0.02, 0.95))
    };

    // Guard against bogus collapsed skeleton noise
    if !sh_cx.is_finite() || !sh_cy.is_finite() || sh_w < 0.025 {
        return None;
    }

    let core_vis = (clamp_f64(nose_v, 0.0, 1.0) * 0.22
        + clamp_f64(l_sh_v, 0.0, 1.0) * 0.28
        + clamp_f64(r_sh_v, 0.0, 1.0) * 0.28
        + clamp_f64(l_el_v, 0.0, 1.0) * 0.11
        + clamp_f64(r_el_v, 0.0, 1.0) * 0.11)
        .min(1.0);
    let scale_factor = clamp_f64((sh_w - 0.02) / 0.08, 0.35, 1.0);
    let conf = clamp_f64(core_vis * scale_factor, 0.0, 1.0);
    if conf < BT_LOW_CONF_THRESH {
        return None;
    }

    let mut sig48 = [0.0_f32; 48];
    let mut has_sig48 = false;
    if let Some(s) = sig_opt {
        if s.len() >= 48 {
            sig48.copy_from_slice(&s[..48]);
            has_sig48 = bt_sig48_is_valid(&sig48);
        }
    }

    Some(BtDetection {
        pose_idx,
        cx: clamp_f64(torso_cx, 0.02, 0.98),
        cy: clamp_f64(torso_cy, 0.02, 0.98),
        w: clamp_f64(sh_w * 1.48, 0.08, 0.92),
        h: clamp_f64(torso_h * 1.38, 0.14, 0.96),
        head_x: clamp_f64(head_x, 0.02, 0.98),
        head_y: clamp_f64(head_y, 0.02, 0.98),
        sh_w,
        conf,
        sig48,
        has_sig48,
    })
}

/// Zero-heap exact Hungarian (Kuhn-Munkres) minimum-cost rectangular assignment solver for up to 8x8.
/// Returns `row_match[r] = Some(col)` when assigned with cost <= `gate`, else `None`.
fn solve_hungarian_small(
    costs: &[[f64; BT_MAX_SLOTS]; BT_MAX_SLOTS],
    rows: usize,
    cols: usize,
    gate: f64,
) -> [Option<usize>; BT_MAX_SLOTS] {
    let mut out = [None; BT_MAX_SLOTS];
    if rows == 0 || cols == 0 {
        return out;
    }
    let n = rows.max(cols).min(BT_MAX_SLOTS);
    let mut a = [[0.0_f64; BT_MAX_SLOTS + 1]; BT_MAX_SLOTS + 1];
    for r in 0..n {
        for c in 0..n {
            a[r + 1][c + 1] = if r < rows && c < cols {
                costs[r][c]
            } else {
                // Dummy padding cost slightly above gate so unmatched rows/cols prefer dummy over bad pairs
                gate + 0.25
            };
        }
    }

    let mut u = [0.0_f64; BT_MAX_SLOTS + 1];
    let mut v = [0.0_f64; BT_MAX_SLOTS + 1];
    let mut p = [0_usize; BT_MAX_SLOTS + 1];
    let mut way = [0_usize; BT_MAX_SLOTS + 1];

    for i in 1..=n {
        p[0] = i;
        let mut j0: usize = 0;
        let mut minv = [BT_HUNGARIAN_INF; BT_MAX_SLOTS + 1];
        let mut used = [false; BT_MAX_SLOTS + 1];
        loop {
            used[j0] = true;
            let i0 = p[j0];
            let mut delta = BT_HUNGARIAN_INF;
            let mut j1: usize = 0;
            for j in 1..=n {
                if !used[j] {
                    let cur = a[i0][j] - u[i0] - v[j];
                    if cur < minv[j] {
                        minv[j] = cur;
                        way[j] = j0;
                    }
                    if minv[j] < delta {
                        delta = minv[j];
                        j1 = j;
                    }
                }
            }
            for j in 0..=n {
                if used[j] {
                    u[p[j]] += delta;
                    v[j] -= delta;
                } else {
                    minv[j] -= delta;
                }
            }
            j0 = j1;
            if p[j0] == 0 {
                break;
            }
        }
        loop {
            let j1 = way[j0];
            p[j0] = p[j1];
            j0 = j1;
            if j0 == 0 {
                break;
            }
        }
    }

    for c in 1..=n {
        let r = p[c];
        if r >= 1 && r <= rows && c <= cols {
            let cost = costs[r - 1][c - 1];
            if cost <= gate {
                out[r - 1] = Some(c - 1);
            }
        }
    }
    out
}

#[inline]
fn bt_head_owner_face_distance(
    head_x: f64,
    head_y: f64,
    face_cx: f64,
    face_cy: f64,
    face_w: f64,
    face_h: f64,
) -> f64 {
    let norm_w = face_w.max(0.08);
    let norm_h = face_h.max(0.10);
    let dx = (head_x - face_cx) / (norm_w * 1.45);
    let dy = (head_y - face_cy) / (norm_h * 1.45);
    (dx * dx + dy * dy).sqrt()
}

pub struct ByteTrackPatientLock {
    tracks: [BtTrack; BT_MAX_SLOTS],
    next_track_id: u32,
    locked_track_id: u32,
    last_ts_ms: f64,
    owner_reacquire_track_id: u32,
    owner_reacquire_streak: u32,
}

impl ByteTrackPatientLock {
    pub fn new() -> Self {
        Self {
            tracks: [BtTrack::empty(); BT_MAX_SLOTS],
            next_track_id: 1,
            locked_track_id: 0,
            last_ts_ms: 0.0,
            owner_reacquire_track_id: 0,
            owner_reacquire_streak: 0,
        }
    }

    pub fn reset(&mut self) {
        self.tracks = [BtTrack::empty(); BT_MAX_SLOTS];
        self.next_track_id = 1;
        self.locked_track_id = 0;
        self.last_ts_ms = 0.0;
        self.owner_reacquire_track_id = 0;
        self.owner_reacquire_streak = 0;
    }

    fn find_slot_by_id(&self, track_id: u32) -> Option<usize> {
        if track_id == 0 {
            return None;
        }
        for i in 0..BT_MAX_SLOTS {
            if self.tracks[i].active && self.tracks[i].track_id == track_id {
                return Some(i);
            }
        }
        None
    }

    fn spawn_track(&mut self, det: &BtDetection, ts_ms: f64) -> Option<usize> {
        let mut free_idx: Option<usize> = None;
        for i in 0..BT_MAX_SLOTS {
            if !self.tracks[i].active {
                free_idx = Some(i);
                break;
            }
        }
        // If pool is full, evict oldest non-locked coasting bystander
        if free_idx.is_none() {
            let mut worst_idx: Option<usize> = None;
            let mut worst_score = -1.0_f64;
            for i in 0..BT_MAX_SLOTS {
                if self.tracks[i].track_id == self.locked_track_id {
                    continue;
                }
                let staleness = (ts_ms - self.tracks[i].last_seen_ms).max(0.0)
                    + (self.tracks[i].missed_frames as f64) * 50.0;
                if staleness > worst_score {
                    worst_score = staleness;
                    worst_idx = Some(i);
                }
            }
            free_idx = worst_idx;
        }
        let idx = free_idx?;
        let tid = self.next_track_id;
        self.next_track_id = self.next_track_id.wrapping_add(1).max(1);
        let mut tr = BtTrack::empty();
        tr.active = true;
        tr.track_id = tid;
        tr.cx = det.cx;
        tr.cy = det.cy;
        tr.w = det.w;
        tr.h = det.h;
        tr.head_x = det.head_x;
        tr.head_y = det.head_y;
        tr.sh_w = det.sh_w;
        tr.ema_sig48 = det.sig48;
        tr.has_sig48 = det.has_sig48;
        tr.hits = 1;
        tr.missed_frames = 0;
        tr.last_seen_ms = ts_ms;
        tr.last_match_conf = det.conf;
        self.tracks[idx] = tr;
        Some(idx)
    }

    fn pair_cost_and_reid(
        &self,
        tr: &BtTrack,
        det: &BtDetection,
        owner_face: Option<(f64, f64, f64, f64)>,
    ) -> (f64, f64) {
        let giou_sim = bt_giou_similarity(tr.cx, tr.cy, tr.w, tr.h, det.cx, det.cy, det.w, det.h);
        let norm_ref = tr.w.max(det.w).max(0.14);
        let dist = ((tr.cx - det.cx).powi(2) + (tr.cy - det.cy).powi(2)).sqrt();
        // Expand spatial tolerance slightly while a track is coasting through temporary occlusion
        let coast_expand = 1.0 + (tr.missed_frames.min(30) as f64) * 0.035;
        let dist_norm = dist / (norm_ref * coast_expand);
        let center_sim = (-dist_norm * dist_norm / 1.35).exp();
        let scale_sim = (tr.sh_w.min(det.sh_w) / tr.sh_w.max(det.sh_w).max(0.04)).clamp(0.0, 1.0);

        let has_both_reid = tr.has_sig48 && det.has_sig48;
        let reid_sim = if has_both_reid {
            clamp_f64(bhattacharyya_sig48(&tr.ema_sig48, &det.sig48), 0.0, 1.0)
        } else {
            0.0
        };

        let mut sim = if has_both_reid {
            // During coasting/re-entry, give 48-D Torso Re-ID stronger weight to prevent hijacking by passer-by
            if tr.missed_frames >= 3 {
                0.24 * giou_sim + 0.20 * center_sim + 0.14 * scale_sim + 0.42 * reid_sim
            } else {
                0.34 * giou_sim + 0.26 * center_sim + 0.14 * scale_sim + 0.26 * reid_sim
            }
        } else {
            0.46 * giou_sim + 0.36 * center_sim + 0.18 * scale_sim
        };

        // Strong Re-ID rejection when clothing appearance clearly differs AND boxes aren't tightly glued
        if has_both_reid && reid_sim < 0.38 && dist_norm > 0.35 {
            sim *= 0.45;
        }

        // Verified owner face anchor bonus/penalty for the locked patient track
        if tr.track_id == self.locked_track_id {
            if let Some((fcx, fcy, fw, fh)) = owner_face {
                let fdist = bt_head_owner_face_distance(det.head_x, det.head_y, fcx, fcy, fw, fh);
                if fdist <= 0.95 {
                    sim = (sim + 0.28 * (1.0 - fdist / 1.15)).min(1.0);
                } else if fdist >= 2.1 {
                    sim *= 0.55;
                }
            }
        }

        (clamp_f64(1.0 - sim, 0.0, 1.0), reid_sim)
    }

    /// Runs 1 zero-allocation Mini-ByteTrack + Exact Hungarian + 48-D Re-ID step.
    /// Returns `[matched_pose_idx, locked_track_id, active_tracks, bystanders_ignored,
    ///          lock_confidence, reid_similarity, is_coasting, coast_frames,
    ///          locked_cx, locked_cy, locked_w, locked_h]`.
    pub fn step(
        &mut self,
        poses_flat: &[f32],
        person_count: usize,
        sigs48_flat: &[f32],
        sigs_count: usize,
        owner_face: Option<(f64, f64, f64, f64)>,
        ts_ms: f64,
    ) -> [f32; 12] {
        let dt_sec = if self.last_ts_ms > 0.0 && ts_ms > self.last_ts_ms {
            clamp_f64((ts_ms - self.last_ts_ms) / 1000.0, 0.004, 0.25)
        } else {
            1.0 / 30.0
        };
        self.last_ts_ms = ts_ms;

        // 1. Kalman predict all active tracks
        for i in 0..BT_MAX_SLOTS {
            if self.tracks[i].active {
                self.tracks[i].predict(dt_sec);
            }
        }

        // 2. Parse raw 33-pt poses into high-score and low-score ByteTrack detection pools
        let capped_people = person_count.min(BT_MAX_SLOTS);
        let mut dets = [BtDetection::empty(); BT_MAX_SLOTS];
        let mut det_count = 0_usize;
        for p in 0..capped_people {
            let p_off = p * 33 * 4;
            if p_off + 33 * 4 > poses_flat.len() {
                break;
            }
            let sig_opt = if p < sigs_count && (p + 1) * 48 <= sigs48_flat.len() {
                Some(&sigs48_flat[p * 48..(p + 1) * 48])
            } else {
                None
            };
            if let Some(d) = bt_extract_detection_from_pose33(&poses_flat[p_off..p_off + 33 * 4], p, sig_opt) {
                dets[det_count] = d;
                det_count += 1;
            }
        }

        let mut high_det_indices = [0_usize; BT_MAX_SLOTS];
        let mut high_count = 0_usize;
        let mut low_det_indices = [0_usize; BT_MAX_SLOTS];
        let mut low_count = 0_usize;
        for d in 0..det_count {
            if dets[d].conf >= BT_HIGH_CONF_THRESH {
                high_det_indices[high_count] = d;
                high_count += 1;
            } else {
                low_det_indices[low_count] = d;
                low_count += 1;
            }
        }

        let mut track_matched = [false; BT_MAX_SLOTS];
        let mut track_det_pose_idx = [-1_i32; BT_MAX_SLOTS];
        let mut det_matched = [false; BT_MAX_SLOTS];

        // 3. Stage 1 ByteTrack Association: Active tracks <-> High-score detections (Exact Hungarian)
        let mut active_track_slots = [0_usize; BT_MAX_SLOTS];
        let mut active_track_count = 0_usize;
        for i in 0..BT_MAX_SLOTS {
            if self.tracks[i].active {
                active_track_slots[active_track_count] = i;
                active_track_count += 1;
            }
        }

        if active_track_count > 0 && high_count > 0 {
            let mut cost_mat = [[BT_HUNGARIAN_INF; BT_MAX_SLOTS]; BT_MAX_SLOTS];
            let mut reid_mat = [[0.0_f64; BT_MAX_SLOTS]; BT_MAX_SLOTS];
            for r in 0..active_track_count {
                let slot = active_track_slots[r];
                for c in 0..high_count {
                    let di = high_det_indices[c];
                    let (cost, rsim) = self.pair_cost_and_reid(&self.tracks[slot], &dets[di], owner_face);
                    cost_mat[r][c] = cost;
                    reid_mat[r][c] = rsim;
                }
            }
            let assign = solve_hungarian_small(&cost_mat, active_track_count, high_count, BT_STAGE1_COST_GATE);
            for r in 0..active_track_count {
                if let Some(c) = assign[r] {
                    let slot = active_track_slots[r];
                    let di = high_det_indices[c];
                    let det = dets[di];
                    let match_conf = clamp_f64(1.0 - cost_mat[r][c], 0.0, 1.0);
                    // Only adapt torso appearance EMA when no bystander overlaps tightly (anti-contamination!)
                    let mut clean_no_overlap = true;
                    for other_d in 0..det_count {
                        if other_d == di {
                            continue;
                        }
                        let ov = bt_giou_similarity(
                            det.cx,
                            det.cy,
                            det.w,
                            det.h,
                            dets[other_d].cx,
                            dets[other_d].cy,
                            dets[other_d].w,
                            dets[other_d].h,
                        );
                        if ov > 0.62 {
                            clean_no_overlap = false;
                            break;
                        }
                    }
                    self.tracks[slot].update_from_detection(
                        &det,
                        dt_sec,
                        ts_ms,
                        reid_mat[r][c],
                        match_conf,
                        clean_no_overlap,
                    );
                    track_matched[slot] = true;
                    track_det_pose_idx[slot] = det.pose_idx as i32;
                    det_matched[di] = true;
                }
            }
        }

        // 4. Stage 2 ByteTrack Rescue: Unmatched active tracks <-> Low-score occluded detections
        let mut rem_track_slots = [0_usize; BT_MAX_SLOTS];
        let mut rem_track_count = 0_usize;
        for i in 0..BT_MAX_SLOTS {
            if self.tracks[i].active && !track_matched[i] {
                rem_track_slots[rem_track_count] = i;
                rem_track_count += 1;
            }
        }
        if rem_track_count > 0 && low_count > 0 {
            let mut cost_mat = [[BT_HUNGARIAN_INF; BT_MAX_SLOTS]; BT_MAX_SLOTS];
            let mut reid_mat = [[0.0_f64; BT_MAX_SLOTS]; BT_MAX_SLOTS];
            for r in 0..rem_track_count {
                let slot = rem_track_slots[r];
                for c in 0..low_count {
                    let di = low_det_indices[c];
                    let (cost, rsim) = self.pair_cost_and_reid(&self.tracks[slot], &dets[di], owner_face);
                    cost_mat[r][c] = cost;
                    reid_mat[r][c] = rsim;
                }
            }
            let assign = solve_hungarian_small(&cost_mat, rem_track_count, low_count, BT_STAGE2_COST_GATE);
            for r in 0..rem_track_count {
                if let Some(c) = assign[r] {
                    let slot = rem_track_slots[r];
                    let di = low_det_indices[c];
                    let det = dets[di];
                    let match_conf = clamp_f64(1.0 - cost_mat[r][c], 0.0, 1.0);
                    // Never contaminate EMA shirt template during occluded Stage-2 rescue
                    self.tracks[slot].update_from_detection(
                        &det,
                        dt_sec,
                        ts_ms,
                        reid_mat[r][c],
                        match_conf,
                        false,
                    );
                    track_matched[slot] = true;
                    track_det_pose_idx[slot] = det.pose_idx as i32;
                    det_matched[di] = true;
                }
            }
        }

        // 5. Increment coast counters & prune expired tracks (locked patient survives longer occlusion)
        for i in 0..BT_MAX_SLOTS {
            if self.tracks[i].active && !track_matched[i] {
                self.tracks[i].missed_frames = self.tracks[i].missed_frames.saturating_add(1);
                let missed_ms = (ts_ms - self.tracks[i].last_seen_ms).max(0.0);
                let max_coast = if self.tracks[i].track_id == self.locked_track_id {
                    BT_LOCKED_MAX_COAST_MS
                } else {
                    BT_BYSTANDER_MAX_COAST_MS
                };
                if missed_ms > max_coast {
                    if self.tracks[i].track_id == self.locked_track_id {
                        self.locked_track_id = 0;
                    }
                    self.tracks[i] = BtTrack::empty();
                }
            }
        }

        // 6. Birth new tracks for unmatched high-score detections
        for c in 0..high_count {
            let di = high_det_indices[c];
            if !det_matched[di] {
                if let Some(slot) = self.spawn_track(&dets[di], ts_ms) {
                    track_matched[slot] = true;
                    track_det_pose_idx[slot] = dets[di].pose_idx as i32;
                    det_matched[di] = true;
                }
            }
        }

        // 7. Update per-track verified owner face alignment streaks
        if let Some((fcx, fcy, fw, fh)) = owner_face {
            for i in 0..BT_MAX_SLOTS {
                if !self.tracks[i].active || !track_matched[i] {
                    continue;
                }
                let fdist = bt_head_owner_face_distance(
                    self.tracks[i].head_x,
                    self.tracks[i].head_y,
                    fcx,
                    fcy,
                    fw,
                    fh,
                );
                if fdist <= 1.05 {
                    self.tracks[i].owner_face_streak = self.tracks[i].owner_face_streak.saturating_add(1);
                } else if fdist >= 1.8 {
                    self.tracks[i].owner_face_streak = 0;
                }
            }
        }

        // 8. Select or defend `locked_track_id` (anti-hijack shield!)
        if self.find_slot_by_id(self.locked_track_id).is_none() {
            self.locked_track_id = 0;
        }
        if self.locked_track_id == 0 {
            let mut best_slot: Option<usize> = None;
            let mut best_score = -1e9_f64;
            for i in 0..BT_MAX_SLOTS {
                if !self.tracks[i].active || !track_matched[i] {
                    continue;
                }
                let tr = &self.tracks[i];
                let center_dist = ((tr.cx - 0.5).powi(2) + (tr.cy - 0.48).powi(2)).sqrt();
                let mut score = (1.0 - center_dist).max(0.0) * 0.55 + (tr.sh_w * 2.2).min(0.45);
                if let Some((fcx, fcy, fw, fh)) = owner_face {
                    let fdist = bt_head_owner_face_distance(tr.head_x, tr.head_y, fcx, fcy, fw, fh);
                    score += if fdist <= 1.1 {
                        1.5 - fdist * 0.65
                    } else {
                        -fdist * 0.45
                    };
                }
                if score > best_score {
                    best_score = score;
                    best_slot = Some(i);
                }
            }
            if let Some(s) = best_slot {
                self.locked_track_id = self.tracks[s].track_id;
            }
        } else if let Some((fcx, fcy, fw, fh)) = owner_face {
            // Only allow verified owner face box to hand off lock if current locked track is far
            // from verified owner face AND another matched track sits directly under verified owner face >= 4 frames
            if let Some(cur_slot) = self.find_slot_by_id(self.locked_track_id) {
                let cur_fdist = bt_head_owner_face_distance(
                    self.tracks[cur_slot].head_x,
                    self.tracks[cur_slot].head_y,
                    fcx,
                    fcy,
                    fw,
                    fh,
                );
                if cur_fdist >= 1.9 {
                    let mut best_alt: Option<usize> = None;
                    let mut best_alt_dist = 1.05_f64;
                    for i in 0..BT_MAX_SLOTS {
                        if i == cur_slot || !self.tracks[i].active || !track_matched[i] {
                            continue;
                        }
                        let alt_d = bt_head_owner_face_distance(
                            self.tracks[i].head_x,
                            self.tracks[i].head_y,
                            fcx,
                            fcy,
                            fw,
                            fh,
                        );
                        if alt_d < best_alt_dist {
                            best_alt_dist = alt_d;
                            best_alt = Some(i);
                        }
                    }
                    if let Some(alt_slot) = best_alt {
                        let alt_tid = self.tracks[alt_slot].track_id;
                        if self.owner_reacquire_track_id == alt_tid {
                            self.owner_reacquire_streak = self.owner_reacquire_streak.saturating_add(1);
                        } else {
                            self.owner_reacquire_track_id = alt_tid;
                            self.owner_reacquire_streak = 1;
                        }
                        if self.owner_reacquire_streak >= 4 {
                            self.locked_track_id = alt_tid;
                            self.owner_reacquire_streak = 0;
                        }
                    } else {
                        self.owner_reacquire_streak = 0;
                    }
                } else {
                    self.owner_reacquire_streak = 0;
                }
            }
        }

        // 9. Assemble zero-copy output telemetry vector
        let mut total_active = 0_u32;
        for i in 0..BT_MAX_SLOTS {
            if self.tracks[i].active {
                total_active += 1;
            }
        }

        if let Some(slot) = self.find_slot_by_id(self.locked_track_id) {
            let tr = &self.tracks[slot];
            let matched_pose_idx = if track_matched[slot] {
                track_det_pose_idx[slot]
            } else {
                -1
            };
            let is_coasting = if matched_pose_idx < 0 { 1.0_f32 } else { 0.0_f32 };
            let bystanders_ignored = if matched_pose_idx >= 0 {
                det_count.saturating_sub(1) as f32
            } else {
                det_count as f32
            };
            let lock_conf = if matched_pose_idx >= 0 {
                clamp_f64(
                    0.50 * tr.last_match_conf
                        + 0.30 * (tr.hits.min(10) as f64 / 10.0)
                        + 0.20 * if tr.has_sig48 { tr.last_reid_sim.max(0.5) } else { 0.75 },
                    0.0,
                    1.0,
                ) as f32
            } else {
                clamp_f64(
                    0.75 * (1.0 - ((ts_ms - tr.last_seen_ms).max(0.0) / BT_LOCKED_MAX_COAST_MS)),
                    0.0,
                    0.75,
                ) as f32
            };
            [
                matched_pose_idx as f32,
                tr.track_id as f32,
                total_active as f32,
                bystanders_ignored,
                lock_conf,
                tr.last_reid_sim as f32,
                is_coasting,
                tr.missed_frames as f32,
                tr.cx as f32,
                tr.cy as f32,
                tr.w as f32,
                tr.h as f32,
            ]
        } else {
            [
                -1.0,
                0.0,
                total_active as f32,
                det_count as f32,
                0.0,
                0.0,
                0.0,
                0.0,
                0.5,
                0.5,
                0.0,
                0.0,
            ]
        }
    }
}

#[no_mangle]
pub extern "C" fn bytetrack_lock_create() -> *mut ByteTrackPatientLock {
    Box::into_raw(Box::new(ByteTrackPatientLock::new()))
}

#[no_mangle]
pub unsafe extern "C" fn bytetrack_lock_reset(handle: *mut ByteTrackPatientLock) {
    if !handle.is_null() {
        (*handle).reset();
    }
}

#[no_mangle]
pub unsafe extern "C" fn bytetrack_lock_free(handle: *mut ByteTrackPatientLock) {
    if !handle.is_null() {
        let _ = Box::from_raw(handle);
    }
}

#[no_mangle]
pub unsafe extern "C" fn bytetrack_lock_step_wasm(
    handle: *mut ByteTrackPatientLock,
    poses_ptr: *const f32,
    person_count: usize,
    sigs48_ptr: *const f32,
    sigs_count: usize,
    owner_face_cx: f32,
    owner_face_cy: f32,
    owner_face_w: f32,
    owner_face_h: f32,
    has_owner_face: u32,
    ts_ms: f64,
    out_ptr: *mut f32,
) {
    if handle.is_null() || out_ptr.is_null() {
        return;
    }
    let poses: &[f32] = if !poses_ptr.is_null() && person_count > 0 {
        slice::from_raw_parts(poses_ptr, person_count.min(BT_MAX_SLOTS) * 33 * 4)
    } else {
        &[]
    };
    let sigs: &[f32] = if !sigs48_ptr.is_null() && sigs_count > 0 {
        slice::from_raw_parts(sigs48_ptr, sigs_count.min(BT_MAX_SLOTS) * 48)
    } else {
        &[]
    };
    let owner_face = if has_owner_face != 0
        && owner_face_cx.is_finite()
        && owner_face_cy.is_finite()
        && owner_face_w.is_finite()
        && owner_face_h.is_finite()
    {
        Some((
            owner_face_cx as f64,
            owner_face_cy as f64,
            owner_face_w as f64,
            owner_face_h as f64,
        ))
    } else {
        None
    };
    let res = (*handle).step(poses, person_count, sigs, sigs_count, owner_face, ts_ms);
    slice::from_raw_parts_mut(out_ptr, 12).copy_from_slice(&res);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_pose33_arm_overhead() -> Vec<f32> {
        let mut flat = vec![0.0_f32; 33 * 4];
        let mut set = |idx: usize, x: f32, y: f32, z: f32, v: f32| {
            flat[idx * 4] = x;
            flat[idx * 4 + 1] = y;
            flat[idx * 4 + 2] = z;
            flat[idx * 4 + 3] = v;
        };
        // Upright torso, right arm raised straight overhead (~180 deg)
        set(11, 0.40, 0.45, 0.0, 0.98);
        set(12, 0.60, 0.45, 0.0, 0.98);
        set(13, 0.35, 0.62, 0.0, 0.95);
        set(14, 0.60, 0.28, 0.0, 0.98);
        set(15, 0.35, 0.78, 0.0, 0.95);
        set(16, 0.60, 0.10, 0.0, 0.98);
        set(23, 0.40, 0.75, 0.0, 0.98);
        set(24, 0.60, 0.75, 0.0, 0.98);
        flat
    }

    #[test]
    fn arm_biomechanics_measures_180_overhead_and_catches_trunk_lean() {
        let pose = make_pose33_arm_overhead();
        let out = analyze_arm_biomechanics_core(&pose, 1, false);
        assert!(out[0] >= 178.0, "right arm overhead should be ~180 deg: {}", out[0]);
        assert!(out[4] >= 178.0, "right elbow straight ~180 deg: {}", out[4]);
        assert_eq!(out[7], 0.0, "upright torso has no trunk tilt alert");
        assert_eq!(out[8], 0.0, "level shoulders have no shrug alert");

        // Lean torso sideways + hike shoulder
        let mut tilted = pose.clone();
        tilted[11 * 4] = 0.56;
        tilted[12 * 4] = 0.76;
        tilted[12 * 4 + 1] = 0.32;
        let bad = analyze_arm_biomechanics_core(&tilted, 1, false);
        assert_eq!(bad[7], 1.0, "tilted torso must trigger trunk_lean_alert: {}", bad[5]);
        assert_eq!(bad[8], 1.0, "hiked shoulder must trigger shoulder_hike_alert: {}", bad[6]);
    }

    #[test]
    fn one_euro_bank_smooths_jitter_and_resets_after_gap() {
        let mut bank = OneEuroBank::new(33, 1.8, 16.0, 1.0);
        let mut inp = make_pose33_arm_overhead();
        let mut out = vec![0.0_f32; 33 * 4];
        bank.filter_landmarks_4(&inp, &mut out, 100.0);
        assert!((out[16 * 4] - 0.60).abs() < 1e-4);

        // Inject jitter spike on wrist X
        inp[16 * 4] = 0.68;
        bank.filter_landmarks_4(&inp, &mut out, 116.0);
        assert!(out[16 * 4] > 0.60 && out[16 * 4] < 0.68, "jitter should be damped: {}", out[16 * 4]);

        // After > 500ms gap, resets cleanly to new value immediately
        bank.filter_landmarks_4(&inp, &mut out, 900.0);
        assert!((out[16 * 4] - 0.68).abs() < 1e-4);
    }

    #[test]
    fn hand_21_detects_thumb_index_pinch_vs_open_hand() {
        let mut hand = vec![0.0_f32; 21 * 3];
        let mut set = |i: usize, x: f32, y: f32| {
            hand[i * 3] = x;
            hand[i * 3 + 1] = y;
        };
        set(0, 0.50, 0.80); // wrist
        set(5, 0.44, 0.60);
        set(9, 0.50, 0.58); // middle mcp (palm span = 0.22)
        set(13, 0.56, 0.60);
        set(17, 0.61, 0.63);
        // Open fingers
        set(4, 0.32, 0.55);
        set(8, 0.42, 0.36);
        set(12, 0.50, 0.34);
        set(16, 0.58, 0.37);
        set(20, 0.65, 0.42);
        let open = analyze_hand_21_core(&hand);
        assert_eq!(open[5], 1.0, "open hand detected: {:?}", open);
        assert_eq!(open[4], 0.0, "not pinching when open");

        // Pinch thumb tip (4) to index tip (8)
        hand[4 * 3] = 0.43;
        hand[4 * 3 + 1] = 0.37;
        let pinched = analyze_hand_21_core(&hand);
        assert_eq!(pinched[4], 1.0, "pinch must be detected: {:?}", pinched);
    }

    #[test]
    fn kalman_extrapolator_predicts_smooth_arm_raise_ahead_and_resets_after_gap() {
        let mut kf = PoseKalmanBank::new(33, 18.0, 0.002);
        let mut inp = make_pose33_arm_overhead();
        let mut out = vec![0.0_f32; 33 * 4];

        // Steady upward wrist motion: y decreases by 0.015 per 16ms (~ -0.94 units/sec)
        for step in 0..8 {
            let ts = (step as f64) * 16.0;
            inp[16 * 4 + 1] = 0.70 - (step as f32) * 0.015;
            kf.step_landmarks_4(&inp, &mut out, ts, 25.0);
        }
        let last_meas_y = inp[16 * 4 + 1];
        // With 25ms look-ahead on downward-Y (raising arm), predicted Y should lead slightly ahead of raw Y
        assert!(
            out[16 * 4 + 1] < last_meas_y,
            "Kalman 25ms lead should predict ahead of raw wrist Y: pred={} raw={}",
            out[16 * 4 + 1],
            last_meas_y
        );

        // Gap > 500ms resets state cleanly to exact new measurement
        inp[16 * 4 + 1] = 0.42;
        kf.step_landmarks_4(&inp, &mut out, 1200.0, 25.0);
        assert!((out[16 * 4 + 1] - 0.42).abs() < 1e-4);
    }

    #[test]
    fn arm_identity_stabilizer_unswaps_crossed_elbows_and_wrists() {
        let prev = make_pose33_arm_overhead();
        let mut swapped = prev.clone();
        // Simulate MediaPipe flipping L/R elbows (13<->14) and wrists (15<->16)
        for k in 0..4 {
            swapped.swap(13 * 4 + k, 14 * 4 + k);
            swapped.swap(15 * 4 + k, 16 * 4 + k);
        }
        let mut fixed = vec![0.0_f32; 33 * 4];
        let flags = stabilize_arm_identity_core(&swapped, &prev, &mut fixed);
        assert_eq!(flags & 1, 1, "elbow swap must be detected and fixed");
        assert_eq!(flags & 2, 2, "wrist swap must be detected and fixed");
        assert!((fixed[16 * 4] - prev[16 * 4]).abs() < 1e-5);
        assert!((fixed[15 * 4] - prev[15 * 4]).abs() < 1e-5);
    }

    #[test]
    fn elderly_exercise_15_solver_enforces_8_arm_180_and_7_non_arm_targets() {
        let mut pose = make_pose33_arm_overhead();
        // Add head & ears for neck/shrug checks
        pose[0 * 4] = 0.50;
        pose[0 * 4 + 1] = 0.25;
        pose[0 * 4 + 3] = 0.99;
        pose[7 * 4] = 0.44;
        pose[7 * 4 + 1] = 0.25;
        pose[7 * 4 + 3] = 0.98;
        pose[8 * 4] = 0.56;
        pose[8 * 4 + 1] = 0.25;
        pose[8 * 4 + 3] = 0.98;

        let mut arm_180_count = 0;
        let expected_targets = [
            180.0, 180.0, 180.0, 65.0, 180.0, 180.0, 180.0, 80.0, 70.0, 60.0, 180.0, 180.0, 35.0,
            50.0, 45.0,
        ];
        for id in 0..15_u32 {
            let res = solve_elderly_exercise_15_core(&pose, None, id, 1);
            assert!(
                (res[1] - expected_targets[id as usize]).abs() < 1e-3,
                "exercise {} target mismatch: got {} expected {}",
                id,
                res[1],
                expected_targets[id as usize]
            );
            if res[4] > 0.5 {
                arm_180_count += 1;
            }
        }
        assert_eq!(arm_180_count, 8, "must have exactly 8 arm 180-deg exercises");

        // Verify right shoulder flexion (id=0) reaches ~180 deg / 100%
        let flex = solve_elderly_exercise_15_core(&pose, None, 0, 1);
        assert!(flex[0] >= 178.0 && flex[2] >= 98.0, "flex={:?}", flex);

        // Verify MOPH_NECK_TURN (id=13) when nose turns right toward ear
        pose[0 * 4] = 0.55;
        let turn = solve_elderly_exercise_15_core(&pose, None, 13, 2);
        assert!(turn[0] >= 40.0, "neck turn should measure >=40 deg: {:?}", turn);
    }

    #[test]
    fn clinical_tremor_fft_detects_5_5_hz_tremor_and_ignores_smooth_raise() {
        // 30 FPS over 3 seconds (90 samples): slow voluntary raise + 5.5 Hz Parkinsonian tremor (3 deg amp)
        let n = 90;
        let mut tremor_sig = Vec::with_capacity(n * 2);
        let mut smooth_sig = Vec::with_capacity(n * 2);
        for i in 0..n {
            let ts = (i as f64) * 33.33;
            let t = ts * 0.001;
            let u = t / 3.0;
            // Minimum-jerk smooth trajectory: 180 * (10u^3 - 15u^4 + 6u^5)
            let base_deg = 180.0 * (10.0 * u.powi(3) - 15.0 * u.powi(4) + 6.0 * u.powi(5));
            let tremor = 3.2 * (2.0 * PI * 5.5 * t).sin();
            tremor_sig.push((base_deg + tremor) as f32);
            tremor_sig.push(ts as f32);
            smooth_sig.push(base_deg as f32);
            smooth_sig.push(ts as f32);
        }

        let t_res = analyze_tremor_fft_core(&tremor_sig, n, 1.0);
        assert!(
            (t_res[0] - 5.5).abs() <= 0.5,
            "expected ~5.5 Hz tremor peak, got {:?}",
            t_res
        );
        assert_eq!(t_res[4], 1.0, "5.5 Hz tremor must be detected: {:?}", t_res);

        let s_res = analyze_tremor_fft_core(&smooth_sig, n, 1.0);
        assert_eq!(s_res[4], 0.0, "smooth minimum-jerk arm raise has no tremor: {:?}", s_res);

        // Motion smoothness: minimum-jerk reach >> jerky tremulous reach
        let smooth_score = analyze_motion_smoothness_core(&smooth_sig, n);
        let jerky_score = analyze_motion_smoothness_core(&tremor_sig, n);
        assert!(
            smooth_score[0] > jerky_score[0] + 20.0,
            "smooth={} should strongly exceed jerky={}",
            smooth_score[0],
            jerky_score[0]
        );
    }

    #[test]
    fn fatigue_drift_and_bilateral_asymmetry_detect_elderly_fatigue() {
        // 6 reps where later reps drop ROM 172->138, slow down 3.0->4.8s, lean torso 3->12 deg, lose smoothness 88->58
        let reps: Vec<f32> = vec![
            174.0, 3.0, 3.0, 88.0,
            172.0, 3.1, 3.5, 86.0,
            168.0, 3.4, 5.0, 82.0,
            152.0, 4.1, 8.5, 70.0,
            144.0, 4.5, 10.5, 62.0,
            136.0, 4.9, 12.0, 56.0,
        ];
        let res = analyze_fatigue_asymmetry_core(&reps, 6, 170.0, 127.5);
        assert!((res[0] - 25.0).abs() < 1.0, "expected 25% bilateral asymmetry: {:?}", res);
        assert!(res[1] >= 45.0, "expected high fatigue drift: {:?}", res);
        assert!(res[2] >= 25.0, "expected >=25 deg ROM drop: {:?}", res);
        assert_eq!(res[3], 1.0, "rest must be recommended: {:?}", res);
    }

    #[test]
    fn fall_safety_guard_detects_rapid_vertical_drop_and_ignores_normal_sitting() {
        let mut guard = FallSafetyGuard::new();
        let mut pose = make_pose33_arm_overhead();
        pose[0 * 4] = 0.50;
        pose[0 * 4 + 1] = 0.25;
        pose[0 * 4 + 3] = 0.99;

        // Calm upright posture for 5 frames -> zero fall alert
        for step in 0..5 {
            let rep = guard.step(&pose, (step as f64) * 33.0);
            assert_eq!(rep[4], 0.0, "calm sitting must never trigger fall alert: {:?}", rep);
        }

        // Sudden rapid downward collapse (chair slip / fainting drop over 3 frames)
        let mut triggered = false;
        for step in 5..9 {
            let drop = (step - 4) as f32 * 0.045; // rapid downward drop
            pose[0 * 4 + 1] = 0.25 + drop;
            pose[11 * 4 + 1] = 0.45 + drop;
            pose[12 * 4 + 1] = 0.45 + drop;
            let rep = guard.step(&pose, (step as f64) * 33.0);
            if rep[4] >= 0.5 {
                triggered = true;
            }
        }
        assert!(triggered, "rapid downward collapse MUST trigger rapid_vertical_drop_detected");
    }

    #[test]
    fn realtime_pose_tracker_cancels_lag_without_overshoot_and_extrapolates_subframe() {
        let mut rt = RealtimePoseTracker::new(33, 3.6, 48.0, 0.036);
        let mut legacy = OneEuroBank::new(33, 1.8, 16.0, 1.0);
        let mut inp = make_pose33_arm_overhead();
        let mut rt_out = vec![0.0_f32; 33 * 4];
        let mut legacy_out = vec![0.0_f32; 33 * 4];

        // 1. Stationary micro-jitter (+/- 0.0012) must remain damped with zero lead amplification
        for step in 0..10 {
            let jitter = if step % 2 == 0 { 0.0012_f32 } else { -0.0012_f32 };
            inp[16 * 4 + 1] = 0.60 + jitter;
            rt.update(&inp, &mut rt_out, (step as f64) * 33.3, 28.0);
        }
        assert!(
            (rt_out[16 * 4 + 1] - 0.60).abs() < 0.0015,
            "stationary wrist should stay calm: {}",
            rt_out[16 * 4 + 1]
        );

        // 2. Smooth active arm raise at 30FPS (y moving upward -0.018 per 33.3ms)
        let mut last_raw_y = 0.60_f32;
        for step in 10..20 {
            last_raw_y = 0.60 - ((step - 9) as f32) * 0.018;
            inp[16 * 4 + 1] = last_raw_y;
            let ts = (step as f64) * 33.3;
            rt.update(&inp, &mut rt_out, ts, 28.0);
            legacy.filter_landmarks_4(&inp, &mut legacy_out, ts);
        }
        // Realtime tracker leads slightly ahead of raw camera measurement (canceling inference lag),
        // whereas legacy One-Euro lags noticeably behind raw measurement.
        assert!(
            rt_out[16 * 4 + 1] < last_raw_y && legacy_out[16 * 4 + 1] > last_raw_y,
            "realtime={} must lead raw={}, legacy={} lags behind",
            rt_out[16 * 4 + 1],
            last_raw_y,
            legacy_out[16 * 4 + 1]
        );

        // 3. Intermediate 60FPS sub-frame extrapolate (+16.6ms after last camera frame) glides smoothly ahead
        let mut sub_out = vec![0.0_f32; 33 * 4];
        assert!(rt.extrapolate(&mut sub_out, 19.0 * 33.3 + 16.6));
        assert!(
            sub_out[16 * 4 + 1] < rt_out[16 * 4 + 1]
                && (rt_out[16 * 4 + 1] - sub_out[16 * 4 + 1]) < 0.025,
            "sub-frame extrapolate={} should smoothly advance from {}",
            sub_out[16 * 4 + 1],
            rt_out[16 * 4 + 1]
        );

        // 4. Sudden stop -> instant reversal brake prevents overshoot
        for step in 20..24 {
            inp[16 * 4 + 1] = last_raw_y;
            rt.update(&inp, &mut rt_out, (step as f64) * 33.3, 28.0);
        }
        assert!(
            (rt_out[16 * 4 + 1] - last_raw_y).abs() < 0.004,
            "stopped wrist must settle cleanly without overshoot: got={} target={}",
            rt_out[16 * 4 + 1],
            last_raw_y
        );
    }

    #[test]
    fn realtime_pose_tracker_suppresses_realistic_mediapipe_jitter_and_single_frame_spikes() {
        let mut rt = RealtimePoseTracker::new(33, 1.15, 16.0, 0.022);
        let mut inp = make_pose33_arm_overhead();
        let mut out = vec![0.0_f32; 33 * 4];

        // Seed calm initial baseline
        inp[16 * 4 + 1] = 0.60;
        rt.update(&inp, &mut out, 0.0, 18.0);

        // 1. Realistic +/- 0.0055 stationary MediaPipe webcam jitter at 30fps
        let mut min_y = f32::MAX;
        let mut max_y = f32::MIN;
        for step in 1..=30 {
            let jitter = if step % 2 == 0 { 0.0055_f32 } else { -0.0055_f32 };
            inp[16 * 4 + 1] = 0.60 + jitter;
            rt.update(&inp, &mut out, (step as f64) * 33.3, 18.0);
            if step >= 6 {
                let y = out[16 * 4 + 1];
                min_y = min_y.min(y);
                max_y = max_y.max(y);
            }
        }
        assert!(
            (max_y - min_y) < 0.0022,
            "peak-to-peak jitter must stay < 0.0022: min={} max={} span={}",
            min_y,
            max_y,
            max_y - min_y
        );

        // 2. Single-frame MediaPipe teleport glitch (+0.20) while calm must be absorbed (< 0.05 deflection)
        inp[16 * 4 + 1] = 0.80;
        rt.update(&inp, &mut out, 31.0 * 33.3, 18.0);
        assert!(
            (out[16 * 4 + 1] - 0.60).abs() < 0.05,
            "single-frame spike must be suppressed: got={}",
            out[16 * 4 + 1]
        );
    }

    #[test]
    fn rehab_owner_guard_prevents_false_lockout_during_overhead_arm_raise_and_blocks_real_seat_swap() {
        let mut engine = RehabOwnerGuardEngine::new(1000.0);

        // Build synthetic blue Thai-pattern shirt torso signature vs red stranger jacket
        let mut blue_shirt = [0.0_f32; 48];
        blue_shirt[16 + 10] = 0.55; // vivid blue hue bin
        blue_shirt[16 + 11] = 0.17;
        blue_shirt[32 + 6] = 0.28;

        let mut blue_shirt_shadowed = [0.0_f32; 48];
        blue_shirt_shadowed[16 + 10] = 0.52;
        blue_shirt_shadowed[16 + 11] = 0.20;
        blue_shirt_shadowed[32 + 4] = 0.28; // darker shadow from raised arms!

        let mut red_jacket = [0.0_f32; 48];
        red_jacket[16 + 0] = 0.62; // vivid red hue bin
        red_jacket[16 + 15] = 0.10;
        red_jacket[32 + 10] = 0.28;

        // 1. Owner starts seated at 3.1m distance (face_w = 0.12), matches neural template -> locks torso baseline
        let sim_init = engine.update_torso_sig(&blue_shirt, true);
        assert!(sim_init >= 0.99);
        let p_owner_rest: [f32; 23] = [
            1.0, 1.0, 0.0, 0.89, 0.82, 1.0, 1.0, 1.0,
            0.44, 0.22, 0.12, 0.16, 0.92, sim_init as f32,
            10.0, 0.0, 1.0, 0.50, 0.55, 0.22, 0.60, 0.89, 0.82,
        ];
        let v1 = engine.step(&p_owner_rest, 1450.0);
        assert_eq!(v1[0], 0.0, "owner verified");
        assert_eq!(v1[1], 1.0, "can exercise");
        assert_eq!(v1[8], 1.0, "safe to enroll distance anchor");

        // 2. Owner raises BOTH arms to 153 deg overhead -> shadows drop face similarity,
        //    yet single-subject continuity + blue shirt lock hold VERIFIED_OWNER for 10 consecutive checks!
        let sim_shadow = engine.update_torso_sig(&blue_shirt_shadowed, false);
        assert!(sim_shadow >= 0.78, "shadowed same shirt keeps high hue Bhattacharyya: {}", sim_shadow);
        for step in 1..=10 {
            let p_mid_rep: [f32; 23] = [
                0.0, 0.0, 1.0, 0.71, 0.35, 1.0, 1.0, 1.0,
                0.44, 0.23, 0.12, 0.16, 0.74, sim_shadow as f32,
                153.0, 1.0, 1.0, 0.50, 0.54, 0.22, 0.18, 0.71, 0.35,
            ];
            let v = engine.step(&p_mid_rep, 1450.0 + (step as f64) * 450.0);
            assert_eq!(v[0], 0.0, "MUST NOT falsely lock out owner mid-rep at step {}", step);
            assert_eq!(v[1], 1.0, "can_exercise MUST remain 1.0 mid-rep");
            assert_eq!(v[5], 1.0, "occlusion shield MUST be active mid-rep");
        }

        // 3. Real stranger in a red jacket sits down / swaps in -> immediate lockout in 2 checks!
        let sim_stranger = engine.update_torso_sig(&red_jacket, false);
        assert!(sim_stranger < 0.35, "different clothing drops Bhattacharyya: {}", sim_stranger);
        let p_stranger: [f32; 23] = [
            0.0, 0.0, 1.0, 0.68, 0.05, 1.0, 1.0, 1.0,
            0.46, 0.21, 0.14, 0.18, 0.93, sim_stranger as f32,
            15.0, 0.0, 1.0, 0.52, 0.56, 0.24, 0.05, 0.68, 0.05,
        ];
        let vs1 = engine.step(&p_stranger, 7000.0);
        assert_eq!(vs1[7], 1.0, "stranger mismatch streak 1");
        assert!(vs1[6] >= 0.50, "seat_swap_evidence must spike on shirt mismatch: {}", vs1[6]);
        let vs2 = engine.step(&p_stranger, 7450.0);
        assert_eq!(vs2[0], 1.0, "real stranger MUST lock to UNAUTHORIZED_PERSON");
        assert_eq!(vs2[1], 0.0, "can_exercise MUST become 0.0 for stranger");
    }

    #[test]
    fn rehab_clahe_shadow_recovery_and_embedding_bank_matcher_work_accurately() {
        // Dark shadowed 64x64 face crop (luma ~38)
        let mut rgba = vec![0u8; 64 * 64 * 4];
        for i in 0..(64 * 64) {
            rgba[i * 4] = 44;
            rgba[i * 4 + 1] = 36;
            rgba[i * 4 + 2] = 32;
            rgba[i * 4 + 3] = 255;
        }
        let stats = rehab_enhance_face_rgba_core(&mut rgba, 64, 64);
        assert!(stats[0] < 50.0, "initial luma dark: {}", stats[0]);
        assert!(stats[3] > 0.5, "shadow boost must engage on dark face: {}", stats[3]);
        assert!(rgba[32 * 64 * 4] > 65, "enhanced face pixels must brighten cleanly: {}", rgba[32 * 64 * 4]);

        // SIMD embedding bank matcher: probe matches ref #1 (ReLU6 128-D)
        let dim = 128usize;
        let mut ref0 = vec![0.0_f32; dim];
        let mut ref1 = vec![0.0_f32; dim];
        for i in 0..dim {
            ref0[i] = ((i % 7) as f32) * 0.12 + 0.05;
            ref1[i] = (((i * 3 + 2) % 11) as f32) * 0.09 + 0.04;
        }
        let mut refs = Vec::with_capacity(dim * 2);
        refs.extend_from_slice(&ref0);
        refs.extend_from_slice(&ref1);
        let res = rehab_score_embedding_bank_core(&ref1, &refs, 2, dim);
        assert!(res[0] > 0.999, "exact raw cosine ~1.0: {:?}", res);
        assert!(res[1] > 0.999, "exact centered cosine ~1.0: {:?}", res);
        assert!(res[2] < 0.01, "exact L2 ~0.0: {:?}", res);
        assert_eq!(res[3], 1.0, "matched ref index 1");
        assert_eq!(res[4], 1.0, "detected ReLU6");
    }

    #[test]
    fn rehab_owner_guard_v8_1_never_false_locks_during_long_rest_lanyard_shadows_and_blocks_pin_impostor() {
        let mut engine = RehabOwnerGuardEngine::new(1000.0);

        let mut blue_shirt = [0.0_f32; 48];
        blue_shirt[16 + 10] = 0.55;
        blue_shirt[16 + 11] = 0.17;
        blue_shirt[32 + 6] = 0.28;

        // 1. Owner arrives at 3.1m backlit chair (face_w = 0.21, previously missed < 0.175 cutoff!)
        //    First 2 frames hit keep-alive (0.79 raw / 0.58 centered) -> verifies owner & allows distance anchor
        let sim_init = engine.update_torso_sig(&blue_shirt, true);
        let p_keep_alive: [f32; 23] = [
            0.0, 1.0, 0.0, 0.79, 0.58, 1.0, 1.0, 1.0,
            0.39, 0.20, 0.21, 0.26, 0.88, sim_init as f32,
            8.0, 0.0, 1.0, 0.50, 0.55, 0.22, -1.0, 0.79, 0.58,
        ];
        let va1 = engine.step(&p_keep_alive, 1450.0);
        assert_eq!(va1[0], 0.0);
        assert_eq!(va1[8], 1.0, "keep-alive at 3.1m must allow distance anchor calibration");
        let va2 = engine.step(&p_keep_alive, 1900.0);
        assert_eq!(va2[0], 0.0);
        assert!(engine.has_verified_neural_owner);

        // 2. Owner rests 20 checks (9 seconds!) between sets with arms down and heavy backlighting/lanyard
        //    (torso_sim dips to 0.61, neural dips to 0.75 raw / 0.36 centered) -> MUST stay VERIFIED_OWNER!
        for step in 1..=20 {
            let p_dim_rest: [f32; 23] = [
                0.0, 0.0, 1.0, 0.75, 0.36, 1.0, 1.0, 1.0,
                0.39, 0.21, 0.21, 0.26, 0.82, 0.61,
                10.0, 0.0, 1.0, 0.50, 0.55, 0.22, -1.0, 0.75, 0.36,
            ];
            let v = engine.step(&p_dim_rest, 1900.0 + (step as f64) * 450.0);
            assert_eq!(v[0], 0.0, "must never expire into false lockout at step {}", step);
            assert_eq!(v[1], 1.0);
            assert_eq!(v[5], 1.0, "continuity shield active");
        }

        // 3. Brand-new session where a PIN impostor sits down (never neurally verified, centered ~0.04) -> locks in 2 checks!
        let mut impostor_engine = RehabOwnerGuardEngine::new(1000.0);
        let p_pin_impostor: [f32; 23] = [
            0.0, 0.0, 1.0, 0.69, 0.04, 1.0, 1.0, 1.0,
            0.39, 0.20, 0.20, 0.25, 0.92, -1.0,
            10.0, 0.0, 1.0, 0.50, 0.55, 0.22, -1.0, 0.69, 0.04,
        ];
        let vi1 = impostor_engine.step(&p_pin_impostor, 1450.0);
        assert_eq!(vi1[7], 1.0);
        let vi2 = impostor_engine.step(&p_pin_impostor, 1900.0);
        assert_eq!(vi2[0], 1.0, "PIN impostor must lock out in 2 checks");
        assert_eq!(vi2[1], 0.0);

        // 4. Real owner walks in at 3.1m after lockout -> auto-recovers cleanly in 2 keep-alive checks!
        let p_owner_recover: [f32; 23] = [
            0.0, 1.0, 0.0, 0.80, 0.64, 1.0, 1.0, 1.0,
            0.40, 0.20, 0.20, 0.25, 0.90, -1.0,
            10.0, 0.0, 1.0, 0.50, 0.55, 0.22, -1.0, 0.80, 0.64,
        ];
        let vr1 = impostor_engine.step(&p_owner_recover, 2350.0);
        assert_eq!(vr1[0], 1.0, "requires 2-check confirmation for keep-alive recovery");
        let vr2 = impostor_engine.step(&p_owner_recover, 2800.0);
        assert_eq!(vr2[0], 0.0, "owner auto-recovers at 3.1m on check 2");
        assert_eq!(vr2[1], 1.0);
    }

    #[test]
    fn rehab_owner_guard_blocks_unverified_pin_impostor_arm_shield_bypass_and_caps_continuous_arm_shield_at_7s() {
        // 1. Unverified PIN impostor holds arm >= 25 deg (even with arms_near_face=1 and long-distance box):
        //    MUST NOT activate mid_rep_arm_shield and MUST lock to UNAUTHORIZED_PERSON in 2 checks.
        let mut pin_impostor = RehabOwnerGuardEngine::new(1000.0);
        let p_impostor_arm_raised: [f32; 23] = [
            0.0, 0.0, 1.0, 0.68, 0.05, 1.0, 1.0, 1.0,
            0.40, 0.22, 0.20, 0.25, 0.92, -1.0,
            65.0, 1.0, 1.0, 0.50, 0.55, 0.22, 0.10, 0.68, 0.05,
        ];
        let v1 = pin_impostor.step(&p_impostor_arm_raised, 1450.0);
        assert_eq!(v1[5], 0.0, "unverified PIN impostor must never receive arm occlusion shield");
        assert_eq!(v1[7], 1.0, "first impostor mismatch recorded");
        let v2 = pin_impostor.step(&p_impostor_arm_raised, 1900.0);
        assert_eq!(v2[0], 1.0, "unverified PIN impostor holding arm >= 25 deg MUST lock to UNAUTHORIZED_PERSON");
        assert_eq!(v2[1], 0.0, "can_exercise must be false on lockout");

        // 2. Previously neural-verified owner doing overhead reps with matched torso stays protected up to 7000ms,
        //    but continuous unverified arm-shielding past 7000ms MUST expire cleanly into mismatch/lockout.
        let mut owner_engine = RehabOwnerGuardEngine::new(1000.0);
        let mut blue_shirt = [0.0_f32; 48];
        blue_shirt[16 + 10] = 0.55;
        blue_shirt[16 + 11] = 0.17;
        blue_shirt[32 + 6] = 0.28;
        let sim_base = owner_engine.update_torso_sig(&blue_shirt, true);
        let p_verified: [f32; 23] = [
            1.0, 1.0, 0.0, 0.91, 0.85, 1.0, 1.0, 1.0,
            0.42, 0.21, 0.18, 0.23, 0.94, sim_base as f32,
            10.0, 0.0, 1.0, 0.50, 0.55, 0.22, 0.72, 0.91, 0.85,
        ];
        let vo = owner_engine.step(&p_verified, 1500.0);
        assert_eq!(vo[0], 0.0);
        assert!(owner_engine.has_verified_neural_owner);

        // Overhead arm raise within 7000ms stays protected (t = 2000..8500 -> elapsed 0..6500ms)
        let p_overhead_shadow: [f32; 23] = [
            0.0, 0.0, 1.0, 0.75, 0.34, 1.0, 1.0, 1.0,
            0.42, 0.22, 0.18, 0.23, 0.78, 0.80,
            155.0, 1.0, 1.0, 0.50, 0.55, 0.22, 0.60, 0.75, 0.34,
        ];
        for tick in 0..14 {
            let t = 2000.0 + (tick as f64) * 500.0; // 2000..8500 (elapsed <= 6500ms)
            let v = owner_engine.step(&p_overhead_shadow, t);
            assert_eq!(v[0], 0.0, "verified owner overhead rep within 7s must stay protected at t={}", t);
            assert_eq!(v[5], 1.0, "arm shield active within 7s budget at t={}", t);
        }

        // Past 7000ms (t >= 9500 -> elapsed >= 7500ms): shield expires and counts toward lockout
        let mut locked = false;
        for tick in 0..8 {
            let t = 9500.0 + (tick as f64) * 500.0;
            let v = owner_engine.step(&p_overhead_shadow, t);
            assert_eq!(v[5], 0.0, "arm shield MUST expire after 7000ms at t={}", t);
            if v[0] == 1.0 && v[1] == 0.0 {
                locked = true;
                break;
            }
        }
        assert!(locked, "continuous unverified arm shield past 7000ms must eventually lock out");
    }

    #[test]
    fn precision_goniometer_reads_exact_0_90_halfbody_160_and_180_with_hands_touching_overhead() {
        let build_pose = |aspect: f32, l_angle_deg: f64, r_angle_deg: f64, medial_converge_deg: f64| -> Vec<f32> {
            let mut flat = vec![0.0_f32; 33 * 4];
            let set = |buf: &mut [f32], idx: usize, x: f64, y: f64, z: f64| {
                buf[idx * 4] = x as f32;
                buf[idx * 4 + 1] = y as f32;
                buf[idx * 4 + 2] = z as f32;
                buf[idx * 4 + 3] = 0.98;
            };
            // Upright seated torso (portrait aspect e.g. 0.5625 or landscape 1.778)
            set(&mut flat, 0, 0.50, 0.27, 0.0);
            set(&mut flat, 11, 0.63, 0.42, 0.0); // left shoulder (x > 0.5)
            set(&mut flat, 12, 0.37, 0.42, 0.0); // right shoulder (x < 0.5)
            set(&mut flat, 23, 0.61, 0.72, 0.0);
            set(&mut flat, 24, 0.39, 0.72, 0.0);

            let place_arm = |buf: &mut [f32], sh_x: f64, sign: f64, deg: f64, el_i: usize, wr_i: usize| {
                let rad = (deg + medial_converge_deg) * (PI / 180.0);
                // metric dx = sign * sin(rad) * L, dy = cos(rad) * L (0 deg = down, 90 = horizontal, 180 = straight up)
                let l_u = 0.14;
                let l_f = 0.28;
                let el_x = sh_x + (sign * rad.sin() * l_u) / (aspect as f64);
                let el_y = 0.42 + rad.cos() * l_u;
                let wr_x = sh_x + (sign * rad.sin() * l_f) / (aspect as f64);
                let wr_y = 0.42 + rad.cos() * l_f;
                set(buf, el_i, el_x, el_y, 0.0);
                set(buf, wr_i, wr_x, wr_y, 0.0);
            };
            place_arm(&mut flat, 0.63, 1.0, l_angle_deg, 13, 15);
            place_arm(&mut flat, 0.37, -1.0, r_angle_deg, 14, 16);
            flat
        };

        // 1. Portrait Kiosk (9:16 = 0.5625) — exact 0 deg rest
        let rest = build_pose(0.5625, 0.0, 0.0, 0.0);
        let r0 = solve_precision_arm_goniometer_core(&rest, &[], 0.5625, 1, 0.0);
        assert!(r0[0] <= 2.0 && r0[1] <= 2.0, "0 deg rest must read ~0: {:?}", &r0[0..2]);

        // 2. Exact 90 deg HALF-BODY horizontal (both portrait 9:16 and landscape 16:9!)
        for aspect in [0.5625_f32, 1.7778_f32] {
            let half = build_pose(aspect, 90.0, 90.0, 0.0);
            let r90 = solve_precision_arm_goniometer_core(&half, &[], aspect, 1, 0.0);
            assert!(
                (r90[0] - 90.0).abs() <= 1.5 && (r90[1] - 90.0).abs() <= 1.5,
                "90 deg half-body at aspect {} must read 90.0 deg: {:?}",
                aspect,
                &r90[0..2]
            );
        }

        // 3. Exact 160 deg high raise (must read ~160, NOT 180!)
        let high160 = build_pose(0.5625, 160.0, 160.0, 0.0);
        let r160 = solve_precision_arm_goniometer_core(&high160, &[], 0.5625, 1, 0.0);
        assert!(
            (r160[0] - 160.0).abs() <= 2.0 && (r160[1] - 160.0).abs() <= 2.0,
            "160 deg raise must read ~160: {:?}",
            &r160[0..2]
        );

        // 4. Exact user photo geometry: arms straight overhead with hands converging 11 deg medially above head!
        //    Old acos folded this back to 169 deg; Rust signed goniometer MUST report 180.0 deg!
        let overhead_touch = build_pose(0.5625, 180.0, 180.0, 11.0);
        let r180 = solve_precision_arm_goniometer_core(&overhead_touch, &[], 0.5625, 1, 0.0);
        assert!(
            r180[0] >= 179.0 && r180[1] >= 179.0,
            "overhead hands-touching MUST read 180.0 deg (never 169): {:?}",
            &r180[0..2]
        );
        assert!(r180[11] >= 98.0, "bilateral symmetry ~100%: {}", r180[11]);

        // 5. Rust per-rep statistical scorer: Rep 1 = 160, Rep 2 = 180 -> avg 170.0 deg, score 9.4/10
        let rep1 = compute_single_rep_rom_core(&[158.0, 159.5, 160.0, 160.0, 160.2, 159.9, 180.0], 0.0);
        assert!((rep1 - 160.0).abs() <= 0.5, "trimmed rep1 ~160: {}", rep1);
        let batch = score_rep_angles_batch_core(&[160.0, 180.0], 180.0, 2);
        assert_eq!(batch[0], 170.0, "avg rom 170.0");
        assert_eq!(batch[1], 180.0, "max rom 180.0");
        assert_eq!(batch[4], 9.4, "detailed score 9.4/10");
        assert_eq!(batch[5], 94.0, "accuracy 94%");
    }

    #[test]
    fn v9_goniometer_hits_true_180_on_real_webcam_overhead_flexion_parallel_ears_top_clip_and_keeps_mid_angles_exact() {
        let mut flat = vec![0.0_f32; 33 * 4];
        let mut world = vec![0.0_f32; 33 * 4];
        let set = |buf: &mut [f32], idx: usize, x: f64, y: f64, z: f64, v: f64| {
            buf[idx * 4] = x as f32;
            buf[idx * 4 + 1] = y as f32;
            buf[idx * 4 + 2] = z as f32;
            buf[idx * 4 + 3] = v as f32;
        };

        // 1. Real seated landscape 16:9 human raising BOTH arms straight overhead beside ears
        //    with natural anatomical deltoid offset (el ~165 deg, wr ~173 deg) AND heavy monocular
        //    MediaPipe worldLandmarks forward-Z bias (wdz = -0.20m) that previously stuck at ~150 deg!
        set(&mut flat, 0, 0.50, 0.28, 0.0, 0.99);
        set(&mut flat, 11, 0.59, 0.44, 0.0, 0.99);
        set(&mut flat, 12, 0.41, 0.44, 0.0, 0.99);
        set(&mut flat, 23, 0.57, 0.78, 0.0, 0.99);
        set(&mut flat, 24, 0.43, 0.78, 0.0, 0.99);
        // Elbow naturally 12-14 deg lateral of acromion (cor_el ~166 deg), wrist near vertical (cor_wr ~173 deg)
        set(&mut flat, 13, 0.618, 0.25, -0.05, 0.98);
        set(&mut flat, 15, 0.616, 0.08, -0.08, 0.98);
        set(&mut flat, 14, 0.382, 0.25, -0.05, 0.98);
        set(&mut flat, 16, 0.384, 0.08, -0.08, 0.98);

        // Noisy monocular worldLandmarks with -0.15m..-0.22m forward-Z bias
        set(&mut world, 11, 0.18, -0.25, 0.0, 0.99);
        set(&mut world, 12, -0.18, -0.25, 0.0, 0.99);
        set(&mut world, 23, 0.15, 0.15, 0.0, 0.99);
        set(&mut world, 24, -0.15, 0.15, 0.0, 0.99);
        set(&mut world, 13, 0.22, -0.52, -0.13, 0.98);
        set(&mut world, 15, 0.20, -0.78, -0.22, 0.98);
        set(&mut world, 14, -0.22, -0.52, -0.13, 0.98);
        set(&mut world, 16, -0.20, -0.78, -0.22, 0.98);

        let res_flex = solve_precision_arm_goniometer_core(&flat, &world, 1.7778, 0, 0.0);
        assert!(
            res_flex[2] >= 179.5 && res_flex[3] >= 179.5,
            "real overhead flexion with monocular Z bias MUST reach 180.0 deg: {:?}",
            &res_flex[0..4]
        );
        let res_abd = solve_precision_arm_goniometer_core(&flat, &world, 1.7778, 1, 0.0);
        assert!(
            res_abd[0] >= 179.5 && res_abd[1] >= 179.5,
            "real parallel overhead beside ears abduction MUST reach 180.0 deg: {:?}",
            &res_abd[0..2]
        );

        // 2. Portrait 9:16 with CROPPED HIPS (seated close-up!) — previously broke due to unscaled sh_span_x * 2.72
        let mut portrait_cropped = vec![0.0_f32; 33 * 4];
        set(&mut portrait_cropped, 0, 0.50, 0.42, 0.0, 0.99);
        set(&mut portrait_cropped, 11, 0.68, 0.58, 0.0, 0.99); // sh_span_x = 0.36, sh_span_m = 0.2025
        set(&mut portrait_cropped, 12, 0.32, 0.58, 0.0, 0.99);
        set(&mut portrait_cropped, 23, 0.65, 0.99, 0.0, 0.05); // hips off-screen!
        set(&mut portrait_cropped, 24, 0.35, 0.99, 0.0, 0.05);
        set(&mut portrait_cropped, 13, 0.72, 0.43, -0.04, 0.98);
        set(&mut portrait_cropped, 15, 0.70, 0.28, -0.06, 0.98);
        set(&mut portrait_cropped, 14, 0.28, 0.43, -0.04, 0.98);
        set(&mut portrait_cropped, 16, 0.30, 0.28, -0.06, 0.98);
        let res_portrait = solve_precision_arm_goniometer_core(&portrait_cropped, &[], 0.5625, 0, 0.0);
        assert!(
            res_portrait[2] >= 178.0 && res_portrait[3] >= 178.0,
            "portrait cropped-hips overhead flexion MUST hit ~180 deg: {:?}",
            &res_portrait[0..4]
        );

        // 3. Top-border wrist clip overhead: user stretches hand past top camera border (wr.y = 0.02, clamped)
        let mut top_clip = flat.clone();
        set(&mut top_clip, 13, 0.61, 0.24, -0.04, 0.98);
        set(&mut top_clip, 15, 0.58, 0.02, -0.09, 0.45);
        set(&mut top_clip, 14, 0.39, 0.24, -0.04, 0.98);
        set(&mut top_clip, 16, 0.42, 0.02, -0.09, 0.45);
        let res_clip = solve_precision_arm_goniometer_core(&top_clip, &world, 1.7778, 0, 0.0);
        assert!(
            res_clip[2] >= 179.0 && res_clip[3] >= 179.0,
            "top-border clipped wrist overhead MUST still lock ~180 deg: {:?}",
            &res_clip[0..4]
        );

        // 4. Genuine 120 deg forward-up raise MUST NOT inflate to 180 deg!
        let mut mid120 = vec![0.0_f32; 33 * 4];
        let mut world120 = vec![0.0_f32; 33 * 4];
        set(&mut mid120, 0, 0.50, 0.24, 0.0, 0.99);
        set(&mut mid120, 11, 0.60, 0.38, 0.0, 0.99);
        set(&mut mid120, 12, 0.40, 0.38, 0.0, 0.99);
        set(&mut mid120, 23, 0.57, 0.72, 0.0, 0.99);
        set(&mut mid120, 24, 0.43, 0.72, 0.0, 0.99);
        set(&mut mid120, 14, 0.40, 0.28, -0.18, 0.99);
        set(&mut mid120, 16, 0.40, 0.18, -0.35, 0.99);
        set(&mut world120, 11, 0.18, -0.25, 0.0, 0.99);
        set(&mut world120, 12, -0.18, -0.25, 0.0, 0.99);
        set(&mut world120, 23, 0.15, 0.15, 0.0, 0.99);
        set(&mut world120, 24, -0.15, 0.15, 0.0, 0.99);
        set(&mut world120, 14, -0.18, -0.39, -0.24, 0.99); // atan2(0.24, -0.14) = 120.3 deg
        set(&mut world120, 16, -0.18, -0.53, -0.48, 0.99); // atan2(0.48, -0.28) = 120.3 deg
        let res120 = solve_precision_arm_goniometer_core(&mid120, &world120, 1.22, 0, 0.0);
        assert!(
            res120[3] >= 115.0 && res120[3] <= 128.0,
            "true 120 deg forward raise must remain ~120 deg (not inflate): {:?}",
            res120[3]
        );

        // 5. Boundary-exact Rust ROM smoother snaps cleanly to 180.0 and 0.0 (never trapped at 179.7)
        assert_eq!(step_clinical_rom_smoother_core(true, 179.7, 180.0, 16.7), 180.0);
        assert_eq!(step_clinical_rom_smoother_core(true, 0.3, 0.0, 16.7), 0.0);
    }

    #[test]
    fn v10_bytetrack_locks_patient_through_bystander_entry_occlusion_crossing_and_reid() {
        let mk_person = |cx: f32, cy: f32, sh_w: f32, vis: f32| -> Vec<f32> {
            let mut flat = vec![0.0_f32; 33 * 4];
            let mut set = |idx: usize, x: f32, y: f32, v: f32| {
                flat[idx * 4] = x;
                flat[idx * 4 + 1] = y;
                flat[idx * 4 + 2] = 0.0;
                flat[idx * 4 + 3] = v;
            };
            let half = sh_w * 0.5;
            set(0, cx, cy - sh_w * 0.72, vis);
            set(7, cx - half * 0.45, cy - sh_w * 0.70, vis);
            set(8, cx + half * 0.45, cy - sh_w * 0.70, vis);
            set(11, cx - half, cy, vis);
            set(12, cx + half, cy, vis);
            set(13, cx - half * 1.15, cy + sh_w * 0.65, vis);
            set(14, cx + half * 1.15, cy + sh_w * 0.65, vis);
            set(23, cx - half * 0.80, cy + sh_w * 1.45, vis);
            set(24, cx + half * 0.80, cy + sh_w * 1.45, vis);
            flat
        };
        let mk_sig = |dominant_bin: usize| -> [f32; 48] {
            let mut s = [0.002_f32; 48];
            s[dominant_bin % 48] = 0.906;
            s
        };

        let mut tracker = ByteTrackPatientLock::new();
        let patient_sig = mk_sig(4);  // Blue clinical shirt
        let bystander_sig = mk_sig(28); // Red visitor shirt

        // 1. Frame 1..5: Patient alone at center (0.50, 0.40) establishes solid lock + shirt Re-ID
        let mut locked_id = 0_u32;
        for f in 0..5 {
            let ts = 1000.0 + (f as f64) * 33.0;
            let p_pose = mk_person(0.50, 0.40, 0.22, 0.96);
            let out = tracker.step(&p_pose, 1, &patient_sig, 1, Some((0.50, 0.24, 0.12, 0.16)), ts);
            assert_eq!(out[0], 0.0);
            assert_eq!(out[3], 0.0); // 0 bystanders ignored
            locked_id = out[1] as u32;
            assert_eq!(locked_id, 1);
        }

        // 2. Bystander enters at INDEX 0 (pushing patient to INDEX 1!) and stands closer/wider (0.28)
        let mut two_poses = Vec::new();
        two_poses.extend_from_slice(&mk_person(0.24, 0.42, 0.28, 0.98)); // index 0: bystander!
        two_poses.extend_from_slice(&mk_person(0.51, 0.40, 0.22, 0.96)); // index 1: real patient!
        let mut two_sigs = Vec::new();
        two_sigs.extend_from_slice(&bystander_sig);
        two_sigs.extend_from_slice(&patient_sig);
        let out_bystander = tracker.step(
            &two_poses,
            2,
            &two_sigs,
            2,
            Some((0.51, 0.24, 0.12, 0.16)),
            1200.0,
        );
        assert_eq!(out_bystander[0], 1.0, "MUST lock patient at index 1, NOT bystander at index 0");
        assert_eq!(out_bystander[1] as u32, locked_id, "locked track ID must stay 1");
        assert_eq!(out_bystander[3], 1.0, "must report 1 bystander ignored");
        assert!(out_bystander[5] >= 0.95, "torso Re-ID must match patient shirt: {}", out_bystander[5]);

        // 3. Total occlusion for 500ms: bystander crosses directly across center, patient briefly invisible
        let bystander_crossing = mk_person(0.49, 0.41, 0.26, 0.97);
        let out_occ = tracker.step(&bystander_crossing, 1, &bystander_sig, 1, None, 1450.0);
        assert_eq!(out_occ[0], -1.0, "MUST coast rather than hijack onto red-shirt bystander");
        assert_eq!(out_occ[6], 1.0, "must report coasting=1");
        assert_eq!(out_occ[1] as u32, locked_id, "must preserve locked patient track ID during coast");

        // 4. Stage-2 ByteTrack Rescue: patient reappears with low visibility (0.30) while bystander is at index 0
        let mut rescue_poses = Vec::new();
        rescue_poses.extend_from_slice(&mk_person(0.76, 0.42, 0.25, 0.97)); // index 0: bystander exiting right
        rescue_poses.extend_from_slice(&mk_person(0.50, 0.40, 0.22, 0.32)); // index 1: low-conf occluded patient!
        let out_rescue = tracker.step(&rescue_poses, 2, &two_sigs, 2, None, 1650.0);
        assert_eq!(out_rescue[0], 1.0, "Stage-2 ByteTrack MUST rescue low-confidence patient at index 1");
        assert_eq!(out_rescue[1] as u32, locked_id, "track ID must remain identical after occlusion rescue");
        assert_eq!(out_rescue[6], 0.0, "coasting cleared on re-lock");
        assert_eq!(out_rescue[3], 1.0, "still ignoring 1 bystander");

        // 5. Cold start with 2 people already in frame: verified owner face box immediately picks owner
        tracker.reset();
        let mut cold_two = Vec::new();
        cold_two.extend_from_slice(&mk_person(0.48, 0.42, 0.24, 0.98)); // index 0: bystander near center
        cold_two.extend_from_slice(&mk_person(0.68, 0.40, 0.21, 0.95)); // index 1: verified owner slightly right
        let out_cold = tracker.step(
            &cold_two,
            2,
            &two_sigs,
            2,
            Some((0.68, 0.25, 0.11, 0.15)),
            2000.0,
        );
        assert_eq!(out_cold[0], 1.0, "cold-start owner face anchor MUST select verified owner at index 1");
    }
}
