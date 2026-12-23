/**
 * Hears that somebody starts to talk while Atlas speaks. It measures only loudness, in this browser: nothing is recorded and nothing
 * is sent. The browser removes most of Atlas' own voice from the microphone; what is left is learned in the first half second.
 */
export class SpeechGate {
  private echo = 0;
  private quiet = 0.004;
  private since = 0;
  private loud = 0;
  /** Atlas starts to speak now. */
  begin(now: number) {
    this.since = now;
    this.loud = 0;
    this.echo *= 0.7; // the speaker can be turned down between two answers
  }
  /** One measurement. true: a person is talking. */
  push(level: number, now: number, step: number): boolean {
    if (now - this.since < 500) {
      this.echo = Math.max(this.echo, level);
      return false;
    }
    const limit = Math.max(0.02, this.echo * 1.8, this.quiet * 5);
    if (level > limit) this.loud += step;
    else {
      this.loud = Math.max(0, this.loud - step * 2);
      this.quiet = this.quiet * 0.98 + Math.min(level, 0.03) * 0.02;
    }
    if (this.loud < 220) return false;
    this.loud = 0;
    return true;
  }
}

export interface Ear {
  /** Watch until `stop`. Learns the echo from the moment `sounding` is true. Calls `heard` once when a person starts to talk. */
  watch: (heard: () => void, sounding: () => boolean) => () => void;
  level: () => number;
  close: () => void;
}
const STEP = 30;

export async function openEar(context: AudioContext | null): Promise<Ear | null> {
  // On Android an open microphone can stop the browser from hearing speech at all
  if (!context || !navigator.mediaDevices?.getUserMedia || /android/i.test(navigator.userAgent)) return null;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false } }).catch(() => null);
  if (!stream) return null;
  const source = context.createMediaStreamSource(stream);
  const meter = context.createAnalyser();
  meter.fftSize = 1024;
  source.connect(meter); // not to the speakers
  const buf = new Float32Array(1024);
  const gate = new SpeechGate();
  const level = () => {
    meter.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const x of buf) sum += x * x;
    return Math.sqrt(sum / buf.length);
  };
  let timer = 0;
  return {
    level: () => Math.min(1, level() * 6),
    watch(heard, sounding) {
      window.clearInterval(timer);
      let begun = false;
      const mine = window.setInterval(() => {
        if (!begun) {
          if (!sounding()) return; // Atlas has not made a sound yet: there is no echo to learn
          gate.begin(performance.now());
          begun = true;
        }
        if (!gate.push(level(), performance.now(), STEP)) return;
        window.clearInterval(mine);
        heard();
      }, STEP);
      timer = mine;
      return () => window.clearInterval(mine);
    },
    close() {
      window.clearInterval(timer);
      source.disconnect();
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}
