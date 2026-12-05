//! AES-256-GCM Authenticated Offline Encrypted Biometric Vault for Dr.Tech.Care Kiosk.
//! Guarantees ZERO plaintext 1024-D face templates or patient records on local disk,
//! tamper detection via 128-bit GCM authentication tag, and offline 1:N Rust face verification.

use aes_gcm::{
    aead::{Aead, KeyInit, Payload},
    Aes256Gcm, Nonce,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use drtech_face_wasm::{
    centered_cosine_core, cosine_sim_core, l2_distance_normalized_core, match_skeletal_32d_core,
};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

pub const VAULT_ENVELOPE_VERSION: u32 = 5;
pub const VAULT_ALGORITHM_AES_256_GCM: &str = "AES-256-GCM";
pub const VAULT_KDF_ROUNDS: u32 = 100_000;
const VAULT_MIN_KDF_ROUNDS: u32 = 10_000;
const VAULT_MAX_KDF_ROUNDS: u32 = 1_000_000;

static VAULT_PROCESS_LOCK: Mutex<()> = Mutex::new(());
static TEMP_FILE_SEQ: AtomicU64 = AtomicU64::new(1);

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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub salt_b64: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kdf_rounds: Option<u32>,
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

/// Legacy v1/v4 256-bit key derivation retained for backward-compatible vault migration.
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

/// Strengthened v5 256-bit key derivation with random per-vault salt and length-delimited domain separation.
pub fn derive_vault_key_256_salted(
    passphrase: &str,
    clinic_id: &str,
    salt: &[u8],
    rounds: u32,
) -> [u8; 32] {
    let mut state = [0u8; 32];
    let mut h = Sha256::new();
    h.update(b"drtechcares-offline-vault-v5-salted::");
    h.update((clinic_id.len() as u32).to_le_bytes());
    h.update(clinic_id.as_bytes());
    h.update((salt.len() as u32).to_le_bytes());
    h.update(salt);
    h.update((passphrase.len() as u32).to_le_bytes());
    h.update(passphrase.as_bytes());
    state.copy_from_slice(&h.finalize());

    let effective_rounds = rounds.clamp(VAULT_MIN_KDF_ROUNDS, VAULT_MAX_KDF_ROUNDS);
    for round in 0_u32..effective_rounds {
        let mut iter = Sha256::new();
        iter.update(state);
        iter.update(round.to_le_bytes());
        iter.update(salt);
        iter.update(clinic_id.as_bytes());
        state.copy_from_slice(&iter.finalize());
    }
    state
}

fn build_vault_aad(clinic_id: &str, version: u32, salt: &[u8], kdf_rounds: u32) -> Vec<u8> {
    let mut aad = Vec::with_capacity(64 + clinic_id.len() + salt.len());
    aad.extend_from_slice(b"drtechcares:vault:v");
    aad.extend_from_slice(version.to_string().as_bytes());
    aad.extend_from_slice(b":");
    aad.extend_from_slice(VAULT_ALGORITHM_AES_256_GCM.as_bytes());
    aad.extend_from_slice(b":");
    aad.extend_from_slice(&(clinic_id.len() as u32).to_le_bytes());
    aad.extend_from_slice(clinic_id.as_bytes());
    aad.extend_from_slice(&kdf_rounds.to_le_bytes());
    aad.extend_from_slice(salt);
    aad
}

#[derive(Default)]
struct VaultKeyCache {
    cached_salted: Option<(Vec<u8>, u32, [u8; 32])>,
    cached_legacy: Option<[u8; 32]>,
}

pub struct EncryptedClinicVault {
    file_path: PathBuf,
    passphrase: String,
    clinic_id: String,
    io_lock: Mutex<VaultKeyCache>,
}

impl EncryptedClinicVault {
    pub fn open(file_path: impl AsRef<Path>, passphrase: &str, clinic_id: &str) -> Self {
        Self {
            file_path: file_path.as_ref().to_path_buf(),
            passphrase: passphrase.to_string(),
            clinic_id: clinic_id.to_string(),
            io_lock: Mutex::new(VaultKeyCache::default()),
        }
    }

    fn get_salted_key(&self, cache: &mut VaultKeyCache, salt: &[u8], rounds: u32) -> [u8; 32] {
        if let Some((ref s, r, key)) = cache.cached_salted {
            if r == rounds && s.as_slice() == salt {
                return key;
            }
        }
        let key = derive_vault_key_256_salted(&self.passphrase, &self.clinic_id, salt, rounds);
        cache.cached_salted = Some((salt.to_vec(), rounds, key));
        key
    }

    fn get_legacy_key(&self, cache: &mut VaultKeyCache) -> [u8; 32] {
        if let Some(key) = cache.cached_legacy {
            return key;
        }
        let key = derive_vault_key_256(&self.passphrase, &self.clinic_id);
        cache.cached_legacy = Some(key);
        key
    }

    fn save_payload_locked(&self, cache: &mut VaultKeyCache, payload: &VaultPayload) -> Result<(), String> {
        let mut normalized = payload.clone();
        if normalized.clinic_id.is_empty() {
            normalized.clinic_id = self.clinic_id.clone();
        } else if normalized.clinic_id != self.clinic_id {
            return Err("payload clinic_id does not match opened vault clinic_id".to_string());
        }

        // Reuse this vault's per-vault salt if already derived/loaded, else generate a fresh 256-bit OsRng salt
        let (salt, rounds) = match &cache.cached_salted {
            Some((existing_salt, existing_rounds, _)) if existing_salt.len() >= 16 => {
                (existing_salt.clone(), *existing_rounds)
            }
            _ => {
                let mut fresh_salt = vec![0u8; 32];
                rand::rngs::OsRng.fill_bytes(&mut fresh_salt);
                (fresh_salt, VAULT_KDF_ROUNDS)
            }
        };
        let key = self.get_salted_key(cache, &salt, rounds);
        let aad = build_vault_aad(&self.clinic_id, VAULT_ENVELOPE_VERSION, &salt, rounds);

        let plaintext = serde_json::to_vec(&normalized).map_err(|e| format!("serialize error: {e}"))?;
        let cipher = Aes256Gcm::new_from_slice(&key).map_err(|_| "invalid AES-256 key".to_string())?;
        let mut nonce_bytes = [0u8; 12];
        rand::rngs::OsRng.fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);
        let ciphertext = cipher
            .encrypt(
                nonce,
                Payload {
                    msg: plaintext.as_ref(),
                    aad: aad.as_slice(),
                },
            )
            .map_err(|_| "AES-256-GCM encryption failed".to_string())?;

        let env = EncryptedVaultEnvelope {
            version: VAULT_ENVELOPE_VERSION,
            algorithm: VAULT_ALGORITHM_AES_256_GCM.to_string(),
            salt_b64: Some(B64.encode(&salt)),
            kdf_rounds: Some(rounds),
            nonce_b64: B64.encode(nonce_bytes),
            ciphertext_b64: B64.encode(ciphertext),
        };
        if let Some(parent) = self.file_path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent).map_err(|e| format!("create dir error: {e}"))?;
            }
        }
        let encoded = serde_json::to_string_pretty(&env).map_err(|e| format!("envelope error: {e}"))?;

        // Atomic write: unique sibling .tmp -> write_all -> sync_all -> rename
        let seq = TEMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
        let file_name = self
            .file_path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("vault.enc.json");
        let tmp_name = format!(".{file_name}.{}.{seq}.tmp", std::process::id());
        let tmp_path = self.file_path.with_file_name(tmp_name);

        let write_result = (|| -> Result<(), String> {
            let mut file = File::create(&tmp_path).map_err(|e| format!("temp create error: {e}"))?;
            file.write_all(encoded.as_bytes())
                .map_err(|e| format!("temp write error: {e}"))?;
            file.sync_all().map_err(|e| format!("temp sync error: {e}"))?;
            drop(file);
            fs::rename(&tmp_path, &self.file_path)
                .map_err(|e| format!("atomic rename error: {e}"))
        })();
        if write_result.is_err() {
            let _ = fs::remove_file(&tmp_path);
        }
        write_result
    }

    fn load_payload_locked(&self, cache: &mut VaultKeyCache) -> Result<VaultPayload, String> {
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
        if env.algorithm != VAULT_ALGORITHM_AES_256_GCM {
            return Err(format!("unsupported vault algorithm: {}", env.algorithm));
        }

        let nonce_vec = B64
            .decode(&env.nonce_b64)
            .map_err(|_| "invalid nonce base64".to_string())?;
        if nonce_vec.len() != 12 {
            return Err("invalid AES-GCM nonce length".to_string());
        }
        let ct = B64
            .decode(&env.ciphertext_b64)
            .map_err(|_| "invalid ciphertext base64".to_string())?;

        let plaintext = match env.version {
            VAULT_ENVELOPE_VERSION => {
                let salt_b64 = env
                    .salt_b64
                    .as_deref()
                    .ok_or_else(|| "missing v5 vault salt".to_string())?;
                let salt = B64
                    .decode(salt_b64)
                    .map_err(|_| "invalid vault salt base64".to_string())?;
                if salt.len() < 16 {
                    return Err("vault salt too short".to_string());
                }
                let rounds = env.kdf_rounds.unwrap_or(0);
                if !(VAULT_MIN_KDF_ROUNDS..=VAULT_MAX_KDF_ROUNDS).contains(&rounds) {
                    return Err(format!("invalid vault KDF rounds: {rounds}"));
                }
                let key = self.get_salted_key(cache, &salt, rounds);
                let aad = build_vault_aad(&self.clinic_id, env.version, &salt, rounds);
                let cipher =
                    Aes256Gcm::new_from_slice(&key).map_err(|_| "invalid AES-256 key".to_string())?;
                cipher
                    .decrypt(
                        Nonce::from_slice(&nonce_vec),
                        Payload {
                            msg: ct.as_ref(),
                            aad: aad.as_slice(),
                        },
                    )
                    .map_err(|_| {
                        "AES-256-GCM authentication failed (wrong key, clinic mismatch, or tampered vault)"
                            .to_string()
                    })?
            }
            // Backward-compatible migration load for legacy v1 and v4 unsalted envelopes
            1 | 4 => {
                let key = self.get_legacy_key(cache);
                let cipher =
                    Aes256Gcm::new_from_slice(&key).map_err(|_| "invalid AES-256 key".to_string())?;
                cipher
                    .decrypt(Nonce::from_slice(&nonce_vec), ct.as_ref())
                    .map_err(|_| {
                        "AES-256-GCM authentication failed (wrong key or tampered vault)".to_string()
                    })?
            }
            other => {
                return Err(format!("unsupported vault envelope version: {other}"));
            }
        };

        let payload: VaultPayload =
            serde_json::from_slice(&plaintext).map_err(|e| format!("payload parse error: {e}"))?;
        if !payload.clinic_id.is_empty() && payload.clinic_id != self.clinic_id {
            return Err("vault clinic_id mismatch".to_string());
        }
        Ok(payload)
    }

    pub fn save_payload(&self, payload: &VaultPayload) -> Result<(), String> {
        let _proc_guard = VAULT_PROCESS_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut cache = self
            .io_lock
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        self.save_payload_locked(&mut cache, payload)
    }

    pub fn load_payload(&self) -> Result<VaultPayload, String> {
        let _proc_guard = VAULT_PROCESS_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut cache = self
            .io_lock
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        self.load_payload_locked(&mut cache)
    }

    pub fn upsert_profile(&self, profile: OfflineBiometricProfile) -> Result<usize, String> {
        let _proc_guard = VAULT_PROCESS_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut cache = self
            .io_lock
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut payload = self.load_payload_locked(&mut cache)?;
        payload.profiles.retain(|p| p.patient_id != profile.patient_id);
        payload.profiles.push(profile);
        let total = payload.profiles.len();
        self.save_payload_locked(&mut cache, &payload)?;
        Ok(total)
    }

    pub fn enqueue_session(&self, session: OfflinePendingSession) -> Result<usize, String> {
        let _proc_guard = VAULT_PROCESS_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut cache = self
            .io_lock
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut payload = self.load_payload_locked(&mut cache)?;
        payload.pending_sessions.push(session);
        let count = payload.pending_sessions.len();
        self.save_payload_locked(&mut cache, &payload)?;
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

    #[test]
    fn vault_validates_aad_version_algorithm_migrates_legacy_v1_and_serializes_concurrent_writes() {
        let path = temp_vault_path("v5_hardening");
        let _ = fs::remove_file(&path);

        // 1. Write a legacy v1 envelope without salt/AAD and verify backward-compatible load + v5 upgrade
        let legacy_payload = VaultPayload {
            clinic_id: "CLINIC-TH-02".into(),
            profiles: vec![],
            pending_sessions: vec![OfflinePendingSession {
                session_id: "sess-legacy-1".into(),
                patient_id: "pat-legacy-1".into(),
                exercise_code: "ELDERLY_SH_FLEX".into(),
                completed_reps: 8,
                max_rom_deg: 168.0,
                recorded_at: "2026-11-30T01:00:00Z".into(),
            }],
        };
        let legacy_key = derive_vault_key_256("LegacyPass#2026", "CLINIC-TH-02");
        let legacy_cipher = Aes256Gcm::new_from_slice(&legacy_key).unwrap();
        let legacy_nonce = [7u8; 12];
        let legacy_ct = legacy_cipher
            .encrypt(
                Nonce::from_slice(&legacy_nonce),
                serde_json::to_vec(&legacy_payload).unwrap().as_ref(),
            )
            .unwrap();
        let legacy_env = EncryptedVaultEnvelope {
            version: 1,
            algorithm: VAULT_ALGORITHM_AES_256_GCM.to_string(),
            salt_b64: None,
            kdf_rounds: None,
            nonce_b64: B64.encode(legacy_nonce),
            ciphertext_b64: B64.encode(legacy_ct),
        };
        fs::write(&path, serde_json::to_string(&legacy_env).unwrap()).unwrap();

        let vault = std::sync::Arc::new(EncryptedClinicVault::open(
            &path,
            "LegacyPass#2026",
            "CLINIC-TH-02",
        ));
        let loaded = vault.load_payload().expect("legacy v1 envelope must load cleanly");
        assert_eq!(loaded.pending_sessions.len(), 1);
        assert_eq!(loaded.pending_sessions[0].session_id, "sess-legacy-1");

        // 2. Concurrent enqueue_session calls upgrade atomically to v5 and lose zero entries
        let mut handles = Vec::new();
        for idx in 0..4 {
            let v = std::sync::Arc::clone(&vault);
            handles.push(std::thread::spawn(move || {
                v.enqueue_session(OfflinePendingSession {
                    session_id: format!("sess-conc-{idx}"),
                    patient_id: format!("pat-{idx}"),
                    exercise_code: "ELDERLY_SH_ABD".into(),
                    completed_reps: 10,
                    max_rom_deg: 175.0,
                    recorded_at: "2026-12-01T00:00:00Z".into(),
                })
                .expect("concurrent enqueue")
            }));
        }
        for h in handles {
            h.join().unwrap();
        }
        let after = vault.load_payload().expect("reload after concurrent writes");
        assert_eq!(after.pending_sessions.len(), 5, "all 1 legacy + 4 concurrent sessions preserved");

        let raw_v5 = fs::read_to_string(&path).unwrap();
        let env_v5: EncryptedVaultEnvelope = serde_json::from_str(&raw_v5).unwrap();
        assert_eq!(env_v5.version, VAULT_ENVELOPE_VERSION);
        assert!(env_v5.salt_b64.is_some());
        assert_eq!(env_v5.kdf_rounds, Some(VAULT_KDF_ROUNDS));

        // 3. Cross-clinic AAD mismatch fails authentication
        let other_clinic = EncryptedClinicVault::open(&path, "LegacyPass#2026", "CLINIC-TH-99");
        assert!(other_clinic.load_payload().is_err());

        // 4. Unsupported algorithm / version rejected before decryption
        let mut bad_alg = env_v5.clone();
        bad_alg.algorithm = "AES-128-CBC".to_string();
        fs::write(&path, serde_json::to_string(&bad_alg).unwrap()).unwrap();
        assert!(vault.load_payload().is_err());

        let mut bad_ver = env_v5;
        bad_ver.version = 99;
        fs::write(&path, serde_json::to_string(&bad_ver).unwrap()).unwrap();
        assert!(vault.load_payload().is_err());

        let _ = fs::remove_file(&path);
    }
}

