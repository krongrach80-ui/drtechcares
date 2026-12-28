import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  RustCardiacTelemetryHandle,
  getRustCardiacEngineVersion,
  getRustClinicalWasmVersion,
  initRustClinicalWasmFromBytes,
  isRustClinicalWasmReady,
  wasmDecodeBleHeartRatePacket,
} from '../lib/rustClinicalWasm';
import {
  BleHeartRateMonitorController,
  buildBleHrmTestPacket,
  evaluateCardiacArmStrapActive,
} from '../lib/bleHeartRateMonitor';
import {
  BluetoothCardiacControlModal,
  BluetoothCardiacHeaderPill,
  BluetoothCardiacLiveHud,
} from '../components/BluetoothCardiacMonitor';

const EMOJI_RE = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;

describe('Rust SIMD128 Web Bluetooth Cardiac Telemetry & Lead-II ECG Engine', () => {
  beforeAll(async () => {
    const clinicalBytes = fs.readFileSync(
      path.resolve(process.cwd(), 'public', 'wasm', 'drtech_clinical_wasm.wasm'),
    );
    expect(await initRustClinicalWasmFromBytes(clinicalBytes)).toBe(true);
  });

  it('exposes cardiac_engine_version v200 while preserving clinical_engine_version v100', () => {
    expect(isRustClinicalWasmReady()).toBe(true);
    expect(getRustClinicalWasmVersion()).toBe(100);
    expect(getRustCardiacEngineVersion()).toBe(200);
  });

  it('decodes raw Bluetooth SIG 0x2A37 packets (8-bit, 16-bit, contact, energy, RR intervals) in pure Rust WASM', () => {
    // 8-bit BPM=78, good contact (0x06), energy=145 kJ (0x08), 2 RR intervals (0x10) => flags 0x1E
    const rr1 = 819; // ~799.8 ms
    const rr2 = 860; // ~839.8 ms
    const pkt8 = new Uint8Array([
      0x1e,
      78,
      145,
      0,
      rr1 & 0xff,
      rr1 >> 8,
      rr2 & 0xff,
      rr2 >> 8,
    ]);
    const dec = wasmDecodeBleHeartRatePacket(pkt8)!;
    expect(dec).not.toBeNull();
    expect(dec.acceleratedByRustWasm).toBe(true);
    expect(dec.bpm).toBe(78);
    expect(dec.sensorContact).toBe('GOOD_CONTACT');
    expect(dec.energyExpendedKj).toBe(145);
    expect(dec.rrIntervalsMs).toHaveLength(2);
    expect(dec.rrIntervalsMs[0]).toBeCloseTo(799.8, 0);
    expect(dec.rrIntervalsMs[1]).toBeCloseTo(839.8, 0);

    // 16-bit BPM=148 with loose strap (0x04) => flags 0x05
    const pkt16 = new Uint8Array([0x05, 148, 0]);
    const dec16 = wasmDecodeBleHeartRatePacket(pkt16)!;
    expect(dec16.bpm).toBe(148);
    expect(dec16.sensorContact).toBe('NO_CONTACT');
    expect(dec16.energyExpendedKj).toBeNull();
    expect(dec16.rrIntervalsMs).toHaveLength(0);

    // Truncated 16-bit packet safely returns null
    expect(wasmDecodeBleHeartRatePacket(new Uint8Array([0x01, 90]))).toBeNull();
  });

  it('computes HRV (RMSSD/SDNN/pNN50), Tanaka/Karvonen elderly safety zones, alerts, and Lead-II P-QRS-T ECG in Rust WASM', () => {
    const handle = new RustCardiacTelemetryHandle({
      patientAgeYears: 70,
      restingBpm: 68,
      customMaxSafeBpm: 0,
    });
    try {
      expect(handle.isAcceleratedByRustWasm()).toBe(true);

      // Feed 6 therapeutic beats with alternating RR intervals (780ms <-> 845ms)
      const rrs = [780, 845, 775, 850, 785, 855];
      let latest = null;
      for (let i = 0; i < rrs.length; i += 1) {
        const pkt = buildBleHrmTestPacket(104, rrs[i], true);
        latest = handle.ingestBlePacket(pkt, 10_000 + i * 1000);
      }
      expect(latest).not.toBeNull();
      expect(latest!.acceleratedByRustWasm).toBe(true);
      expect(latest!.hrMaxTanaka).toBeCloseTo(159, 0);
      expect(latest!.safeCeilingBpm).toBeCloseTo(135, 0);
      expect(latest!.zone).toBe('THERAPEUTIC');
      expect(latest!.safetyAlert).toBe('OK');
      expect(latest!.rmssdMs).toBeGreaterThan(40);
      expect(latest!.sdnnMs).toBeGreaterThan(20);
      expect(latest!.pnn50Pct).toBeGreaterThanOrEqual(80);
      expect(latest!.signalQuality0To100).toBeGreaterThanOrEqual(85);

      // Feed sustained high heart rate (146 BPM > 135 ceiling) -> triggers OVEREXERTION_STOP alert
      for (let step = 0; step < 8; step += 1) {
        const pkt = buildBleHrmTestPacket(146, 411, true);
        latest = handle.ingestBlePacket(pkt, 20_000 + step * 1000);
      }
      expect(latest!.zone).toBe('OVEREXERTION');
      expect(latest!.safetyAlert).toBe('OVEREXERTION_STOP');
      expect(latest!.safetyAlertMessageTh).toContain('ชีพจรสูงเกินเกณฑ์ปลอดภัย');

      // Loose strap detection
      const loosePkt = buildBleHrmTestPacket(0, 0, false);
      const looseReading = handle.ingestBlePacket(loosePkt, 30_000)!;
      expect(looseReading.safetyAlert).toBe('LOOSE_STRAP');
      expect(looseReading.sensorContact).toBe('NO_CONTACT');

      // Restore valid beat & verify Lead-II P-QRS-T ECG synthesis
      handle.ingestBlePacket(buildBleHrmTestPacket(88, 682, true), 31_000);
      const ecg = handle.synthesizeEcgStrip(15.2, 2.6, 180);
      expect(ecg).toHaveLength(180);
      let maxV = -Infinity;
      let minV = Infinity;
      for (let i = 0; i < ecg.length; i += 1) {
        if (ecg[i] > maxV) maxV = ecg[i];
        if (ecg[i] < minV) minV = ecg[i];
      }
      expect(maxV).toBeGreaterThan(0.75);
      expect(minV).toBeLessThan(-0.15);

      // Zero-lag 1:1 real-time match check: every valid BPM change reflects on the VERY FIRST packet!
      const rtSteps = [72, 84, 96, 111, 89];
      for (let i = 0; i < rtSteps.length; i += 1) {
        const expected = rtSteps[i];
        const res = handle.ingestBlePacket(
          buildBleHrmTestPacket(expected, Math.round(60000 / expected), true),
          32_000 + i * 1000,
        )!;
        expect(res.rawBpm).toBe(expected);
        expect(res.filteredBpm).toBe(expected);
      }

      // Single isolated impossible glitch packet (+126 BPM in 1s) is suppressed without lagging real beats
      const glitchRes = handle.ingestBlePacket(
        buildBleHrmTestPacket(215, 279, true),
        37_000,
      )!;
      expect(glitchRes.filteredBpm).toBe(89);

      // History buffer populated
      const hist = handle.getHistory(32);
      expect(hist.length).toBeGreaterThanOrEqual(10);
    } finally {
      handle.dispose();
    }
  });

  it('keeps the left vertical pulse tube strictly inactive until arm strap is connected and worn, with zero emojis', () => {
    const ctrl = new BleHeartRateMonitorController({ patientAgeYears: 68 });
    try {
      // 1. Disconnected state: pulse tube is ALWAYS visible on the left side, strictly inactive (0%, flatline)
      const discState = {
        ...ctrl.getState(),
        status: 'disconnected' as const,
      };
      const discGate = evaluateCardiacArmStrapActive(discState);
      expect(discGate.isActive).toBe(false);
      expect(discGate.phase).toBe('DISCONNECTED');
      expect(discGate.tubeFillPct).toBe(0);

      const discHudHtml = renderToStaticMarkup(
        React.createElement(BluetoothCardiacLiveHud, {
          state: discState,
          controller: ctrl,
          onOpenModal: () => {},
        }),
      );
      expect(discHudHtml).toContain('data-testid="ble-cardiac-live-hud"');
      expect(discHudHtml).toContain('data-cardiac-active="false"');
      expect(discHudHtml).toContain('data-cardiac-phase="DISCONNECTED"');
      expect(discHudHtml).toContain('>--<');
      expect(discHudHtml).toContain('BPM');
      expect(discHudHtml).not.toContain('ble-vertical-pulse-tube');

      // 2. Connected but strap NOT worn on arm (NO_CONTACT): stays strictly inactive (`-- BPM`)
      ctrl.ingestRawBlePacket(new Uint8Array([0x04, 0]), 500);
      const unwornState = {
        ...ctrl.getState(),
        status: 'connected' as const,
        deviceName: 'Coospo HW807',
      };
      const unwornGate = evaluateCardiacArmStrapActive(unwornState);
      expect(unwornGate.isActive).toBe(false);
      expect(unwornGate.phase).toBe('WAIT_SKIN_CONTACT');
      expect(unwornGate.tubeFillPct).toBe(0);

      const unwornHudHtml = renderToStaticMarkup(
        React.createElement(BluetoothCardiacLiveHud, {
          state: unwornState,
          controller: ctrl,
          onOpenModal: () => {},
        }),
      );
      expect(unwornHudHtml).toContain('data-cardiac-active="false"');
      expect(unwornHudHtml).toContain('data-cardiac-phase="WAIT_SKIN_CONTACT"');
      expect(unwornHudHtml).toContain('>--<');

      // 3. Connected AND worn on arm (GOOD_CONTACT + live BPM): activates & displays live BPM number!
      ctrl.ingestRawBlePacket(buildBleHrmTestPacket(102, 588, true), 1500);
      const liveState = {
        ...ctrl.getState(),
        status: 'connected' as const,
        deviceName: 'Coospo HW807',
        batteryPct: 88,
      };
      const liveGate = evaluateCardiacArmStrapActive(liveState);
      expect(liveGate.isActive).toBe(true);
      expect(liveGate.phase).toBe('ACTIVE');
      expect(liveGate.tubeFillPct).toBeGreaterThan(40);

      const pillHtml = renderToStaticMarkup(
        React.createElement(BluetoothCardiacHeaderPill, {
          state: liveState,
          onClick: () => {},
        }),
      );
      expect(pillHtml).toContain('data-testid="ble-hr-header-btn"');
      expect(pillHtml).toContain('102 BPM');
      expect(pillHtml).toContain('88%');

      const hudHtml = renderToStaticMarkup(
        React.createElement(BluetoothCardiacLiveHud, {
          state: liveState,
          controller: ctrl,
          onOpenModal: () => {},
        }),
      );
      expect(hudHtml).toContain('data-testid="ble-cardiac-live-hud"');
      expect(hudHtml).toContain('data-cardiac-active="true"');
      expect(hudHtml).toContain('>102<');
      expect(hudHtml).toContain('BPM');

      const modalHtml = renderToStaticMarkup(
        React.createElement(BluetoothCardiacControlModal, {
          open: true,
          state: liveState,
          controller: ctrl,
          patientAgeYears: 68,
          customMaxSafeBpm: 0,
          onChangeAge: () => {},
          onChangeCustomMaxSafeBpm: () => {},
          onClose: () => {},
        }),
      );
      expect(modalHtml).toContain('data-testid="ble-cardiac-control-modal"');
      expect(modalHtml).toContain('data-testid="ble-connect-standard-btn"');
      expect(modalHtml).toContain('Rust SIMD128 Engine');

      for (const html of [discHudHtml, unwornHudHtml, pillHtml, hudHtml, modalHtml]) {
        expect(EMOJI_RE.test(html)).toBe(false);
      }

      const filesToAudit = [
        'src/lib/rustClinicalWasm.ts',
        'src/lib/bleHeartRateMonitor.ts',
        'src/components/BluetoothCardiacMonitor.tsx',
        'src/__tests__/rustBluetoothCardiac.test.ts',
      ];
      for (const rel of filesToAudit) {
        const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
        expect(EMOJI_RE.test(content), `Found emoji in ${rel}`).toBe(false);
      }
    } finally {
      ctrl.dispose();
    }
  });
});
