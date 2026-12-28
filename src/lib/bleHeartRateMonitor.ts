/**
 * Web Bluetooth Low Energy (BLE) Heart Rate Strap Manager — Powered by Rust SIMD128 WASM
 *
 * Connects directly from Chrome / Edge to standard BLE Heart Rate straps, armbands, chest straps,
 * and broadcasting smartwatches (GATT Heart Rate Service 0x180D / Characteristic 0x2A37),
 * reads Battery Level (0x180F / 0x2A19) and Device Info (0x180A), and pipes raw binary GATT
 * notifications straight into the compiled Rust WASM cardiac telemetry & HRV engine.
 */

import {
  initRustClinicalWasm,
  RustCardiacTelemetryHandle,
  type RustCardiacTelemetryReading,
} from './rustClinicalWasm';

export const BLE_HEART_RATE_SERVICE_UUID = 0x180d;
export const BLE_HEART_RATE_MEASUREMENT_UUID = 0x2a37;
export const BLE_BATTERY_SERVICE_UUID = 0x180f;
export const BLE_BATTERY_LEVEL_UUID = 0x2a19;
export const BLE_DEVICE_INFO_SERVICE_UUID = 0x180a;
export const BLE_MANUFACTURER_NAME_UUID = 0x2a29;

export type BleHeartRateConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'simulating'
  | 'unsupported'
  | 'error';

export type CardiacSimulationPreset = 'unworn' | 'normal' | 'therapeutic' | 'overexertion';

export interface CardiacStrapGateStatus {
  /** True ONLY when arm strap is connected AND worn on skin with live physiological BPM */
  isActive: boolean;
  phase: 'DISCONNECTED' | 'WAIT_SKIN_CONTACT' | 'ACTIVE';
  /** 0..100 fill level for the left vertical pulse tube (strictly 0 when disconnected or unworn) */
  tubeFillPct: number;
  statusLabelTh: string;
  promptTh: string | null;
}

/**
 * Evaluates whether the Bluetooth arm-strap pulse meter is allowed to operate.
 * Strictly requires BOTH an active BLE link AND verified skin contact / valid BPM
 * so the pulse tube stays completely inactive (0%, flatline) until the strap is worn.
 */
export function evaluateCardiacArmStrapActive(
  state: BleCardiacMonitorState,
): CardiacStrapGateStatus {
  const linkOpen =
    state.status === 'connected' ||
    state.status === 'simulating';

  if (!linkOpen) {
    return {
      isActive: false,
      phase: 'DISCONNECTED',
      tubeFillPct: 0,
      statusLabelTh:
        state.status === 'connecting'
          ? 'กำลังเชื่อม...'
          : state.status === 'reconnecting'
            ? 'กำลังเชื่อมใหม่'
            : 'ยังไม่เชื่อม',
      promptTh: 'สวมและเชื่อมสายรัดแขนก่อนเริ่มทำงาน',
    };
  }

  const r = state.reading;
  const noContact =
    !r ||
    r.sensorContact === 'NO_CONTACT' ||
    r.safetyAlert === 'LOOSE_STRAP' ||
    r.sampleCount <= 0 ||
    r.filteredBpm < 28;

  if (noContact) {
    return {
      isActive: false,
      phase: 'WAIT_SKIN_CONTACT',
      tubeFillPct: 0,
      statusLabelTh: 'กรุณาสวมที่แขน',
      promptTh: 'ตรวจไม่พบการสัมผัสผิว กรุณาสวมสายรัดให้แนบแขนก่อน',
    };
  }

  const fill = Math.max(6, Math.min(100, Math.round(((r.filteredBpm - 40) / 125) * 100)));
  return {
    isActive: true,
    phase: 'ACTIVE',
    tubeFillPct: fill,
    statusLabelTh: r.zoneLabelTh,
    promptTh: null,
  };
}

export interface BleCardiacMonitorState {
  status: BleHeartRateConnectionStatus;
  deviceName: string | null;
  manufacturer: string | null;
  batteryPct: number | null;
  lastPacketAtMs: number | null;
  errorMessageTh: string | null;
  simulationPreset: CardiacSimulationPreset | null;
  reading: RustCardiacTelemetryReading | null;
  historyBpm: number[];
  rustWasmReady: boolean;
}

// Minimal Web Bluetooth structural interfaces so TypeScript compiles cleanly without extra @types
interface WebBleCharacteristicLike extends EventTarget {
  value?: DataView | null;
  startNotifications(): Promise<WebBleCharacteristicLike>;
  stopNotifications(): Promise<WebBleCharacteristicLike>;
  readValue(): Promise<DataView>;
}

interface WebBleServiceLike {
  getCharacteristic(uuid: number | string): Promise<WebBleCharacteristicLike>;
}

interface WebBleGattServerLike {
  connected: boolean;
  connect(): Promise<WebBleGattServerLike>;
  disconnect(): void;
  getPrimaryService(uuid: number | string): Promise<WebBleServiceLike>;
}

interface WebBleDeviceLike extends EventTarget {
  id: string;
  name?: string;
  gatt?: WebBleGattServerLike;
}

interface WebBluetoothApiLike {
  requestDevice(options: {
    filters?: Array<{ services?: Array<number | string>; namePrefix?: string }>;
    acceptAllDevices?: boolean;
    optionalServices?: Array<number | string>;
  }): Promise<WebBleDeviceLike>;
  getAvailability?(): Promise<boolean>;
}

function getWebBluetoothApi(): WebBluetoothApiLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & { bluetooth?: WebBluetoothApiLike };
  return nav.bluetooth && typeof nav.bluetooth.requestDevice === 'function'
    ? nav.bluetooth
    : null;
}

export function isWebBluetoothSupported(): boolean {
  return getWebBluetoothApi() !== null;
}

/**
 * Builds an authentic Bluetooth SIG 0x2A37 Heart Rate Measurement binary packet
 * (flags + 8-bit/16-bit BPM + sensor contact + 1/1024s R-R interval) so clinical simulation
 * exercises the exact same Rust WASM binary BLE decoder as live hardware straps.
 */
export function buildBleHrmTestPacket(
  bpm: number,
  rrMs: number,
  contactDetected = true,
): Uint8Array {
  const safeBpm = Math.max(30, Math.min(220, Math.round(bpm)));
  const use16Bit = safeBpm > 255;
  const contactBits = contactDetected ? 0x06 : 0x04; // bits 1-2: 11=good contact, 10=loose
  const hasRrBit = rrMs >= 240 && rrMs <= 2400 ? 0x10 : 0x00;
  const flags = (use16Bit ? 0x01 : 0x00) | contactBits | hasRrBit;
  const rr1024 = Math.round((rrMs * 1024) / 1000);

  const bytes: number[] = [flags];
  if (use16Bit) {
    bytes.push(safeBpm & 0xff, (safeBpm >> 8) & 0xff);
  } else {
    bytes.push(safeBpm & 0xff);
  }
  if (hasRrBit) {
    bytes.push(rr1024 & 0xff, (rr1024 >> 8) & 0xff);
  }
  return new Uint8Array(bytes);
}

type StateListener = (state: BleCardiacMonitorState) => void;

export class BleHeartRateMonitorController {
  private readonly rustHandle: RustCardiacTelemetryHandle;
  private readonly listeners = new Set<StateListener>();

  private device: WebBleDeviceLike | null = null;
  private hrChar: WebBleCharacteristicLike | null = null;
  private batChar: WebBleCharacteristicLike | null = null;
  private manualDisconnect = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private staleWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
  private simTimer: ReturnType<typeof setInterval> | null = null;
  private simPhase = 0;

  private state: BleCardiacMonitorState;

  constructor(options?: {
    patientAgeYears?: number;
    restingBpm?: number;
    customMaxSafeBpm?: number;
  }) {
    this.rustHandle = new RustCardiacTelemetryHandle(options);
    this.state = {
      status: isWebBluetoothSupported() ? 'disconnected' : 'unsupported',
      deviceName: null,
      manufacturer: null,
      batteryPct: null,
      lastPacketAtMs: null,
      errorMessageTh: null,
      simulationPreset: null,
      reading: null,
      historyBpm: [],
      rustWasmReady: this.rustHandle.isAcceleratedByRustWasm(),
    };
    void initRustClinicalWasm().then((ok) => {
      if (ok) {
        this.rustHandle.isAcceleratedByRustWasm();
        this.patchState({ rustWasmReady: true });
      }
    });
  }

  getState(): BleCardiacMonitorState {
    return this.state;
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const fn of this.listeners) {
      try {
        fn(this.state);
      } catch {
        // Ignore subscriber error
      }
    }
  }

  private patchState(patch: Partial<BleCardiacMonitorState>): void {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  setPatientProfile(ageYears: number, restingBpm = 68, customMaxSafeBpm = 0): void {
    this.rustHandle.setProfile(ageYears, restingBpm, customMaxSafeBpm);
  }

  resetSessionStats(): void {
    this.rustHandle.reset();
    this.patchState({
      reading: null,
      historyBpm: [],
      lastPacketAtMs: null,
    });
  }

  synthesizeEcgStrip(nowSec: number, windowSec = 2.6, sampleCount = 180): Float32Array {
    return this.rustHandle.synthesizeEcgStrip(nowSec, windowSec, sampleCount);
  }

  private readonly handleHrValueChanged = (event: Event): void => {
    const target = event.target as WebBleCharacteristicLike | null;
    const dv = target?.value;
    if (!dv || dv.byteLength < 2) return;
    const rawBytes = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
    this.ingestRawBlePacket(rawBytes, Date.now());
  };

  private readonly handleBatteryChanged = (event: Event): void => {
    const target = event.target as WebBleCharacteristicLike | null;
    const dv = target?.value;
    if (!dv || dv.byteLength < 1) return;
    this.patchState({ batteryPct: Math.min(100, Math.max(0, dv.getUint8(0))) });
  };

  private readonly handleGattDisconnected = (): void => {
    if (this.manualDisconnect || !this.device) {
      return;
    }
    if (this.reconnectAttempts < 3) {
      this.reconnectAttempts += 1;
      const delayMs = this.reconnectAttempts === 1 ? 1000 : this.reconnectAttempts === 2 ? 2200 : 3800;
      this.patchState({
        status: 'reconnecting',
        errorMessageTh: `สัญญาณ Bluetooth ขาดช่วง กำลังเชื่อมต่อใหม่อัตโนมัติ (ครั้งที่ ${this.reconnectAttempts}/3)...`,
      });
      this.clearReconnectTimer();
      this.reconnectTimer = setTimeout(() => {
        void this.attachToDevice(this.device!);
      }, delayMs);
    } else {
      this.patchState({
        status: 'disconnected',
        errorMessageTh: 'สายรัดข้อมือตัดการเชื่อมต่อ กรุณากดเชื่อมต่อใหม่อีกครั้ง',
      });
    }
  };

  ingestRawBlePacket(bytes: Uint8Array, timestampMs = Date.now()): RustCardiacTelemetryReading | null {
    const reading = this.rustHandle.ingestBlePacket(bytes, timestampMs);
    if (!reading) return null;
    const histArr = Array.from(this.rustHandle.getHistory(96));
    this.armStaleSignalWatchdog();
    this.patchState({
      reading,
      historyBpm: histArr,
      lastPacketAtMs: timestampMs,
      rustWasmReady: reading.acceleratedByRustWasm,
      errorMessageTh: null,
    });
    return reading;
  }

  /**
   * If a physical BLE strap stops broadcasting packets for > 5 seconds (e.g. removed from arm
   * on models that omit the NO_CONTACT flag), clear active reading so stale numbers never freeze.
   */
  private armStaleSignalWatchdog(): void {
    this.clearStaleWatchdog();
    if (this.state.status !== 'connected') return;
    this.staleWatchdogTimer = setTimeout(() => {
      if (this.state.status !== 'connected') return;
      const lastMs = this.state.lastPacketAtMs ?? 0;
      if (Date.now() - lastMs >= 4800) {
        const unworn = this.rustHandle.ingestBpmSample(0, {
          contactCode: 1,
          timestampMs: Date.now(),
        });
        if (unworn) {
          this.patchState({ reading: unworn });
        }
      }
    }, 5000);
  }

  private clearStaleWatchdog(): void {
    if (this.staleWatchdogTimer) {
      clearTimeout(this.staleWatchdogTimer);
      this.staleWatchdogTimer = null;
    }
  }

  async connect(options?: { scanAllBleDevices?: boolean }): Promise<boolean> {
    const bt = getWebBluetoothApi();
    if (!bt) {
      this.patchState({
        status: 'unsupported',
        errorMessageTh:
          'เบราว์เซอร์นี้ยังไม่รองรับ Web Bluetooth กรุณาเปิดผ่าน Chrome หรือ Edge เวอร์ชันล่าสุดบน localhost / HTTPS',
      });
      return false;
    }

    this.stopSimulation();
    this.manualDisconnect = false;
    this.reconnectAttempts = 0;
    this.clearReconnectTimer();

    await initRustClinicalWasm();
    this.patchState({
      status: 'connecting',
      errorMessageTh: null,
      rustWasmReady: this.rustHandle.isAcceleratedByRustWasm(),
    });

    try {
      const device = options?.scanAllBleDevices
        ? await bt.requestDevice({
            acceptAllDevices: true,
            optionalServices: [
              BLE_HEART_RATE_SERVICE_UUID,
              BLE_BATTERY_SERVICE_UUID,
              BLE_DEVICE_INFO_SERVICE_UUID,
            ],
          })
        : await bt.requestDevice({
            filters: [{ services: [BLE_HEART_RATE_SERVICE_UUID] }],
            optionalServices: [
              BLE_BATTERY_SERVICE_UUID,
              BLE_DEVICE_INFO_SERVICE_UUID,
            ],
          });

      if (this.device && this.device !== device) {
        this.device.removeEventListener('gattserverdisconnected', this.handleGattDisconnected);
        try {
          this.device.gatt?.disconnect();
        } catch {
          // Ignore prior device cleanup error
        }
      }

      this.device = device;
      this.device.addEventListener('gattserverdisconnected', this.handleGattDisconnected);
      this.rustHandle.reset();
      return await this.attachToDevice(device);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isCancelled = /cancel|abort|NotFoundError/i.test(msg);
      this.patchState({
        status: 'disconnected',
        errorMessageTh: isCancelled
          ? null
          : `เชื่อมต่อสายรัดไม่สำเร็จ: ${msg}`,
      });
      return false;
    }
  }

  private async attachToDevice(device: WebBleDeviceLike): Promise<boolean> {
    try {
      if (!device.gatt) {
        throw new Error('อุปกรณ์นี้ไม่รองรับ GATT Server');
      }
      const server = await device.gatt.connect();
      const hrService = await server.getPrimaryService(BLE_HEART_RATE_SERVICE_UUID);
      const hrChar = await hrService.getCharacteristic(BLE_HEART_RATE_MEASUREMENT_UUID);

      if (this.hrChar) {
        this.hrChar.removeEventListener('characteristicvaluechanged', this.handleHrValueChanged);
      }
      this.hrChar = hrChar;
      this.hrChar.addEventListener('characteristicvaluechanged', this.handleHrValueChanged);
      await this.hrChar.startNotifications();

      // Optional: Battery Level (0x180F / 0x2A19)
      let batteryPct: number | null = this.state.batteryPct;
      try {
        const batService = await server.getPrimaryService(BLE_BATTERY_SERVICE_UUID);
        const batChar = await batService.getCharacteristic(BLE_BATTERY_LEVEL_UUID);
        const dv = await batChar.readValue();
        if (dv.byteLength >= 1) {
          batteryPct = Math.min(100, Math.max(0, dv.getUint8(0)));
        }
        this.batChar = batChar;
        this.batChar.addEventListener('characteristicvaluechanged', this.handleBatteryChanged);
        await this.batChar.startNotifications().catch(() => {});
      } catch {
        // Many affordable straps omit Battery Service — safe to ignore
      }

      // Optional: Manufacturer Name (0x180A / 0x2A29)
      let manufacturer: string | null = this.state.manufacturer;
      try {
        const infoService = await server.getPrimaryService(BLE_DEVICE_INFO_SERVICE_UUID);
        const mfgChar = await infoService.getCharacteristic(BLE_MANUFACTURER_NAME_UUID);
        const dv = await mfgChar.readValue();
        if (typeof TextDecoder !== 'undefined' && dv.byteLength > 0) {
          manufacturer = new TextDecoder().decode(dv).replace(/\0/g, '').trim() || null;
        }
      } catch {
        // Optional service
      }

      this.reconnectAttempts = 0;
      this.patchState({
        status: 'connected',
        deviceName: device.name?.trim() || 'สายรัดวัดชีพจร BLE',
        manufacturer,
        batteryPct,
        simulationPreset: null,
        errorMessageTh: null,
        rustWasmReady: this.rustHandle.isAcceleratedByRustWasm(),
      });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const friendly = /No Services matching|0x180d|heart_rate/i.test(msg)
        ? 'อุปกรณ์นี้ไม่ส่งสัญญาณ Heart Rate Service (0x180D) มาตรฐาน — กรุณาเปิดโหมด Broadcast Heart Rate บนสายรัด/นาฬิกา'
        : `ไม่สามารถอ่านค่าชีพจรจากอุปกรณ์ได้: ${msg}`;
      this.patchState({
        status: 'error',
        errorMessageTh: friendly,
      });
      return false;
    }
  }

  /**
   * Clinical test simulator that feeds genuine binary 0x2A37 BLE packets straight into Rust WASM,
   * letting clinicians verify ECG, HRV, zones, and safety alerts even before strapping hardware on.
   */
  startSimulation(preset: CardiacSimulationPreset = 'therapeutic'): void {
    this.disconnectHardwareOnly();
    this.stopSimulationTimer();
    this.simPhase = 0;
    this.rustHandle.reset();

    this.patchState({
      status: 'simulating',
      deviceName:
        preset === 'unworn'
          ? 'จำลอง BLE (ยังไม่สวมบนแขน)'
          : preset === 'overexertion'
            ? 'จำลอง BLE (ชีพจรสูงเตือนพัก)'
            : preset === 'normal'
              ? 'จำลอง BLE (โซนพักผ่อนปกติ)'
              : 'จำลอง BLE (โซนกายภาพเหมาะสม)',
      manufacturer: 'Dr.Tech.Care Rust SIMD128 Simulator',
      batteryPct: 96,
      simulationPreset: preset,
      errorMessageTh: null,
      rustWasmReady: this.rustHandle.isAcceleratedByRustWasm(),
    });

    const pushSimBeat = () => {
      this.simPhase += 1;
      if (preset === 'unworn') {
        // Send genuine BLE 0x2A37 packet with NO_CONTACT (flags=0x04) & BPM=0 -> pulse tube stays LOCKED!
        const unwornPkt = new Uint8Array([0x04, 0]);
        this.ingestRawBlePacket(unwornPkt, Date.now());
        return;
      }
      const baseBpm = preset === 'normal' ? 74 : preset === 'therapeutic' ? 104 : 144;
      const drift =
        Math.sin(this.simPhase * 0.42) * (preset === 'overexertion' ? 3.5 : 2.8) +
        Math.cos(this.simPhase * 0.19) * 1.6;
      const bpm = baseBpm + drift;
      // Physiological respiratory sinus arrhythmia R-R modulation
      const baseRr = 60_000 / Math.max(40, bpm);
      const hrvAmp = preset === 'normal' ? 38 : preset === 'therapeutic' ? 24 : 11;
      const rrMs = baseRr + Math.sin(this.simPhase * 1.35) * hrvAmp;
      const pkt = buildBleHrmTestPacket(bpm, rrMs, true);
      this.ingestRawBlePacket(pkt, Date.now());
    };

    pushSimBeat();
    this.simTimer = setInterval(pushSimBeat, 900);
  }

  stopSimulation(): void {
    this.stopSimulationTimer();
    if (this.state.status === 'simulating') {
      this.patchState({
        status: isWebBluetoothSupported() ? 'disconnected' : 'unsupported',
        deviceName: null,
        manufacturer: null,
        batteryPct: null,
        simulationPreset: null,
      });
    }
  }

  private stopSimulationTimer(): void {
    if (this.simTimer) {
      clearInterval(this.simTimer);
      this.simTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private disconnectHardwareOnly(): void {
    this.manualDisconnect = true;
    this.clearReconnectTimer();
    this.clearStaleWatchdog();
    if (this.hrChar) {
      this.hrChar.removeEventListener('characteristicvaluechanged', this.handleHrValueChanged);
      void this.hrChar.stopNotifications().catch(() => {});
      this.hrChar = null;
    }
    if (this.batChar) {
      this.batChar.removeEventListener('characteristicvaluechanged', this.handleBatteryChanged);
      void this.batChar.stopNotifications().catch(() => {});
      this.batChar = null;
    }
    if (this.device) {
      this.device.removeEventListener('gattserverdisconnected', this.handleGattDisconnected);
      try {
        if (this.device.gatt?.connected) {
          this.device.gatt.disconnect();
        }
      } catch {
        // Ignore
      }
      this.device = null;
    }
  }

  disconnect(): void {
    this.stopSimulationTimer();
    this.disconnectHardwareOnly();
    this.patchState({
      status: isWebBluetoothSupported() ? 'disconnected' : 'unsupported',
      deviceName: null,
      manufacturer: null,
      batteryPct: null,
      simulationPreset: null,
      errorMessageTh: null,
    });
  }

  dispose(): void {
    this.disconnect();
    this.rustHandle.dispose();
    this.listeners.clear();
  }
}
