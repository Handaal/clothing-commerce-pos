// A short, quiet click when a button is pressed (like the Modar cafe POS's "Tap sound"). It belongs to the
// till, not the business, so it is kept in localStorage and is off until someone turns it on in
// Settings → Appearance. Made with Web Audio, so there is no sound file and nothing to download.

const KEY = "pos.tapSound";
const TARGETS = "button, [role='button'], [role='radio'], [role='tab'], .category-chip";

let audio: AudioContext | null = null;
let installed = false;

export function tapSoundEnabled(): boolean {
  try {
    return window.localStorage.getItem(KEY) === "on";
  } catch {
    return false;
  }
}

export function setTapSoundEnabled(on: boolean): void {
  try {
    window.localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // Storage unavailable: the setting just does not stick.
  }
  if (on) playTap();
}

export function playTap(): void {
  try {
    const AudioCtor = window.AudioContext;
    if (!AudioCtor) return;
    audio ??= new AudioCtor();
    const now = audio.currentTime;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(1100, now);
    oscillator.frequency.exponentialRampToValueAtTime(600, now + 0.05);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.07);
  } catch {
    // No audio device: stay silent.
  }
}

/** Listens once for presses anywhere in the app and clicks when the setting is on. */
export function installTapSound(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!tapSoundEnabled()) return;
      const target = event.target instanceof Element ? event.target.closest(TARGETS) : null;
      if (!target || (target as HTMLButtonElement).disabled) return;
      playTap();
    },
    { capture: true, passive: true },
  );
}
