//! AES-256-GCM Authenticated Offline Encrypted Biometric Vault for Dr.Tech.Care Kiosk.
//! Guarantees ZERO plaintext 1024-D face templates or patient records on local disk,
//! tamper detection via 128-bit GCM authentication tag, and offline 1:N Rust face verification.

use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use drtech_face_wasm::{
    centered_cosine_core, cosine_sim_core, l2_distance_normalized_core, match_skeletal_32d_core,
};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OfflineBiometricProfile {
    pub patient_id: String,
    pub hn: String,
    pub full_name: String,
    pub age: u8,
    pub master_embedding: Vec<f32>,
    #[serde(default)]
    pub skeletal_32d: Option<Vec<f32>>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OfflinePendingSession {
    pub session_id: String,
    pub patient_id: String,
    pub exercise_code: String,
    pub completed_reps: u8,
    pub max_rom_deg: f32,
    pub recorded_at: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultPayload {
    pub clinic_id: String,
    pub profiles: Vec<OfflineBiometricProfile>,
    pub pending_sessions: Vec<OfflinePendingSession>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncryptedVaultEnvelope {
    pub version: u32,
    pub algorithm: String,
    pub nonce_b64: String,
    pub ciphertext_b64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineVerifyOutcome {
    pub matched: bool,
    pub patient_id: Option<String>,
    pub hn: Option<String>,
    pub full_name: Option<String>,
    pub similarity: f32,
    pub margin: f32,
}

/// Derives a 256-bit key using iterated SHA-256 key stretching (10,000 rounds with domain salt).
pub fn derive_vault_key_256(passphrase: &str, clinic_id: &str) -> [u8; 32] {
    let mut state = [0u8; 32];
    let mut h = Sha256::new();
    h.update(b"drtechcares-offline-vault-v4::");
    h.update(clinic_id.as_bytes());
    h.update(b"::");
    h.update(passphrase.as_bytes());
    state.copy_from_slice(&h.finalize());

    for round in 0_u32..10_000 {
        let mut iter = Sha256::new();
        iter.update(state);
        iter.update(round.to_le_bytes());
        iter.update(clinic_id.as_bytes());
        state.copy_from_slice(&iter.finalize());
    }
    state
}

pub struct EncryptedClinicVault {
    file_path: PathBuf,
    key: [u8; 32],
    clinic_id: String,
}

impl EncryptedClinicVault {
    pub fn open(file_path: impl AsRef<Path>, passphrase: &str, clinic_id: &str) -> Self {
        Self {
            file_path: file_path.as_ref().to_path_buf(),
            key: derive_vault_key_256(passphrase, clinic_id),
            clinic_id: clinic_id.to_string(),
        }
    }

    pub fn save_payload(&self, payload: &VaultPayload) -> Result<(), String> {
        let plaintext = serde_json::to_vec(payload).map_err(|e| format!("serialize error: {e}"))?;
        let cipher = Aes256Gcm::new_from_slice(&self.key).map_err(|_| "invalid AES-256 key".to_string())?;
        let mut nonce_bytes = [0u8; 12];
        rand::rngs::OsRng.fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);
        let ciphertext = cipher
            .encrypt(nonce, plaintext.as_ref())
            .map_err(|_| "AES-256-GCM encryption failed".to_string())?;

        let env = EncryptedVaultEnvelope {
            version: 4,
            algorithm: "AES-256-GCM".to_string(),
            nonce_b64: B64.encode(nonce_bytes),
            ciphertext_b64: B64.encode(ciphertext),
        };
        if let Some(parent) = self.file_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let encoded = serde_json::to_string_pretty(&env).map_err(|e| format!("envelope error: {e}"))?;
        fs::write(&self.file_path, encoded).map_err(|e| format!("disk write error: {e}"))
    }

    pub fn load_payload(&self) -> Result<VaultPayload, String> {
        if !self.file_path.exists() {
            return Ok(VaultPayload {
                clinic_id: self.clinic_id.clone(),
                profiles: Vec::new(),
                pending_sessions: Vec::new(),
            });
        }
        let raw = fs::read_to_string(&self.file_path).map_err(|e| format!("disk read error: {e}"))?;
        let env: EncryptedVaultEnvelope =
            serde_json::from_str(&raw).map_err(|e| format!("corrupt envelope: {e}"))?;
        let nonce_vec = B64
            .decode(&env.nonce_b64)
            .map_err(|_| "invalid nonce base64".to_string())?;
        if nonce_vec.len() != 12 {
            return Err("invalid AES-GCM nonce length".to_string());
        }
        let ct = B64
            .decode(&env.ciphertext_b64)
            .map_err(|_| "invalid ciphertext base64".to_string())?;

        let cipher = Aes256Gcm::new_from_slice(&self.key).map_err(|_| "invalid AES-256 key".to_string())?;
        let plaintext = cipher
            .decrypt(Nonce::from_slice(&nonce_vec), ct.as_ref())
            .map_err(|_| "AES-256-GCM authentication failed (wrong key or tampered vault)".to_string())?;

        serde_json::from_slice(&plaintext).map_err(|e| format!("payload parse error: {e}"))
    }

    pub fn upsert_profile(&self, profile: OfflineBiometricProfile) -> Result<usize, String> {
        let mut payload = self.load_payload()?;
        payload.profiles.retain(|p| p.patient_id != profile.patient_id);
        payload.profiles.push(profile);
        let total = payload.profiles.len();
        self.save_payload(&payload)?;
        Ok(total)
    }

    pub fn enqueue_session(&self, session: OfflinePendingSession) -> Result<usize, String> {
        let mut payload = self.load_payload()?;
        payload.pending_sessions.push(session);
        let count = payload.pending_sessions.len();
        self.save_payload(&payload)?;
        Ok(count)
    }

    pub fn verify_offline_face(
        &self,
        probe_vector: &[f32],
        probe_skeletal_32d: Option<&[f32]>,
        threshold: f32,
    ) -> Result<OfflineVerifyOutcome, String> {
        let payload = self.load_payload()?;
        let mut best: Option<&OfflineBiometricProfile> = None;
        let mut best_sim = -1.0_f32;
        let mut runner_up = -1.0_f32;

        for prof in &payload.profiles {
            if prof.master_embedding.len() != probe_vector.len() || probe_vector.is_empty() {
                continue;
            }
            let raw = cosine_sim_core(probe_vector, &prof.master_embedding);
            let centered = centered_cosine_core(probe_vector, &prof.master_embedding);
            let l2 = l2_distance_normalized_core(probe_vector, &prof.master_embedding);
            let mut score = raw * 0.65 + centered * 0.35;
            if l2 > 0.56 {
                score *= 0.85;
            }
            if let (Some(p_sk), Some(c_sk)) = (probe_skeletal_32d, prof.skeletal_32d.as_deref()) {
                let sk = match_skeletal_32d_core(p_sk, c_sk);
                if sk[3] < 0.5 {
                    score *= 0.72;
                }
            }
            if score > best_sim {
                runner_up = best_sim;
                best_sim = score;
                best = Some(prof);
            } else if score > runner_up {
                runner_up = score;
            }
        }

        let margin = if runner_up > -0.5 {
            (best_sim - runner_up).max(0.0)
        } else {
            1.0
        };
        if let Some(p) = best {
            if best_sim >= threshold && margin >= 0.04 {
                return Ok(OfflineVerifyOutcome {
                    matched: true,
                    patient_id: Some(p.patient_id.clone()),
                    hn: Some(p.hn.clone()),
                    full_name: Some(p.full_name.clone()),
                    similarity: best_sim,
                    margin,
                });
            }
        }
        Ok(OfflineVerifyOutcome {
            matched: false,
            patient_id: None,
            hn: None,
            full_name: None,
            similarity: best_sim.max(0.0),
            margin,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_vault_path(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("drtech_vault_test_{name}_{}.enc.json", std::process::id()))
    }

    #[test]
    fn aes_256_gcm_vault_encrypts_at_rest_detects_tamper_and_verifies_offline() {
        let path = temp_vault_path("roundtrip");
        let _ = fs::remove_file(&path);

        let vault = EncryptedClinicVault::open(&path, "ClinicSecret#2026!", "CLINIC-TH-01");
        let owner_vec: Vec<f32> = (0..1024).map(|i| ((i as f32) * 0.13).sin()).collect();
        let stranger_vec: Vec<f32> = (0..1024).map(|i| ((i as f32) * 0.47).cos()).collect();

        let count = vault
            .upsert_profile(OfflineBiometricProfile {
                patient_id: "pat-elderly-001".into(),
                hn: "HN-680101".into(),
                full_name: "นายสมชาย วัฒนากูล".into(),
                age: 68,
                master_embedding: owner_vec.clone(),
                skeletal_32d: None,
                updated_at: "2026-11-30T01:00:00Z".into(),
            })
            .expect("encrypt and save profile");
        assert_eq!(count, 1);

        // Verify ZERO plaintext patient name or HN exists on disk
        let raw_disk = fs::read_to_string(&path).expect("read encrypted file");
        assert!(!raw_disk.contains("HN-680101"), "HN must NEVER appear in plaintext on disk");
        assert!(!raw_disk.contains("สมชาย"), "Patient name must NEVER appear in plaintext on disk");
        assert!(raw_disk.contains("AES-256-GCM"));

        // Verify offline 1:N match accepts owner and rejects stranger
        let ok = vault.verify_offline_face(&owner_vec, None, 0.84).expect("verify owner");
        assert!(ok.matched);
        assert_eq!(ok.hn.as_deref(), Some("HN-680101"));

        let rej = vault.verify_offline_face(&stranger_vec, None, 0.84).expect("verify stranger");
        assert!(!rej.matched);

        // Wrong passphrase must fail GCM authentication
        let wrong_vault = EncryptedClinicVault::open(&path, "WrongPassphrase", "CLINIC-TH-01");
        assert!(wrong_vault.load_payload().is_err(), "wrong key must fail decryption");

        // Tampering ciphertext must fail GCM authentication
        let mut env: EncryptedVaultEnvelope = serde_json::from_str(&raw_disk).unwrap();
        let mut ct = B64.decode(&env.ciphertext_b64).unwrap();
        ct[0] ^= 0xFF;
        env.ciphertext_b64 = B64.encode(ct);
        fs::write(&path, serde_json::to_string(&env).unwrap()).unwrap();
        assert!(vault.load_payload().is_err(), "tampered ciphertext must fail GCM auth tag");

        let _ = fs::remove_file(&path);
    }
}

