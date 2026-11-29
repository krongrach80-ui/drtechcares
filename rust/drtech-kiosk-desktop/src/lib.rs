//! Dr.Tech.Care Rust Tauri 2.0 Clinic Kiosk Shell & AES-256-GCM Offline Biometric Vault.

pub mod vault;

use serde::Serialize;
pub use vault::{
    derive_vault_key_256, EncryptedClinicVault, OfflineBiometricProfile, OfflinePendingSession,
    OfflineVerifyOutcome, VaultPayload,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KioskDesktopStatus {
    pub shell: &'static str,
    pub vault_algorithm: &'static str,
    pub edge_vision_url: &'static str,
    pub fullscreen_supported: bool,
}

pub fn desktop_status() -> KioskDesktopStatus {
    KioskDesktopStatus {
        shell: "drtech-tauri-2-rust-kiosk",
        vault_algorithm: "AES-256-GCM",
        edge_vision_url: "http://localhost:8000",
        fullscreen_supported: true,
    }
}

#[cfg(feature = "tauri-app")]
pub mod tauri_commands {
    use super::*;
    use std::path::PathBuf;

    fn default_vault_path() -> PathBuf {
        PathBuf::from("data/drtechcares-offline-vault.enc.json")
    }

    #[tauri::command]
    pub fn kiosk_get_status() -> KioskDesktopStatus {
        desktop_status()
    }

    #[tauri::command]
    pub fn vault_upsert_patient(
        passphrase: String,
        clinic_id: String,
        profile: OfflineBiometricProfile,
    ) -> Result<usize, String> {
        let v = EncryptedClinicVault::open(default_vault_path(), &passphrase, &clinic_id);
        v.upsert_profile(profile)
    }

    #[tauri::command]
    pub fn vault_verify_offline_face(
        passphrase: String,
        clinic_id: String,
        probe_vector: Vec<f32>,
        probe_skeletal_32d: Option<Vec<f32>>,
        threshold: f32,
    ) -> Result<OfflineVerifyOutcome, String> {
        let v = EncryptedClinicVault::open(default_vault_path(), &passphrase, &clinic_id);
        v.verify_offline_face(&probe_vector, probe_skeletal_32d.as_deref(), threshold)
    }

    #[tauri::command]
    pub fn vault_enqueue_session(
        passphrase: String,
        clinic_id: String,
        session: OfflinePendingSession,
    ) -> Result<usize, String> {
        let v = EncryptedClinicVault::open(default_vault_path(), &passphrase, &clinic_id);
        v.enqueue_session(session)
    }

    pub fn run_tauri_kiosk() {
        tauri::Builder::default()
            .invoke_handler(tauri::generate_handler![
                kiosk_get_status,
                vault_upsert_patient,
                vault_verify_offline_face,
                vault_enqueue_session
            ])
            .run(tauri::generate_context!())
            .expect("error running Dr.Tech.Care Tauri 2 Kiosk");
    }
}

