/**
 * Thin wrapper around the Web Speech API for hands-free command words.
 * Recognised commands: "capture", "confirm", "reject"/"discard".
 */

export type VoiceCommand = 'capture' | 'confirm' | 'reject';

export interface VoiceCallbacks {
  onCommand: (command: VoiceCommand) => void;
  onStateChange?: (listening: boolean, supported: boolean) => void;
  onTranscript?: (transcript: string, isFinal: boolean) => void;
  onError?: (message: string) => void;
}

interface SpeechAlternativeLike {
  transcript: string;
}

interface SpeechResultLike {
  isFinal: boolean;
  0: SpeechAlternativeLike;
  length: number;
}

interface SpeechResultEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechResultLike;
  };
}

interface SpeechErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onresult: ((event: SpeechResultEventLike) => void) | null;
  onerror: ((event: SpeechErrorEventLike) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

interface SpeechWindow extends Window {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
}

export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as SpeechWindow;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isVoiceSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

const COMMAND_PATTERNS: { command: VoiceCommand; pattern: RegExp }[] = [
  { command: 'reject', pattern: /\b(reject|discard|cancel)\b/ },
  { command: 'confirm', pattern: /\b(confirm|accept|approve)\b/ },
  { command: 'capture', pattern: /\b(capture|mark step|mark)\b/ },
];

/** Parse a spoken phrase into a command, or null when nothing matched. */
export function parseVoiceCommand(transcript: string): VoiceCommand | null {
  const text = transcript.toLowerCase();
  for (const { command, pattern } of COMMAND_PATTERNS) {
    if (pattern.test(text)) return command;
  }
  return null;
}

export class VoiceRecognitionController {
  private recognition: SpeechRecognitionLike | null = null;
  private shouldListen = false;
  private readonly callbacks: VoiceCallbacks;

  constructor(callbacks: VoiceCallbacks) {
    this.callbacks = callbacks;
  }

  get supported(): boolean {
    return getSpeechRecognitionCtor() !== null;
  }

  get listening(): boolean {
    return this.shouldListen;
  }

  start(): boolean {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      this.callbacks.onStateChange?.(false, false);
      return false;
    }
    if (this.shouldListen && this.recognition) return true;

    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      this.callbacks.onStateChange?.(true, true);
    };
    recognition.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (!result) continue;
        const transcript = result[0].transcript.trim();
        if (!transcript) continue;
        this.callbacks.onTranscript?.(transcript, result.isFinal);
        const command = parseVoiceCommand(transcript);
        if (command) this.callbacks.onCommand(command);
      }
    };
    recognition.onerror = (event) => {
      if (event.error !== 'no-speech' && event.error !== 'aborted') {
        this.callbacks.onError?.(event.error);
      }
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        this.shouldListen = false;
        this.callbacks.onStateChange?.(false, true);
      }
    };
    recognition.onend = () => {
      // Auto-restart continuous recognition while the operator keeps it enabled.
      if (this.shouldListen) {
        try {
          recognition.start();
        } catch {
          this.callbacks.onStateChange?.(false, true);
        }
      } else {
        this.callbacks.onStateChange?.(false, true);
      }
    };

    this.recognition = recognition;
    this.shouldListen = true;
    try {
      recognition.start();
      return true;
    } catch {
      this.shouldListen = false;
      this.callbacks.onStateChange?.(false, true);
      return false;
    }
  }

  stop(): void {
    this.shouldListen = false;
    const rec = this.recognition;
    this.recognition = null;
    if (rec) {
      try {
        rec.onend = null;
        rec.abort();
      } catch {
        // ignore abort errors
      }
    }
    this.callbacks.onStateChange?.(false, this.supported);
  }
}
