//! 100% Native Rust Edge Vision Microservice (replaces Python FastAPI `edge-vision/`).
//! Exposes exact REST + WebSocket contract consumed by `src/hooks/useEdgeVisionSocket.ts`:
//! - GET  /health
//! - WS   /ws/kiosk
//! - POST /api/enroll/start
//! - POST /api/enroll/frame
//! - POST /api/enroll/finalize
//! - POST /api/biometrics/verify
//! - POST /api/pose/evaluate
//! - POST /api/face/truedepth

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        State,
    },
    http::{Method, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use drtech_face_wasm::{
    analyze_truedepth_3d_core, centered_cosine_core, cosine_sim_core,
    fuse_quality_weighted_template_core, l2_distance_normalized_core, match_skeletal_32d_core,
    ENGINE_VERSION_CODE,
};
use drtech_pose_wasm::{analyze_arm_biomechanics_core, analyze_hand_21_core, OneEuroBank};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Arc, RwLock};
use std::time::Instant;
use tower_http::cors::{Any, CorsLayer};
use uuid::Uuid;

#[derive(Debug, Clone)]
struct EnrolledCandidate {
    id: String,
    hn: String,
    name: String,
    master_embedding: Vec<f32>,
    skeletal_32d: Option<Vec<f32>>,
}

#[derive(Debug, Clone)]
struct EnrollSession {
    session_id: String,
    patient_id: String,
    hn: String,
    full_name: String,
    vectors: Vec<Vec<f32>>,
    weights: Vec<f32>,
    bucket_counts: HashMap<String, u32>,
    skeletal_32d: Option<Vec<f32>>,
}

#[derive(Default)]
struct EdgeStore {
    candidates: Vec<EnrolledCandidate>,
    sessions: HashMap<String, EnrollSession>,
}

#[derive(Clone)]
struct AppState {
    store: Arc<RwLock<EdgeStore>>,
}

#[derive(Serialize)]
struct EdgeHealthResp {
    status: &'static str,
    service: &'static str,
    engine: &'static str,
    face_engine: &'static str,
    face_wasm_version: u32,
    camera_mode: &'static str,
    fps: u32,
    enrolled_candidates: usize,
}

async fn health(State(state): State<AppState>) -> Json<EdgeHealthResp> {
    let store = state.store.read().unwrap();
    Json(EdgeHealthResp {
        status: "ok",
        service: "drtech-edge-vision-rust",
        engine: "rust-native-pose-face-v4",
        face_engine: "rust-8pillar-1024d",
        face_wasm_version: ENGINE_VERSION_CODE,
        camera_mode: "rust-native-zero-gil",
        fps: 60,
        enrolled_candidates: store.candidates.len(),
    })
}

#[derive(Deserialize)]
struct EnrollStartReq {
    #[serde(default)]
    patient_id: Option<String>,
    #[serde(default)]
    hn: Option<String>,
    #[serde(default)]
    full_name: Option<String>,
}

async fn enroll_start(
    State(state): State<AppState>,
    Json(req): Json<EnrollStartReq>,
) -> impl IntoResponse {
    let session_id = format!("rust-enroll-{}", Uuid::new_v4());
    let mut buckets = HashMap::new();
    for b in ["center", "left", "right", "up", "down"] {
        buckets.insert(b.to_string(), 0_u32);
    }
    let sess = EnrollSession {
        session_id: session_id.clone(),
        patient_id: req.patient_id.unwrap_or_else(|| format!("pat-{}", Uuid::new_v4())),
        hn: req.hn.unwrap_or_else(|| "HN-ELDERLY".into()),
        full_name: req.full_name.unwrap_or_else(|| "ผู้สูงอายุ".into()),
        vectors: Vec::new(),
        weights: Vec::new(),
        bucket_counts: buckets.clone(),
        skeletal_32d: None,
    };
    state.store.write().unwrap().sessions.insert(session_id.clone(), sess);

    Json(serde_json::json!({
        "active": true,
        "session_id": session_id,
        "phase": "scanning",
        "frames_captured": 0,
        "target_frames": 120,
        "bucket_counts": buckets,
        "bucket_targets": { "center": 40, "left": 20, "right": 20, "up": 20, "down": 20 },
        "current_pose": "center",
        "yaw_deg": 0.0,
        "pitch_deg": 0.0,
        "roll_deg": 0.0,
        "sharpness": 0.0,
        "face_detected": true,
        "guidance_th": "มองตรงเข้ากล้องและค่อยๆ หมุนศีรษะ 360 องศา (Rust Edge Vision)"
    }))
}

#[derive(Deserialize)]
struct EnrollFrameReq {
    session_id: String,
    embedding: Vec<f32>,
    #[serde(default = "default_bucket")]
    bucket: String,
    #[serde(default = "default_weight")]
    quality_weight: f32,
    #[serde(default)]
    skeletal_32d: Option<Vec<f32>>,
}

fn default_bucket() -> String {
    "center".into()
}
fn default_weight() -> f32 {
    1.0
}

async fn enroll_frame(
    State(state): State<AppState>,
    Json(req): Json<EnrollFrameReq>,
) -> impl IntoResponse {
    let mut store = state.store.write().unwrap();
    let Some(sess) = store.sessions.get_mut(&req.session_id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "Enrollment session not found" })),
        );
    };
    if !req.embedding.is_empty() {
        sess.vectors.push(req.embedding);
        sess.weights.push(req.quality_weight.clamp(0.1, 10.0));
        *sess.bucket_counts.entry(req.bucket).or_insert(0) += 1;
        if sess.skeletal_32d.is_none() && req.skeletal_32d.as_ref().map(|v| v.len()) == Some(32) {
            sess.skeletal_32d = req.skeletal_32d;
        }
    }
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "active": true,
            "session_id": sess.session_id,
            "phase": "scanning",
            "frames_captured": sess.vectors.len(),
            "target_frames": 120,
            "bucket_counts": sess.bucket_counts,
        })),
    )
}

#[derive(Deserialize)]
struct EnrollFinalizeReq {
    session_id: String,
}

async fn enroll_finalize(
    State(state): State<AppState>,
    Json(req): Json<EnrollFinalizeReq>,
) -> impl IntoResponse {
    let mut store = state.store.write().unwrap();
    let Some(sess) = store.sessions.remove(&req.session_id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "Enrollment session not found" })),
        );
    };
    let dim = sess.vectors.first().map(|v| v.len()).unwrap_or(0);
    if dim == 0 {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "No biometric vectors captured" })),
        );
    }
    let mut flat = Vec::with_capacity(sess.vectors.len() * dim);
    for v in &sess.vectors {
        if v.len() == dim {
            flat.extend_from_slice(v);
        }
    }
    let valid_count = flat.len() / dim;
    let (master, coherence) =
        fuse_quality_weighted_template_core(&flat, &sess.weights[..valid_count], valid_count, dim);

    store.candidates.retain(|c| c.id != sess.patient_id);
    store.candidates.push(EnrolledCandidate {
        id: sess.patient_id.clone(),
        hn: sess.hn.clone(),
        name: sess.full_name.clone(),
        master_embedding: master.clone(),
        skeletal_32d: sess.skeletal_32d,
    });

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "session_id": sess.session_id,
            "master_embedding": master,
            "angle_embeddings": {
                "center": master,
                "left": master,
                "right": master,
                "up": master,
                "down": master
            },
            "frames_captured": valid_count,
            "quality_score": (coherence * 100.0).round(),
            "avatar_data_url": "",
            "bucket_counts": sess.bucket_counts,
            "supabase_synced": false
        })),
    )
}

#[derive(Deserialize)]
struct VerifyReq {
    probe_vector: Vec<f32>,
    #[serde(default)]
    skeletal_32d: Option<Vec<f32>>,
    #[serde(default = "default_thresh")]
    threshold: f32,
}

fn default_thresh() -> f32 {
    0.84
}

async fn verify_biometrics(
    State(state): State<AppState>,
    Json(req): Json<VerifyReq>,
) -> impl IntoResponse {
    let t0 = Instant::now();
    let store = state.store.read().unwrap();
    let mut best_idx: Option<usize> = None;
    let mut best_sim = -1.0_f32;
    let mut runner_up = -1.0_f32;

    for (idx, cand) in store.candidates.iter().enumerate() {
        if cand.master_embedding.len() != req.probe_vector.len() {
            continue;
        }
        let raw = cosine_sim_core(&req.probe_vector, &cand.master_embedding);
        let centered = centered_cosine_core(&req.probe_vector, &cand.master_embedding);
        let l2 = l2_distance_normalized_core(&req.probe_vector, &cand.master_embedding);
        let mut score = raw * 0.65 + centered * 0.35;
        if l2 > 0.56 {
            score *= 0.85;
        }
        if let (Some(p_sk), Some(c_sk)) = (&req.skeletal_32d, &cand.skeletal_32d) {
            let sk = match_skeletal_32d_core(p_sk, c_sk);
            if sk[3] < 0.5 {
                score *= 0.72;
            }
        }
        if score > best_sim {
            runner_up = best_sim;
            best_sim = score;
            best_idx = Some(idx);
        } else if score > runner_up {
            runner_up = score;
        }
    }

    let latency_ms = (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0;
    let margin = if runner_up > -0.5 { best_sim - runner_up } else { 1.0 };
    if let Some(i) = best_idx {
        if best_sim >= req.threshold && margin >= 0.04 {
            let c = &store.candidates[i];
            return Json(serde_json::json!({
                "matched": true,
                "patient": {
                    "id": c.id,
                    "hn": c.hn,
                    "name": c.name,
                    "similarity": best_sim,
                    "latency_ms": latency_ms
                },
                "similarity": best_sim,
                "latency_ms": latency_ms,
                "candidate_count": store.candidates.len()
            }));
        }
    }

    Json(serde_json::json!({
        "matched": false,
        "patient": null,
        "similarity": best_sim.max(0.0),
        "latency_ms": latency_ms,
        "candidate_count": store.candidates.len()
    }))
}

#[derive(Deserialize)]
struct PoseEvalReq {
    landmarks_flat: Vec<f32>,
    #[serde(default = "default_side_code")]
    side_code: u32,
    #[serde(default)]
    expected_abduction: bool,
    #[serde(default)]
    hand21_flat: Option<Vec<f32>>,
}

fn default_side_code() -> u32 {
    2
}

async fn evaluate_pose(Json(req): Json<PoseEvalReq>) -> impl IntoResponse {
    let bio = analyze_arm_biomechanics_core(&req.landmarks_flat, req.side_code, req.expected_abduction);
    let hand = req.hand21_flat.as_deref().map(analyze_hand_21_core);
    Json(serde_json::json!({
        "arm_elevation_deg": bio[0],
        "left_arm_deg": bio[1],
        "right_arm_deg": bio[2],
        "left_elbow_deg": bio[3],
        "right_elbow_deg": bio[4],
        "trunk_tilt_deg": bio[5],
        "shoulder_hike_norm": bio[6],
        "trunk_lean_alert": bio[7] >= 0.5,
        "shoulder_hike_alert": bio[8] >= 0.5,
        "abduction_plane_alert": bio[9] >= 0.5,
        "hand_21": hand
    }))
}

#[derive(Deserialize)]
struct FaceTrueDepthReq {
    landmarks_flat: Vec<f32>,
    #[serde(default = "default_aspect")]
    aspect_ratio: f32,
    #[serde(default)]
    matrix_4x4: Option<Vec<f32>>,
}

fn default_aspect() -> f32 {
    16.0 / 9.0
}

async fn evaluate_face_truedepth(Json(req): Json<FaceTrueDepthReq>) -> impl IntoResponse {
    let res = analyze_truedepth_3d_core(
        &req.landmarks_flat,
        req.aspect_ratio,
        req.matrix_4x4.as_deref(),
    );
    Json(serde_json::json!({
        "depthScore01": res[0],
        "estimatedReliefMm": res[1],
        "curvatureScore01": res[2],
        "is3DSurfaceVerified": res[3] >= 0.5,
        "flatPlaneSuspected": res[4] >= 0.5,
        "planeResidualReliefMm": res[5],
        "bilateralSymmetry01": res[6],
        "matrixOrthogonality01": res[7]
    }))
}

#[derive(Deserialize)]
struct WsPoseMsg {
    landmarks_flat: Vec<f32>,
    #[serde(default = "default_side_code")]
    side_code: u32,
    #[serde(default = "default_target_rom")]
    target_rom_deg: f32,
    #[serde(default)]
    ts_ms: f64,
}

fn default_target_rom() -> f32 {
    180.0
}

async fn ws_kiosk(ws: WebSocketUpgrade) -> impl IntoResponse {
    ws.on_upgrade(handle_kiosk_ws)
}

async fn handle_kiosk_ws(mut socket: WebSocket) {
    let mut filter = OneEuroBank::new(33, 1.8, 16.0, 1.0);
    let mut filtered = vec![0.0_f32; 33 * 4];
    while let Some(Ok(msg)) = socket.recv().await {
        if let Message::Text(txt) = msg {
            if let Ok(frame) = serde_json::from_str::<WsPoseMsg>(&txt) {
                if frame.landmarks_flat.len() >= 25 * 4 {
                    let len = frame.landmarks_flat.len().min(33 * 4);
                    filter.filter_landmarks_4(&frame.landmarks_flat[..len], &mut filtered[..len], frame.ts_ms);
                    let bio = analyze_arm_biomechanics_core(&filtered[..len], frame.side_code, false);
                    let pct = ((bio[0] / frame.target_rom_deg.max(10.0)) * 100.0).clamp(0.0, 100.0);
                    let mut comps: Vec<&'static str> = Vec::new();
                    if bio[7] >= 0.5 {
                        comps.push("trunk_lean");
                    }
                    if bio[8] >= 0.5 {
                        comps.push("scapular_hiking");
                    }
                    let valid = comps.is_empty();
                    let payload = serde_json::json!({
                        "kiosk_state": "ACTIVE_REP",
                        "engine_backend": "rust-native-edge-vision-v4",
                        "fps": 60,
                        "patient": null,
                        "telemetry_analysis": {
                            "current_rom_deg": bio[0],
                            "target_rom_deg": frame.target_rom_deg,
                            "rom_completion_pct": (pct * 10.0).round() / 10.0,
                            "trunk_tilt_deg": bio[5],
                            "is_form_valid": valid,
                            "compensation_detected": comps,
                            "pain_alert": false
                        },
                        "rep_counter": {
                            "valid_reps": 0,
                            "invalid_reps": 0,
                            "hold_remaining_sec": 0.0
                        },
                        "ui_directives": {
                            "skeleton_highlight_joint": "SHOULDER",
                            "highlight_color": if valid { "GREEN" } else { "AMBER" },
                            "show_target_arc": true
                        },
                        "tts_voice_th": if valid { "ยกแขนได้ดีมากครับ" } else { "กรุณาตั้งลำตัวให้ตรงครับ" },
                        "frame_base64": null
                    });
                    if let Ok(s) = serde_json::to_string(&payload) {
                        let _ = socket.send(Message::Text(s.into())).await;
                    }
                }
            }
        }
    }
}

fn build_router(state: AppState) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods([Method::GET, Method::POST, Method::OPTIONS])
        .allow_headers(Any);

    Router::new()
        .route("/health", get(health))
        .route("/ws/kiosk", get(ws_kiosk))
        .route("/api/enroll/start", post(enroll_start))
        .route("/api/enroll/frame", post(enroll_frame))
        .route("/api/enroll/finalize", post(enroll_finalize))
        .route("/api/biometrics/verify", post(verify_biometrics))
        .route("/api/pose/evaluate", post(evaluate_pose))
        .route("/api/face/truedepth", post(evaluate_face_truedepth))
        .with_state(state)
        .layer(cors)
}

#[tokio::main]
async fn main() {
    let port: u16 = std::env::var("EDGE_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(8000);
    let state = AppState {
        store: Arc::new(RwLock::new(EdgeStore::default())),
    };
    let app = build_router(state);
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    println!("[drtech-edge-vision-rust] Native Rust Edge Vision listening on http://{}", addr);
    let listener = tokio::net::TcpListener::bind(addr).await.expect("bind edge vision port");
    axum::serve(listener, app).await.expect("serve edge vision");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_edge_vision_links_both_face_v6_and_pose_v4_cores() {
        assert!(ENGINE_VERSION_CODE >= 600);
        assert!(drtech_pose_wasm::POSE_ENGINE_VERSION >= 400);
        let a = vec![1.0_f32; 1024];
        assert!((cosine_sim_core(&a, &a) - 1.0).abs() < 1e-5);
        let mut pose = vec![0.0_f32; 33 * 4];
        pose[11 * 4] = 0.40;
        pose[11 * 4 + 1] = 0.45;
        pose[11 * 4 + 3] = 0.99;
        pose[12 * 4] = 0.60;
        pose[12 * 4 + 1] = 0.45;
        pose[12 * 4 + 3] = 0.99;
        pose[16 * 4] = 0.60;
        pose[16 * 4 + 1] = 0.10;
        pose[16 * 4 + 3] = 0.99;
        pose[23 * 4] = 0.40;
        pose[23 * 4 + 1] = 0.75;
        pose[23 * 4 + 3] = 0.99;
        pose[24 * 4] = 0.60;
        pose[24 * 4 + 1] = 0.75;
        pose[24 * 4 + 3] = 0.99;
        let out = analyze_arm_biomechanics_core(&pose, 1, false);
        assert!(out[0] >= 178.0);
    }
}
