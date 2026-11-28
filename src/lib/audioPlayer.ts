export type AudioTapCallback = (stereo: Float32Array, sr: number) => void;

const IS_LITTLE_ENDIAN =
  new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

function getClockSec(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now() / 1000.0;
  }
  return Date.now() / 1000.0;
}

function resolveAudioContextCtor(): typeof AudioContext | null {
  if (typeof globalThis === "undefined") {
    return null;
  }
  const g = globalThis as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

/**
 * Sample-accurate stereo audio playback engine using Web Audio API (`AudioContext` +
 * `ScriptProcessorNode`) with variable speed (0.25x..2.0x), audio tap hook, and
 * silent wall-clock fallback for headless/test environments.
 */
export class AudioPlaybackEngine {
  private _left: Float32Array = new Float32Array(0);
  private _right: Float32Array = new Float32Array(0);
  private _nFrames = 0;
  private _sr = 44100;
  private _posSamples = 0.0;
  private _speed = 1.0;
  private _playing = false;

  private _ctx: AudioContext | null = null;
  private _procNode: ScriptProcessorNode | null = null;
  private _audioBuffer: AudioBuffer | null = null;
  private _audioTap: AudioTapCallback | null = null;

  private _fallbackMode = false;
  private _fallbackWallT = 0.0;

  get sampleRate(): number {
    return this._sr;
  }

  get outputSampleRate(): number {
    return this._ctx ? this._ctx.sampleRate : this._sr;
  }

  get durationSec(): number {
    return this._nFrames / Math.max(1, this._sr);
  }

  get isPlaying(): boolean {
    return this._playing;
  }

  get speed(): number {
    return this._speed;
  }

  get audioBuffer(): AudioBuffer | null {
    return this._audioBuffer;
  }

  setSpeed(speed: number): void {
    const val = Number.isFinite(speed) ? speed : 1.0;
    this._speed = Math.max(0.25, Math.min(2.0, val));
  }

  setAudioTap(cb: AudioTapCallback | null): void {
    this._audioTap = cb;
  }

  loadBuffer(
    left: Float32Array,
    right: Float32Array,
    sr = 44100,
  ): void {
    this.stop();
    const cleanSr = Math.max(1, Math.round(sr || 44100));
    const n = right && right.length > 0 ? Math.min(left.length, right.length) : left.length;
    const lCopy = new Float32Array(n);
    const rCopy = new Float32Array(n);
    if (n > 0) {
      lCopy.set(left.subarray(0, n));
      if (right && right.length > 0) {
        rCopy.set(right.subarray(0, n));
      } else {
        rCopy.set(lCopy);
      }
    }

    this._left = lCopy;
    this._right = rCopy;
    this._nFrames = n;
    this._sr = cleanSr;
    this._posSamples = 0.0;
    this._audioBuffer = null;

    if (n > 0) {
      this._ensureAudioGraph(cleanSr);
      if (this._ctx) {
        try {
          const ab = this._ctx.createBuffer(2, n, cleanSr);
          ab.copyToChannel(new Float32Array(lCopy), 0);
          ab.copyToChannel(new Float32Array(rCopy), 1);
          this._audioBuffer = ab;
        } catch {
          this._audioBuffer = null;
        }
      }
    }
  }

  /**
   * Parse binary PCM buffer formatted as `[sr: u32 LE][channels: u32 LE][interleaved f32le samples...]`.
   */
  loadBufferFromPcmBytes(buf: ArrayBuffer): void {
    if (!buf || buf.byteLength < 8) {
      this.loadBuffer(new Float32Array(0), new Float32Array(0), 44100);
      return;
    }

    const view = new DataView(buf);
    const sr = view.getUint32(0, true);
    const channels = view.getUint32(4, true);
    if (sr === 0 || channels === 0) {
      this.loadBuffer(new Float32Array(0), new Float32Array(0), 44100);
      return;
    }

    const totalFloats = Math.floor((buf.byteLength - 8) / 4);
    const nFrames = Math.floor(totalFloats / channels);
    if (nFrames <= 0) {
      this.loadBuffer(new Float32Array(0), new Float32Array(0), sr);
      return;
    }

    const left = new Float32Array(nFrames);
    const right = new Float32Array(nFrames);

    if (IS_LITTLE_ENDIAN) {
      const interleaved = new Float32Array(buf, 8, nFrames * channels);
      if (channels === 1) {
        left.set(interleaved);
        right.set(interleaved);
      } else {
        for (let i = 0; i < nFrames; i++) {
          const base = i * channels;
          left[i] = interleaved[base];
          right[i] = interleaved[base + 1];
        }
      }
    } else {
      for (let i = 0; i < nFrames; i++) {
        const baseByte = 8 + i * channels * 4;
        const lVal = view.getFloat32(baseByte, true);
        left[i] = lVal;
        right[i] = channels === 1 ? lVal : view.getFloat32(baseByte + 4, true);
      }
    }

    this.loadBuffer(left, right, sr);
  }

  currentTime(): number {
    if (this._fallbackMode && this._playing) {
      const now = getClockSec();
      const dt = Math.max(0.0, now - this._fallbackWallT);
      this._fallbackWallT = now;
      this._posSamples = Math.min(
        this._nFrames,
        this._posSamples + dt * this._sr * this._speed,
      );
      if (this._posSamples >= this._nFrames) {
        this._playing = false;
      }
    }

    let rawT = this._posSamples / Math.max(1, this._sr);
    if (this._playing && this._ctx && !this._fallbackMode) {
      const ctxWithLat = this._ctx as AudioContext & { outputLatency?: number };
      const lat = Number(ctxWithLat.outputLatency ?? 0);
      if (Number.isFinite(lat) && lat > 0) {
        rawT = Math.max(0.0, rawT - Math.min(0.10, lat) * this._speed);
      }
    }
    return rawT;
  }

  seek(timeSec: number): void {
    const clamped = Math.max(0.0, Math.min(this.durationSec, timeSec));
    this._posSamples = clamped * this._sr;
    this._fallbackWallT = getClockSec();
  }

  play(): void {
    if (this._nFrames === 0) {
      return;
    }
    if (this._posSamples >= this._nFrames - 1) {
      this._posSamples = 0.0;
    }
    this._playing = true;
    this._fallbackWallT = getClockSec();

    if (!this._fallbackMode) {
      this._ensureAudioGraph(this._sr);
      if (this._ctx && this._ctx.state === "suspended") {
        void this._ctx.resume().catch(() => {
          this._fallbackMode = true;
        });
      }
    }
  }

  pause(): void {
    if (this._fallbackMode && this._playing) {
      const now = getClockSec();
      const dt = Math.max(0.0, now - this._fallbackWallT);
      this._posSamples = Math.min(
        this._nFrames,
        this._posSamples + dt * this._sr * this._speed,
      );
    }
    this._playing = false;
  }

  stop(): void {
    this.pause();
    this.seek(0.0);
  }

  close(): void {
    this.pause();
    if (this._procNode) {
      try {
        this._procNode.onaudioprocess = null;
        this._procNode.disconnect();
      } catch {
        // ignore cleanup error
      }
      this._procNode = null;
    }
    if (this._ctx) {
      try {
        void this._ctx.close().catch(() => {});
      } catch {
        // ignore cleanup error
      }
      this._ctx = null;
    }
  }

  private _ensureAudioGraph(preferredSr: number): void {
    if (this._fallbackMode || (this._ctx && this._procNode)) {
      return;
    }
    const Ctor = resolveAudioContextCtor();
    if (!Ctor) {
      this._fallbackMode = true;
      return;
    }

    try {
      if (!this._ctx) {
        try {
          this._ctx = new Ctor({ sampleRate: preferredSr });
        } catch {
          this._ctx = new Ctor();
        }
      }
      if (!this._procNode && this._ctx) {
        let node: ScriptProcessorNode;
        try {
          node = this._ctx.createScriptProcessor(1024, 0, 2);
        } catch {
          node = this._ctx.createScriptProcessor(1024, 1, 2);
        }
        node.onaudioprocess = (ev: AudioProcessingEvent) => {
          this._processAudio(ev);
        };
        node.connect(this._ctx.destination);
        this._procNode = node;
      }
    } catch {
      this._procNode = null;
      this._ctx = null;
      this._fallbackMode = true;
    }
  }

  private _processAudio(ev: AudioProcessingEvent): void {
    const outL = ev.outputBuffer.getChannelData(0);
    const outR =
      ev.outputBuffer.numberOfChannels > 1
        ? ev.outputBuffer.getChannelData(1)
        : outL;
    const frames = outL.length;

    if (!this._playing || this._nFrames === 0) {
      outL.fill(0.0);
      if (outR !== outL) {
        outR.fill(0.0);
      }
      return;
    }

    const outSr = ev.outputBuffer.sampleRate || this._sr;
    const step = (this._sr / Math.max(1, outSr)) * this._speed;
    const nTotal = this._nFrames;
    let pos = this._posSamples;

    if (Math.abs(step - 1.0) < 1e-4) {
      const i0 = Math.floor(pos);
      const avail = Math.max(0, Math.min(frames, nTotal - i0));
      if (avail > 0) {
        outL.set(this._left.subarray(i0, i0 + avail), 0);
        if (outR !== outL) {
          outR.set(this._right.subarray(i0, i0 + avail), 0);
        }
      }
      if (avail < frames) {
        outL.fill(0.0, avail);
        if (outR !== outL) {
          outR.fill(0.0, avail);
        }
        this._playing = false;
      }
      this._posSamples = i0 + avail;
    } else {
      let nWritten = 0;
      const lastIdx = nTotal - 1;
      for (let i = 0; i < frames; i++) {
        if (pos >= lastIdx) {
          break;
        }
        const idx0 = Math.floor(pos);
        const frac = pos - idx0;
        const inv = 1.0 - frac;
        outL[i] = this._left[idx0] * inv + this._left[idx0 + 1] * frac;
        if (outR !== outL) {
          outR[i] = this._right[idx0] * inv + this._right[idx0 + 1] * frac;
        }
        pos += step;
        nWritten = i + 1;
      }
      this._posSamples = pos;
      if (nWritten < frames) {
        outL.fill(0.0, nWritten);
        if (outR !== outL) {
          outR.fill(0.0, nWritten);
        }
        this._playing = false;
      }
    }

    const tap = this._audioTap;
    if (tap) {
      const interleaved = new Float32Array(frames * 2);
      for (let i = 0; i < frames; i++) {
        interleaved[i * 2] = outL[i];
        interleaved[i * 2 + 1] = outR[i];
      }
      try {
        tap(interleaved, outSr);
      } catch {
        // keep audio thread safe if tap throws
      }
    }
  }
}
