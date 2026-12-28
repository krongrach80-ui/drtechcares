import type { ClinicalLang } from '@drtechcares/clinical-i18n';
import {
  cancelAllKioskVoiceSpeech,
  readStoredKioskVoiceMuted,
} from '@drtechcares/kiosk-input';
import {
  buildTtsProxyUrl,
  sanitizeSpeechText,
  type VoiceCoachLanguage,
} from '../components/VoiceCoachBanner';

export type KioskVoiceStepId =
  | 'standby_welcome'
  | 'face_login_ready'
  | 'face_login_no_face'
  | 'face_login_spoof'
  | 'face_login_pin_modal'
  | 'face_login_system_error'
  | 'face_login_staff_called'
  | 'completed_today_guide'
  | 'summary_modal_guide';

export interface KioskNaturalSpeechOptions {
  text: string;
  lang: ClinicalLang | VoiceCoachLanguage;
  /** Optional external audio ref so callers can stop playback cleanly on unmount/navigation. */
  audioRef?: { current: HTMLAudioElement | null };
  /** Override mute check only for explicit user tap-to-listen actions. */
  ignoreMute?: boolean;
  onStart?: () => void;
  onEnd?: () => void;
}

export function normalizeToVoiceCoachLang(
  lang: ClinicalLang | VoiceCoachLanguage | string | undefined,
): VoiceCoachLanguage {
  const lower = (lang ?? 'th').trim().toLowerCase();
  if (lower.startsWith('en')) return 'en';
  if (lower.startsWith('zh') || lower === 'cn' || lower.startsWith('cmn')) return 'zh';
  return 'th';
}

export function resolveNaturalBcp47(lang: VoiceCoachLanguage): string {
  if (lang === 'en') return 'en-US';
  if (lang === 'zh') return 'zh-CN';
  return 'th-TH';
}

/**
 * Formats written UI guidance into smooth, conversational human-paced speech text
 * without robotic punctuation, slashes, bullet dots, or technical jargon.
 */
export function formatNaturalSpokenText(
  rawText: string,
  lang: VoiceCoachLanguage = 'th',
): string {
  let clean = sanitizeSpeechText(rawText);
  if (!clean) return '';

  // Convert visual separators into natural breathing pauses or spoken words
  clean = clean
    .replace(/\s*[•|·]\s*/g, ', ')
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\s*→\s*/g, ' ')
    .replace(/\s*←\s*/g, ' ')
    .replace(/\s*\/\s*/g, lang === 'en' ? ' or ' : lang === 'zh' ? '或' : ' หรือ ')
    .replace(/\bDr\.Tech\.Care\b/gi, lang === 'th' ? 'ด็อกเตอร์เทคแคร์' : 'Doctor Tech Care')
    .replace(/\bAI\b/g, lang === 'th' ? 'เอไอ' : 'A I')
    .replace(/\bPIN\b/gi, lang === 'th' ? 'พิน' : 'pin')
    .replace(/\s*,\s*,+/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();

  return clean;
}

/**
 * Scores available browser SpeechSynthesis voices so warm Neural / Online Natural voices
 * (e.g., Microsoft Premwadee Online Natural, Microsoft Niwat Online Natural, Google Thai,
 * Apple Kanya/Siri) are strictly prioritized over mechanical local voices.
 */
export function scoreNaturalSpeechVoice(
  voice: Pick<SpeechSynthesisVoice, 'name' | 'lang' | 'localService'>,
  bcp47: string,
): number {
  const targetLower = bcp47.toLowerCase();
  const targetPrefix = targetLower.split('-')[0];
  const vLang = (voice.lang || '').toLowerCase();
  const vName = (voice.name || '').toLowerCase();

  const isExactLang = vLang === targetLower;
  const isPrefixLang =
    vLang.startsWith(targetPrefix) ||
    (targetPrefix === 'zh' && (vLang.startsWith('cmn') || vName.includes('chinese')));

  if (!isExactLang && !isPrefixLang) return -1;

  let score = isExactLang ? 100 : 70;

  // Tier 1: Modern Neural / Online Natural voices (warm, human prosody)
  if (vName.includes('natural')) score += 90;
  if (vName.includes('neural')) score += 85;
  if (vName.includes('online')) score += 45;

  // Tier 2: Named high-quality Thai / EN / ZH voices
  if (targetPrefix === 'th') {
    if (vName.includes('premwadee') || vName.includes('achara')) score += 75;
    else if (vName.includes('niwat')) score += 68;
    else if (vName.includes('kanya') || vName.includes('narisa')) score += 62;
    else if (vName.includes('google')) score += 60;
    else if (vName.includes('pattara')) score += 25;
  } else if (targetPrefix === 'en') {
    if (vName.includes('aria') || vName.includes('jenny') || vName.includes('guy')) score += 70;
    else if (vName.includes('samantha') || vName.includes('ava') || vName.includes('siri')) score += 64;
    else if (vName.includes('google')) score += 58;
  } else if (targetPrefix === 'zh') {
    if (vName.includes('xiaoxiao') || vName.includes('xiaoyi') || vName.includes('yunxi')) score += 72;
    else if (vName.includes('ting-ting') || vName.includes('tingting')) score += 62;
    else if (vName.includes('google')) score += 58;
  }

  // Cloud-hosted voices typically sound much smoother than legacy offline SAPI voices
  if (voice.localService === false) score += 18;
  if (vName.includes('microsoft')) score += 12;

  return score;
}

export function pickNaturalSpeechVoice(
  voices: readonly SpeechSynthesisVoice[],
  bcp47: string,
): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  let bestVoice: SpeechSynthesisVoice | null = null;
  let bestScore = -1;
  for (const voice of voices) {
    const score = scoreNaturalSpeechVoice(voice, bcp47);
    if (score > bestScore) {
      bestScore = score;
      bestVoice = voice;
    }
  }
  return bestVoice;
}

/**
 * Natural, warm, elderly-friendly voice scripts for every step across the entire Kiosk journey.
 * Written in polite masculine Thai (`ครับ`), friendly clear English, and warm Chinese with zero emojis.
 */
export function getKioskStepVoiceScript(
  step: KioskVoiceStepId,
  lang: ClinicalLang | VoiceCoachLanguage = 'th',
  params?: { fullName?: string },
): string {
  const voiceLang = normalizeToVoiceCoachLang(lang);
  const name = params?.fullName?.trim() || '';

  switch (step) {
    case 'standby_welcome':
      if (voiceLang === 'en') {
        return 'Hello, welcome to Doctor Tech Care. Please raise one hand or both hands for 3 seconds, or tap the screen to begin.';
      }
      if (voiceLang === 'zh') {
        return '您好，欢迎来到 Dr.Tech.Care。请举起单手或双手保持三秒，或轻触屏幕即可开始使用。';
      }
      return 'สวัสดีครับ ยินดีต้อนรับสู่ ด็อกเตอร์เทคแคร์ ครับ สามารถยกมือข้างที่ถนัดหนึ่งข้าง หรือยกทั้งสองข้างค้างไว้สามวินาที หรือแตะหน้าจอเพื่อเริ่มต้นได้เลยครับ';

    case 'face_login_ready':
      if (voiceLang === 'en') {
        return 'Face scan login is ready. Please look gently at the camera to sign in automatically, or tap below to enter your 4-digit PIN.';
      }
      if (voiceLang === 'zh') {
        return '人脸识别已准备好。请自然直视摄像头自动登录，或点击下方使用四位密码登录。';
      }
      return 'หน้าสแกนใบหน้าพร้อมแล้วครับ กรุณามองตรงมาที่กล้องสบายๆ ระบบจะยืนยันตัวตนให้อัตโนมัติ หรือกดปุ่มด้านล่างเพื่อใส่รหัสสี่หลักได้เลยครับ';

    case 'face_login_no_face':
      if (voiceLang === 'en') {
        return 'Please step in front of the camera and look straight ahead so I can recognize you.';
      }
      if (voiceLang === 'zh') {
        return '请站在摄像头前方并直视镜头，方便系统为您识别身份。';
      }
      return 'กรุณายืนหรือนั่งหน้ากล้อง แล้วมองตรงเข้ามาในกรอบสักครู่นะครับ';

    case 'face_login_spoof':
      if (voiceLang === 'en') {
        return 'A photo or phone screen was detected. Please look at the camera with your real face and blink gently.';
      }
      if (voiceLang === 'zh') {
        return '检测到照片或手机屏幕，请本人面向摄像头并轻轻眨眼确认。';
      }
      return 'ตรวจพบภาพถ่ายหรือหน้าจอมือถือครับ กรุณาใช้ใบหน้าจริงมองกล้องแล้วกะพริบตาเบาๆ นะครับ';

    case 'face_login_pin_modal':
      if (voiceLang === 'en') {
        return 'Please tap your 4-digit patient PIN number on the keypad.';
      }
      if (voiceLang === 'zh') {
        return '请在屏幕上输入您的四位患者密码。';
      }
      return 'กรุณากดตัวเลขรหัสประจำตัวสี่หลักบนหน้าจอได้เลยครับ';

    case 'face_login_system_error':
      if (voiceLang === 'en') {
        return 'The system is temporarily busy. Please try scanning again, use your 4-digit PIN, or tap Call Staff for help.';
      }
      if (voiceLang === 'zh') {
        return '系统暂时繁忙，请重试扫描、使用四位密码，或点击呼叫医护人员协助。';
      }
      return 'ระบบตรวจสอบขัดข้องชั่วคราวครับ กรุณาลองสแกนใหม่ ใช้รหัสสี่หลัก หรือกดปุ่มเรียกเจ้าหน้าที่ช่วยเหลือได้เลยครับ';

    case 'face_login_staff_called':
      if (voiceLang === 'en') {
        return 'I have notified the care staff for you. Someone will assist you shortly.';
      }
      if (voiceLang === 'zh') {
        return '已为您呼叫医护人员，请稍候片刻。';
      }
      return 'ส่งสัญญาณเรียกเจ้าหน้าที่เรียบร้อยแล้วครับ กรุณารอสักครู่นะครับ';

    case 'completed_today_guide':
      if (voiceLang === 'en') {
        return `Wonderful work today${name ? `, ${name}` : ''}. Your therapy results are saved. You can raise one hand or tap a button below to start another round, view your progress chart, or return to the standby screen.`;
      }
      if (voiceLang === 'zh') {
        return `今天表现非常棒${name ? `，${name}` : ''}。您的康复成绩已保存，可以举起单手或点击下方按钮继续练习、查看进展图表或返回待机页面。`;
      }
      return `เก่งมากเลยครับ${name ? ` สวัสดี${name}` : ''} วันนี้ทำกายภาพครบเรียบร้อยแล้ว บันทึกผลให้แล้วครับ สามารถยกมือหนึ่งข้างตามป้ายบนปุ่ม หรือแตะปุ่มด้านล่างเพื่อฝึกเพิ่ม ดูกราฟพัฒนาการ หรือกลับหน้าพักจอได้เลยครับ`;

    case 'summary_modal_guide':
      if (voiceLang === 'en') {
        return 'Here is your rehabilitation progress summary. You can listen to the summary, print it, or raise a hand to close.';
      }
      if (voiceLang === 'zh') {
        return '这是您的康复进展报告。您可以收听语音播报、打印报告，或举手关闭窗口。';
      }
      return 'นี่คือสรุปผลพัฒนาการการฝึกของคุณครับ สามารถฟังเสียงอ่าน พิมพ์ใบสรุป หรือยกมือเพื่อปิดหน้าต่างได้เลยครับ';
  }
}

let pendingAutoplaySpeech: KioskNaturalSpeechOptions | null = null;
let autoplayUnlockAttached = false;

function attachAutoplayUnlockOnce(): void {
  if (autoplayUnlockAttached || typeof window === 'undefined') return;
  autoplayUnlockAttached = true;

  const tryUnlock = () => {
    const queued = pendingAutoplaySpeech;
    if (!queued) return;
    pendingAutoplaySpeech = null;
    speakNaturalKioskStep(queued);
  };

  window.addEventListener('pointerdown', tryUnlock, { passive: true });
  window.addEventListener('keydown', tryUnlock, { passive: true });
}

/**
 * Plays calm, natural-sounding speech for any step of the Kiosk using same-origin neural `/api/tts`
 * tuned to an unhurried elderly-friendly pace (`0.92x` with pitch preservation), falling back seamlessly
 * to the highest-scoring Natural Web Speech voice when offline or audio-blocked.
 * Returns a cleanup stop handle.
 */
export function speakNaturalKioskStep(options: KioskNaturalSpeechOptions): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }
  if (!options.ignoreMute && readStoredKioskVoiceMuted()) {
    options.onEnd?.();
    return () => {};
  }

  const voiceLang = normalizeToVoiceCoachLang(options.lang);
  const spokenText = formatNaturalSpokenText(options.text, voiceLang);
  if (!spokenText) {
    options.onEnd?.();
    return () => {};
  }

  const bcp47 = resolveNaturalBcp47(voiceLang);
  let stopped = false;
  let endedFired = false;
  let localAudio: HTMLAudioElement | null = null;

  const notifyEndOnce = () => {
    if (stopped || endedFired) return;
    endedFired = true;
    options.onEnd?.();
  };

  const stopAll = () => {
    stopped = true;
    if (pendingAutoplaySpeech?.text === options.text) {
      pendingAutoplaySpeech = null;
    }
    const targetAudio = localAudio ?? options.audioRef?.current ?? null;
    cancelAllKioskVoiceSpeech(targetAudio);
    if (options.audioRef && options.audioRef.current === localAudio) {
      options.audioRef.current = null;
    }
    localAudio = null;
  };

  // Stop any previously speaking step cleanly so voices never overlap
  cancelAllKioskVoiceSpeech(options.audioRef?.current ?? null);
  if (options.audioRef) {
    options.audioRef.current = null;
  }

  let webSpeechTried = false;
  const speakViaWebSpeech = () => {
    if (stopped || webSpeechTried) return;
    webSpeechTried = true;
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      notifyEndOnce();
      return;
    }
    try {
      const synth = window.speechSynthesis;
      synth.cancel();
      if (synth.paused) synth.resume();
      const utter = new SpeechSynthesisUtterance(spokenText);
      const voice = pickNaturalSpeechVoice(synth.getVoices(), bcp47);
      utter.lang = voice?.lang || bcp47;
      if (voice) utter.voice = voice;
      // Warm, unhurried cadence suited for older adults
      utter.rate = voiceLang === 'th' ? 0.89 : 0.93;
      utter.pitch = 1.0;
      utter.volume = 1.0;
      utter.onstart = () => {
        if (!stopped) options.onStart?.();
      };
      utter.onend = () => notifyEndOnce();
      utter.onerror = () => notifyEndOnce();
      synth.speak(utter);
    } catch {
      notifyEndOnce();
    }
  };

  try {
    const audio = new Audio(buildTtsProxyUrl(spokenText, voiceLang));
    audio.preload = 'auto';
    audio.volume = 1.0;
    // Slightly unhurried natural speed with pitch preservation so Thai neural voice sounds warm & clear
    audio.playbackRate = voiceLang === 'th' ? 0.93 : 0.96;
    const pitchAudio = audio as HTMLAudioElement & {
      preservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
    };
    if ('preservesPitch' in pitchAudio) pitchAudio.preservesPitch = true;
    if ('webkitPreservesPitch' in pitchAudio) pitchAudio.webkitPreservesPitch = true;

    localAudio = audio;
    if (options.audioRef) {
      options.audioRef.current = audio;
    }

    audio.onplay = () => {
      if (!stopped) options.onStart?.();
    };
    audio.onended = () => {
      if (options.audioRef && options.audioRef.current === audio) {
        options.audioRef.current = null;
      }
      localAudio = null;
      notifyEndOnce();
    };
    audio.onerror = () => {
      if (stopped) return;
      if (options.audioRef && options.audioRef.current === audio) {
        options.audioRef.current = null;
      }
      localAudio = null;
      speakViaWebSpeech();
    };

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch((err: unknown) => {
        if (stopped) return;
        const errName = (err as { name?: string } | null)?.name ?? '';
        if (options.audioRef && options.audioRef.current === audio) {
          options.audioRef.current = null;
        }
        localAudio = null;
        if (errName === 'NotAllowedError') {
          // Browser blocked autoplay prior to first user gesture — queue once for seamless playback on interaction
          pendingAutoplaySpeech = options;
          attachAutoplayUnlockOnce();
          speakViaWebSpeech();
          return;
        }
        speakViaWebSpeech();
      });
    }
  } catch {
    speakViaWebSpeech();
  }

  return stopAll;
}

