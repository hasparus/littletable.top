const RING = [
  { decay: 0.34, level: 0.5, pitch: 3180 },
  { decay: 0.26, level: 0.42, pitch: 5290 },
  { decay: 0.17, level: 0.3, pitch: 7420 },
  { decay: 0.08, level: 0.2, pitch: 10_650 },
  { decay: 0.03, level: 0.5, pitch: 940 },
];
const ATTACK = 0.001;
const SPREAD = 0.06;

let audio: AudioContext | undefined;

/** Mobile browsers start audio only inside a gesture, so call this before the coin lands. */
export function unlockCoin() {
  if (navigator.userActivation?.hasBeenActive === false) return;
  audio ??= new AudioContext();
  // WARNING: A browser can refuse to start audio. The coin then lands silently.
  if (audio.state !== "running") void audio.resume().catch(() => null);
}

/** Rings at pitches with no common base, as a struck disc does. Strength runs from 0 for the last wobble to 1 for a hard landing. */
export function ringCoin(strength: number) {
  unlockCoin();
  if (audio?.state !== "running") return;
  const now = audio.currentTime;
  const out = audio.createGain();
  out.gain.value = 0.01 + 0.045 * strength;
  out.connect(audio.destination);
  const bend = 1 + (Math.random() - 0.5) * SPREAD;
  for (const { decay, level, pitch } of RING) {
    const tone = audio.createOscillator();
    const fade = audio.createGain();
    const end = now + decay * (0.5 + strength / 2);
    tone.frequency.value = pitch * bend;
    fade.gain.setValueAtTime(0, now);
    fade.gain.linearRampToValueAtTime(level, now + ATTACK);
    fade.gain.exponentialRampToValueAtTime(0.0001, end);
    tone.connect(fade).connect(out);
    tone.start(now);
    tone.stop(end);
  }
}
