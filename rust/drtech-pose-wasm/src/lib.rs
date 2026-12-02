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
//! 13. (v7.0) Adaptive Frame-Budget & Low-Spec Thermal Governor (`perf_governor_*_wasm`)
//! 14. (v7.0) Zero-Copy Standby Silk-Wave Ribbon Batch Vertex Generator (`compute_standby_wave_mesh_wasm`)
//! 15. (v7.0) Batch 33-pt Skeleton Object-Cover Screen Projector (`project_skeleton_33_screen_wasm`)
//! 16. (v7.0) Zero-Allocation Standby Two-Hand Hysteresis Detector (`evaluate_standby_two_hands_wasm`)

use std::f64::consts::PI;
use std::slice;

pub const POSE_ENGINE_VERSION: u32 = 700;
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
    let in_s = slice::from_raw_parts(in_ptr, landmark_count * 4);
    let out_s = slice::from_raw_parts_mut(out_ptr, landmark_count * 4);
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
    let poses = slice::from_raw_parts(poses_ptr, person_count * stride);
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
    let len = landmark_count * 4;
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
    let len = landmark_count * 4;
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

    // High-pass subtract ~280ms centered moving average (strips slow voluntary rehab motion < 3 Hz)
    let half_win = ((avg_fs * 0.14).round() as usize).clamp(2, 12);
    let mut hp = Vec::with_capacity(n);
    let mut sq_sum = 0.0_f64;
    for i in 0..n {
        let lo = i.saturating_sub(half_win);
        let hi = (i + half_win + 1).min(n);
        let mut s = 0.0_f64;
        for &x in &vals[lo..hi] {
            s += x;
        }
        let baseline = s / (hi - lo) as f64;
        let r = vals[i] - baseline;
        hp.push(r);
        sq_sum += r * r;
    }
    let rms = (sq_sum / n as f64).sqrt();
    if !rms.is_finite() || rms < 1e-6 {
        return [0.0; 5];
    }

    let nf = n as f64;
    let inv_n1 = 1.0 / (n - 1) as f64;
    let mut windowed = Vec::with_capacity(n);
    for i in 0..n {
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
        for i in 0..n {
            let ph = omega * times[i];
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
    let detected = snr_db >= 5.0 && rms >= min_rms && (4.0..=12.0).contains(&peak_hz);
    let severity = if detected {
        clamp_f64((rms / (min_rms * 4.0)) * 0.65 + (snr_db / 20.0) * 0.35, 0.1, 1.0)
    } else {
        clamp_f64((rms / (min_rms * 6.0)) * 0.25, 0.0, 0.25)
    };

    [
        ((peak_hz * 100.0).round() / 100.0) as f32,
        ((rms * 1000.0).round() / 1000.0) as f32,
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
    let flat = slice::from_raw_parts(samples_ptr, sample_count * 2);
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
    let flat = slice::from_raw_parts(samples_ptr, sample_count * 2);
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
        slice::from_raw_parts(reps_ptr, rep_count * 4)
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
            min_cutoff: clamp_f64(min_cutoff, 0.5, 25.0),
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
        let motion_gate = clamp_f64((speed_2d - 0.055) / 0.18, 0.0, 1.0);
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
                || (ts_ms - j.last_ts_ms) > 350.0;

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
            let raw = [rx, ry, safe_rz];
            let prev_x = j.x;

            let alpha_d = realtime_one_euro_alpha(1.5, dt);
            for k in 0..3 {
                let raw_v = (raw[k] - prev_x[k]) / dt;
                j.dx[k] = alpha_d * raw_v + (1.0 - alpha_d) * j.dx[k];
            }

            let filt_speed_2d = j.dx[0].hypot(j.dx[1]);
            let cutoff = (self.min_cutoff + self.beta * filt_speed_2d).min(140.0);
            let mut alpha_x = realtime_one_euro_alpha(cutoff, dt);
            let step_2d = (rx - prev_x[0]).hypot(ry - prev_x[1]);
            if step_2d < 0.0016 && filt_speed_2d < 0.06 {
                alpha_x *= 0.45;
            }

            for k in 0..3 {
                j.x[k] = alpha_x * raw[k] + (1.0 - alpha_x) * prev_x[k];
                let eff_v = (j.x[k] - prev_x[k]) / dt;
                // Instant reversal brake: if velocity changes sign or sharply stops, suppress overshoot immediately
                if eff_v * j.vel[k] < 0.0 {
                    j.vel[k] = eff_v * 0.25;
                } else if eff_v.abs() < 0.025 && j.vel[k].abs() > 0.06 {
                    j.vel[k] *= 0.20;
                } else {
                    j.vel[k] = j.vel[k] * 0.32 + eff_v * 0.68;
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
    let len = landmark_count * 4;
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
    let len = landmark_count * 4;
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
// 13. (v7.0) Adaptive Frame-Budget & Low-Spec Thermal Performance Governor
// ============================================================================

/// Dynamically monitors real inference/render latency plus device cores & RAM inside
/// Rust WASM with hysteresis so low-spec PCs run cool, quiet, and silky smooth without
/// jittering between quality levels.
///
/// Output layout (8 floats):
/// `[tier_code, ai_stride, recommended_dpr, standby_poll_ms, pose_input_width, smooth_fps, cpu_load_pct, eco_blur_off]`
/// - `tier_code`: `0 = ULTRA`, `1 = BALANCED`, `2 = ECO_SAVER`
pub struct PerfGovernor {
    ema_infer_ms: f64,
    ema_render_ms: f64,
    tier: u32,
    pressure_streak: u32,
    relief_streak: u32,
    samples: u32,
}

impl PerfGovernor {
    pub fn new() -> Self {
        Self {
            ema_infer_ms: 18.0,
            ema_render_ms: 6.0,
            tier: 1, // start Balanced so low-spec machines never spike on boot
            pressure_streak: 0,
            relief_streak: 0,
            samples: 0,
        }
    }

    pub fn reset(&mut self) {
        self.ema_infer_ms = 18.0;
        self.ema_render_ms = 6.0;
        self.tier = 1;
        self.pressure_streak = 0;
        self.relief_streak = 0;
        self.samples = 0;
    }

    pub fn step(
        &mut self,
        infer_ms: f64,
        render_ms: f64,
        hardware_cores: f64,
        device_memory_gb: f64,
        forced_mode: i32,
    ) -> [f32; 8] {
        let safe_infer = clamp_f64(infer_ms, 0.5, 250.0);
        let safe_render = clamp_f64(render_ms, 0.5, 120.0);
        let cores = clamp_f64(if hardware_cores > 0.0 { hardware_cores } else { 4.0 }, 1.0, 64.0);
        let mem_gb = clamp_f64(if device_memory_gb > 0.0 { device_memory_gb } else { 4.0 }, 1.0, 128.0);

        if self.samples == 0 {
            self.ema_infer_ms = safe_infer;
            self.ema_render_ms = safe_render;
            // Start low-spec laptops (<=4 cores or <=4GB RAM) directly in ECO_SAVER or BALANCED
            if cores <= 2.0 || mem_gb <= 4.0 {
                self.tier = 2;
            } else if cores <= 4.0 || mem_gb <= 6.0 {
                self.tier = 1;
            } else {
                self.tier = 0;
            }
        } else {
            self.ema_infer_ms = self.ema_infer_ms * 0.84 + safe_infer * 0.16;
            self.ema_render_ms = self.ema_render_ms * 0.84 + safe_render * 0.16;
        }
        self.samples = self.samples.saturating_add(1);

        let total_frame_ms = self.ema_infer_ms + self.ema_render_ms;

        if forced_mode == 0 || forced_mode == 1 || forced_mode == 2 {
            self.tier = forced_mode as u32;
            self.pressure_streak = 0;
            self.relief_streak = 0;
        } else {
            let high_pressure = total_frame_ms > 34.0 || self.ema_infer_ms > 28.0;
            let severe_pressure = total_frame_ms > 52.0 || self.ema_infer_ms > 44.0;
            let comfortable = total_frame_ms < 20.0 && self.ema_infer_ms < 15.0 && cores >= 4.0 && mem_gb >= 6.0;

            if severe_pressure {
                self.pressure_streak += 2;
                self.relief_streak = 0;
            } else if high_pressure {
                self.pressure_streak += 1;
                self.relief_streak = 0;
            } else if comfortable {
                self.relief_streak += 1;
                self.pressure_streak = 0;
            } else {
                self.pressure_streak = self.pressure_streak.saturating_sub(1);
                self.relief_streak = self.relief_streak.saturating_sub(1);
            }

            if self.pressure_streak >= 8 && self.tier < 2 {
                self.tier += 1;
                self.pressure_streak = 0;
            } else if self.relief_streak >= 24 && self.tier > 0 {
                self.tier -= 1;
                self.relief_streak = 0;
            }
        }

        let (ai_stride, dpr, standby_poll_ms, pose_w, eco_blur_off): (f32, f32, f32, f32, f32) =
            match self.tier {
                0 => (1.0, 1.5, 95.0, 480.0, 0.0),
                1 => (1.0, 1.25, 130.0, 384.0, 0.0),
                _ => (2.0, 1.0, 190.0, 320.0, 1.0),
            };

        let effective_budget_ms = (self.ema_render_ms + self.ema_infer_ms / (ai_stride as f64)).max(16.6);
        let smooth_fps = clamp_f64(1000.0 / effective_budget_ms, 10.0, 60.0) as f32;
        let cpu_load_pct = clamp_f64((total_frame_ms / 48.0) * 100.0, 5.0, 100.0) as f32;

        [
            self.tier as f32,
            ai_stride,
            dpr,
            standby_poll_ms,
            pose_w,
            smooth_fps,
            cpu_load_pct,
            eco_blur_off,
        ]
    }
}

#[no_mangle]
pub extern "C" fn perf_governor_create() -> *mut PerfGovernor {
    Box::into_raw(Box::new(PerfGovernor::new()))
}

#[no_mangle]
pub unsafe extern "C" fn perf_governor_reset(handle: *mut PerfGovernor) {
    if let Some(gov) = handle.as_mut() {
        gov.reset();
    }
}

#[no_mangle]
pub unsafe extern "C" fn perf_governor_step_wasm(
    handle: *mut PerfGovernor,
    infer_ms: f32,
    render_ms: f32,
    hardware_cores: f32,
    device_memory_gb: f32,
    forced_mode: i32,
    out_ptr: *mut f32,
) {
    if handle.is_null() || out_ptr.is_null() {
        return;
    }
    let gov = &mut *handle;
    let res = gov.step(
        infer_ms as f64,
        render_ms as f64,
        hardware_cores as f64,
        device_memory_gb as f64,
        forced_mode,
    );
    let out = slice::from_raw_parts_mut(out_ptr, 8);
    out.copy_from_slice(&res);
}

#[no_mangle]
pub unsafe extern "C" fn perf_governor_free(handle: *mut PerfGovernor) {
    if !handle.is_null() {
        let _ = Box::from_raw(handle);
    }
}

// ============================================================================
// 14. (v7.0) Zero-Copy Standby Silk-Wave Ribbon Batch Vertex Generator
// ============================================================================

/// Generates Y coordinates for ALL primary + secondary silk ribbons across `cols` X samples
/// in a single zero-allocation Rust pass (eliminates thousands of JS trig calls per frame).
pub fn compute_standby_wave_mesh_core(
    time_sec: f64,
    band_center_y: f64,
    band_height: f64,
    cols: usize,
    primary_count: usize,
    secondary_count: usize,
    out_y: &mut [f32],
) -> usize {
    let total_strands = primary_count + secondary_count;
    let total_needed = total_strands * cols;
    if cols < 2 || total_strands == 0 || out_y.len() < total_needed {
        return 0;
    }

    let inv_cols = 1.0 / ((cols - 1) as f64);
    let mut cursor = 0usize;

    // Primary silk ribbons
    let safe_p = primary_count.max(2) as f64;
    for s in 0..primary_count {
        let ratio = (s as f64) / (safe_p - 1.0) - 0.5;
        let speed = 0.94_f64;
        let phase = time_sec * speed + ratio * 2.9;
        let phase2 = -time_sec * (speed * 0.62) + ratio * 4.2;
        let phase3 = time_sec * 0.48 + ratio * 1.4;
        let t_spread = time_sec * 0.65;
        for c in 0..cols {
            let x_norm = (c as f64) * inv_cols;
            let primary_wave = (x_norm * 6.2 + phase).sin() * (0.28 * band_height);
            let secondary_wave = (x_norm * 12.1 + phase2).sin() * (0.11 * band_height);
            let swell_wave = (x_norm * 3.1 + phase3).cos() * (0.09 * band_height);
            let strand_spread = ratio * band_height * (0.56 + 0.16 * (x_norm * PI + t_spread).sin());
            out_y[cursor] = (band_center_y + strand_spread + primary_wave + secondary_wave + swell_wave) as f32;
            cursor += 1;
        }
    }

    // Secondary counter-flowing silk ribbons
    let safe_s = secondary_count.max(2) as f64;
    let sec_center = band_center_y + band_height * 0.08;
    let sec_height = band_height * 0.92;
    for s in 0..secondary_count {
        let ratio = (s as f64) / (safe_s - 1.0) - 0.5;
        let speed = -0.78_f64;
        let phase = time_sec * speed + ratio * 2.4;
        let phase2 = -time_sec * (speed * 0.62) + ratio * 4.2;
        let phase3 = time_sec * -0.44 + ratio * 1.4;
        let t_spread = time_sec * 0.65;
        for c in 0..cols {
            let x_norm = (c as f64) * inv_cols;
            let primary_wave = (x_norm * 5.1 + phase).sin() * (0.28 * sec_height);
            let secondary_wave = (x_norm * 10.6 + phase2).sin() * (0.11 * sec_height);
            let swell_wave = (x_norm * 3.1 + phase3).cos() * (0.09 * sec_height);
            let strand_spread = ratio * sec_height * (0.56 + 0.16 * (x_norm * PI + t_spread).sin());
            out_y[cursor] = (sec_center + strand_spread + primary_wave + secondary_wave + swell_wave) as f32;
            cursor += 1;
        }
    }

    total_needed
}

#[no_mangle]
pub unsafe extern "C" fn compute_standby_wave_mesh_wasm(
    time_sec: f32,
    band_center_y: f32,
    band_height: f32,
    cols: usize,
    primary_count: usize,
    secondary_count: usize,
    out_y_ptr: *mut f32,
    out_cap: usize,
) -> usize {
    if out_y_ptr.is_null() || out_cap == 0 {
        return 0;
    }
    let out = slice::from_raw_parts_mut(out_y_ptr, out_cap);
    compute_standby_wave_mesh_core(
        time_sec as f64,
        band_center_y as f64,
        band_height as f64,
        cols,
        primary_count,
        secondary_count,
        out,
    )
}

// ============================================================================
// 15. (v7.0) Batch 33-pt Skeleton Screen Projector (Object-Cover + Mirror)
// ============================================================================

/// Projects `count` MediaPipe landmarks `[x, y, z, vis]` into screen canvas `[sx, sy, vis]`
/// applying exact `object-cover` aspect crop & optional horizontal mirror in one Rust pass.
pub fn project_skeleton_screen_core(
    pose_flat: &[f32],
    count: usize,
    canvas_w: f64,
    canvas_h: f64,
    video_w: f64,
    video_h: f64,
    mirror_x: bool,
    out_xyv: &mut [f32],
) -> usize {
    let n = count.min(pose_flat.len() / 4).min(out_xyv.len() / 3);
    if n == 0 || canvas_w <= 0.0 || canvas_h <= 0.0 {
        return 0;
    }

    let (scale_x, scale_y, offset_x, offset_y) = if video_w > 0.0 && video_h > 0.0 {
        let vid_aspect = video_w / video_h;
        let cvs_aspect = canvas_w / canvas_h;
        if vid_aspect > cvs_aspect {
            let draw_h = canvas_h;
            let draw_w = draw_h * vid_aspect;
            (draw_w, draw_h, (canvas_w - draw_w) * 0.5, 0.0)
        } else {
            let draw_w = canvas_w;
            let draw_h = draw_w / vid_aspect;
            (draw_w, draw_h, 0.0, (canvas_h - draw_h) * 0.5)
        }
    } else {
        (canvas_w, canvas_h, 0.0, 0.0)
    };

    for i in 0..n {
        let b = i * 4;
        let raw_x = pose_flat[b] as f64;
        let raw_y = pose_flat[b + 1] as f64;
        let vis = pose_flat[b + 3];
        let x_norm = if mirror_x { 1.0 - raw_x } else { raw_x };
        let sx = offset_x + x_norm * scale_x;
        let sy = offset_y + raw_y * scale_y;
        let ob = i * 3;
        out_xyv[ob] = sx as f32;
        out_xyv[ob + 1] = sy as f32;
        out_xyv[ob + 2] = vis;
    }
    n
}

#[no_mangle]
pub unsafe extern "C" fn project_skeleton_33_screen_wasm(
    pose_ptr: *const f32,
    pose_f32_len: usize,
    canvas_w: f32,
    canvas_h: f32,
    video_w: f32,
    video_h: f32,
    mirror_x: u32,
    out_xyv_ptr: *mut f32,
    out_cap: usize,
) -> usize {
    if pose_ptr.is_null() || out_xyv_ptr.is_null() || pose_f32_len < 4 {
        return 0;
    }
    let pose = slice::from_raw_parts(pose_ptr, pose_f32_len);
    let out = slice::from_raw_parts_mut(out_xyv_ptr, out_cap);
    let count = (pose_f32_len / 4).min(out_cap / 3);
    project_skeleton_screen_core(
        pose,
        count,
        canvas_w as f64,
        canvas_h as f64,
        video_w as f64,
        video_h as f64,
        mirror_x != 0,
        out,
    )
}

// ============================================================================
// 16. (v7.0) Zero-Allocation Standby Two-Hand Hysteresis Detector
// ============================================================================

/// Evaluates whether left, right, or both hands are raised above shoulder line with
/// smooth clinical hysteresis so elderly users don't flicker while holding for 3 seconds.
///
/// Output `[left_raised, right_raised, both_raised, shoulder_span, est_distance_m]`.
pub fn evaluate_standby_two_hands_core(
    pose_flat: &[f32],
    prev_left: bool,
    prev_right: bool,
) -> [f32; 5] {
    if pose_flat.len() < 17 * 4 {
        return [0.0; 5];
    }
    let (l_sh, l_sh_v) = lm4(pose_flat, 11);
    let (r_sh, r_sh_v) = lm4(pose_flat, 12);
    let (l_el, l_el_v) = lm4(pose_flat, 13);
    let (r_el, r_el_v) = lm4(pose_flat, 14);
    let (l_wr, l_wr_v) = lm4(pose_flat, 15);
    let (r_wr, r_wr_v) = lm4(pose_flat, 16);

    if l_sh_v < 0.25 || r_sh_v < 0.25 {
        return [0.0; 5];
    }
    let span = ((l_sh[0] - r_sh[0]).powi(2) + (l_sh[1] - r_sh[1]).powi(2)).sqrt();
    let est_dist = clamp_f64(0.42 / span.max(0.10), 0.6, 3.5);

    let eval_side = |sh_y: f64, el_y: f64, el_v: f64, wr_y: f64, wr_v: f64, was_up: bool| -> bool {
        let enter_margin = 0.045;
        let hold_margin = -0.025;
        let margin = if was_up { hold_margin } else { enter_margin };
        let wrist_ok = wr_v >= 0.25 && wr_y <= sh_y - margin;
        let elbow_ok = el_v >= 0.25 && el_y <= sh_y + (if was_up { 0.06 } else { 0.02 });
        wrist_ok || (was_up && elbow_ok && wr_v < 0.25)
    };

    let left_up = eval_side(l_sh[1], l_el[1], l_el_v, l_wr[1], l_wr_v, prev_left);
    let right_up = eval_side(r_sh[1], r_el[1], r_el_v, r_wr[1], r_wr_v, prev_right);
    let both_up = left_up && right_up;

    [
        if left_up { 1.0 } else { 0.0 },
        if right_up { 1.0 } else { 0.0 },
        if both_up { 1.0 } else { 0.0 },
        span as f32,
        est_dist as f32,
    ]
}

#[no_mangle]
pub unsafe extern "C" fn evaluate_standby_two_hands_wasm(
    pose_ptr: *const f32,
    pose_f32_len: usize,
    prev_left: u32,
    prev_right: u32,
    out_ptr: *mut f32,
) {
    if pose_ptr.is_null() || out_ptr.is_null() {
        return;
    }
    let pose = slice::from_raw_parts(pose_ptr, pose_f32_len);
    let res = evaluate_standby_two_hands_core(pose, prev_left != 0, prev_right != 0);
    let out = slice::from_raw_parts_mut(out_ptr, 5);
    out.copy_from_slice(&res);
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
    fn v7_perf_governor_wave_mesh_skeleton_projector_and_two_hands_work_deterministically() {
        // 1. Adaptive Performance Governor steps down under heavy load on low-spec hardware
        let mut gov = PerfGovernor::new();
        let low_spec = gov.step(48.0, 14.0, 2.0, 4.0, -1);
        assert_eq!(low_spec[0], 2.0, "2-core 4GB should start in ECO_SAVER: {:?}", low_spec);
        assert_eq!(low_spec[1], 2.0, "ECO_SAVER uses stride 2");
        assert_eq!(low_spec[2], 1.0, "ECO_SAVER caps DPR to 1.0");
        assert_eq!(low_spec[7], 1.0, "ECO_SAVER disables heavy backdrop blur");

        // Forced ULTRA mode overrides cleanly
        let ultra = gov.step(10.0, 4.0, 8.0, 16.0, 0);
        assert_eq!(ultra[0], 0.0);
        assert_eq!(ultra[1], 1.0);

        // 2. Standby wave mesh batch generator produces finite coordinates for all ribbons
        let cols = 48;
        let primary = 12;
        let secondary = 6;
        let mut mesh = vec![0.0_f32; (primary + secondary) * cols];
        let written = compute_standby_wave_mesh_core(1.25, 450.0, 240.0, cols, primary, secondary, &mut mesh);
        assert_eq!(written, (primary + secondary) * cols);
        assert!(mesh.iter().all(|v| v.is_finite() && *v > 0.0 && *v < 1000.0));

        // 3. Batch skeleton projector mirrors X and preserves object-cover scaling
        let pose = make_pose33_arm_overhead();
        let mut xyv = vec![0.0_f32; 33 * 3];
        let count = project_skeleton_screen_core(&pose, 33, 640.0, 480.0, 640.0, 480.0, true, &mut xyv);
        assert_eq!(count, 33);
        // Right shoulder x=0.6 mirrored -> 0.4 * 640 = 256
        assert!((xyv[12 * 3] - 256.0).abs() < 1e-2);

        // 4. Standby two-hand raise detector detects both hands raised vs one hand
        let mut both_up = make_pose33_arm_overhead();
        both_up[15 * 4 + 1] = 0.12; // left wrist raised above left shoulder (0.45)
        let res_both = evaluate_standby_two_hands_core(&both_up, false, false);
        assert_eq!(res_both[0], 1.0);
        assert_eq!(res_both[1], 1.0);
        assert_eq!(res_both[2], 1.0);
        assert!(res_both[4] >= 0.6 && res_both[4] <= 3.5);
    }
}
