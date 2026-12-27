/**
 * Hands-free interface layer: voice keywords + Bluetooth HID shutter keys.
 */
import { VoiceRecognitionController } from '../utils/voiceRecognition';

export type HandsFreeCommand = 'capture' | 'confirm' | 'reject';
export type HandsFreeSource = 'voice' | 'bluetooth_shutter' | 'keyboard';

export interface HandsFreeOptions {
  onCommand: (command: HandsFreeCommand, source: HandsFreeSource) => void;
  onVoiceStateChange?: (listening: boolean, supported: boolean) => void;
  onTranscript?: (transcript: string, isFinal: boolean) => void;
  onError?: (message: string) => void;
}

/**
 * HID / Bluetooth shutter mapping.
 *  - AudioVolumeUp: camera remote shutter button (Android / iOS BLE remotes)
 *  - Space: manual shutter
 *  - Enter: confirm active candidate
 */
export const HID_KEY_MAP: Readonly<Record<string, HandsFreeCommand>> = {
  Space: 'capture',
  Enter: 'confirm',
  AudioVolumeUp: 'capture',
};

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export class HandsFreeController {
  private readonly options: HandsFreeOptions;
  private readonly voice: VoiceRecognitionController;
  private keyTarget: Window | null = null;
  private keyListener: ((event: KeyboardEvent) => void) | null = null;
  voiceListening = false;
  voiceSupported = false;

  constructor(options: HandsFreeOptions) {
    this.options = options;
    this.voice = new VoiceRecognitionController({
      onCommand: (command) => this.options.onCommand(command, 'voice'),
      onStateChange: (listening, supported) => {
        this.voiceListening = listening;
        this.voiceSupported = supported;
        this.options.onVoiceStateChange?.(listening, supported);
      },
      onTranscript: (transcript, isFinal) => this.options.onTranscript?.(transcript, isFinal),
      onError: (message) => this.options.onError?.(message),
    });
  }

  startVoice(): boolean {
    return this.voice.start();
  }

  stopVoice(): void {
    this.voice.stop();
  }

  get isVoiceListening(): boolean {
    return this.voice.listening;
  }

  attachKeyboard(target: Window = window): void {
    this.detachKeyboard();
    const listener = (event: KeyboardEvent): void => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      const command = HID_KEY_MAP[event.code] ?? HID_KEY_MAP[event.key];
      if (!command) return;
      const isShutterKey = event.code === 'AudioVolumeUp' || event.key === 'AudioVolumeUp';
      event.preventDefault();
      this.options.onCommand(command, isShutterKey ? 'bluetooth_shutter' : 'keyboard');
    };
    target.addEventListener('keydown', listener);
    this.keyTarget = target;
    this.keyListener = listener;
  }

  detachKeyboard(): void {
    if (this.keyTarget && this.keyListener) {
      this.keyTarget.removeEventListener('keydown', this.keyListener);
    }
    this.keyTarget = null;
    this.keyListener = null;
  }

  dispose(): void {
    this.stopVoice();
    this.detachKeyboard();
  }
}
