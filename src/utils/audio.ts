import { Howler } from 'howler';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private sfxVolume = 0.8;
  private musicVolume = 0.45;
  private hapticsEnabled = true;
  private musicInterval: number | null = null;
  private unlocked = false;

  public unlock() {
    if (this.unlocked) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx && !this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      Howler.volume(this.sfxVolume);
      this.unlocked = true;
    } catch {
      // ignore audio unlock errors
    }
  }

  public setVolumes(sfx: number, music: number, haptics: boolean) {
    this.sfxVolume = sfx;
    this.musicVolume = music;
    this.hapticsEnabled = haptics;
    Howler.volume(sfx);
  }

  public haptic(style: 'light' | 'medium' | 'heavy' = 'light') {
    if (!this.hapticsEnabled) return;
    try {
      const tg = (window as any).Telegram?.WebApp;
      tg?.HapticFeedback?.impactOccurred?.(style);
    } catch {
      // ignore outside Telegram
    }
  }

  private playTone(
    freq: number,
    endFreq: number,
    duration: number,
    type: OscillatorType = 'triangle',
    gainVal = 0.15
  ) {
    this.unlock();
    if (!this.ctx || this.sfxVolume <= 0.01) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
      gain.gain.setValueAtTime(gainVal * this.sfxVolume, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + duration);
    } catch {
      // ignore
    }
  }

  private playNoiseBurst(duration: number, lowpassFreq = 800, gainVal = 0.2) {
    this.unlock();
    if (!this.ctx || this.sfxVolume <= 0.01) return;
    try {
      const bufferSize = Math.floor(this.ctx.sampleRate * duration);
      const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.4));
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = lowpassFreq;
      const gain = this.ctx.createGain();
      gain.gain.value = gainVal * this.sfxVolume;
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      src.start();
    } catch {
      // ignore
    }
  }

  public click() {
    this.haptic('light');
    this.playTone(540, 260, 0.06, 'sine', 0.12);
  }

  public collect() {
    this.haptic('medium');
    this.playTone(587, 880, 0.12, 'triangle', 0.16);
    setTimeout(() => this.playTone(880, 1174, 0.16, 'sine', 0.15), 70);
  }

  public laser() {
    this.playTone(1250, 280, 0.09, 'sawtooth', 0.07);
  }

  public cannon() {
    this.playNoiseBurst(0.18, 520, 0.16);
    this.playTone(180, 48, 0.18, 'square', 0.12);
  }

  public explosion(scale = 1) {
    this.haptic(scale > 1.1 ? 'heavy' : 'medium');
    this.playNoiseBurst(0.28 * Math.min(1.5, scale), 420, 0.22);
    this.playTone(120, 32, 0.26, 'sawtooth', 0.16);
  }

  public shieldHit() {
    this.playTone(720, 1180, 0.1, 'sine', 0.08);
  }

  public mechStep() {
    this.playTone(95, 42, 0.11, 'triangle', 0.11);
  }

  public tickBeep() {
    this.playTone(980, 980, 0.07, 'square', 0.08);
  }

  public victory() {
    this.haptic('heavy');
    const notes = [523, 659, 784, 1046];
    notes.forEach((f, idx) => {
      setTimeout(() => this.playTone(f, f * 1.02, 0.22, 'triangle', 0.16), idx * 110);
    });
  }

  public defeat() {
    this.haptic('medium');
    const notes = [392, 349, 311, 261];
    notes.forEach((f, idx) => {
      setTimeout(() => this.playTone(f, f * 0.96, 0.24, 'sawtooth', 0.12), idx * 130);
    });
  }

  public startAmbientMusic() {
    if (this.musicInterval !== null) return;
    const scale = [196, 220, 261.6, 293.7, 329.6];
    let step = 0;
    this.musicInterval = window.setInterval(() => {
      if (!this.ctx || this.musicVolume <= 0.02 || !this.unlocked) return;
      const f = scale[step % scale.length];
      step += 2;
      try {
        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, now);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.035 * this.musicVolume, now + 0.35);
        gain.gain.exponentialRampToValueAtTime(0.0005, now + 1.4);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 1.45);
      } catch {
        // ignore
      }
    }, 1600);
  }
}

export const soundEngine = new SoundEngine();
