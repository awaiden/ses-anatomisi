import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

declare global {
  var __UI_SDK_STRICT__: boolean | undefined;
}
globalThis.__UI_SDK_STRICT__ = true;

// Required jsdom stubs for @ui-sdk/core & @ui-sdk/react popups, focus, and animations.
HTMLElement.prototype.showPopover = function () {};
HTMLElement.prototype.hidePopover = function () {};
Element.prototype.getAnimations = () => [];
Element.prototype.scrollIntoView = function () {};
Element.prototype.checkVisibility = () => true;
Element.prototype.getClientRects = () => [] as unknown as DOMRectList;
document.elementFromPoint = () => null;
document.elementsFromPoint = () => [];
globalThis.ResizeObserver ??= class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
document.head.append(
  Object.assign(document.createElement("style"), {
    textContent: "[popover] { display: block !important }",
  }),
);

// Stub window.matchMedia when absent in jsdom.
if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

// Canvas 2D mock supporting AnatomyRenderer, TimelinePanel, and exportPipeline.
const canvas2dContexts = new WeakMap<
  HTMLCanvasElement,
  CanvasRenderingContext2D
>();

function createMock2dContext(
  canvas: HTMLCanvasElement,
): CanvasRenderingContext2D {
  const noop = () => {};
  let lineDash: number[] = [];

  const ctx = {
    canvas,
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "10px sans-serif",
    textAlign: "start",
    textBaseline: "alphabetic",
    globalAlpha: 1,
    letterSpacing: "0px",
    save: noop,
    restore: noop,
    clearRect: noop,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    arc: noop,
    ellipse: noop,
    rect: noop,
    roundRect: noop,
    fill: noop,
    stroke: noop,
    clip: noop,
    translate: noop,
    scale: noop,
    rotate: noop,
    setTransform: noop,
    resetTransform: noop,
    fillText: noop,
    strokeText: noop,
    putImageData: noop,
    setLineDash: (segments: number[]) => {
      lineDash = [...segments];
    },
    getLineDash: () => [...lineDash],
    measureText: (txt: string) =>
      ({ width: txt.length * 8 }) as TextMetrics,
    createLinearGradient: () =>
      ({ addColorStop: noop }) as unknown as CanvasGradient,
    createRadialGradient: () =>
      ({ addColorStop: noop }) as unknown as CanvasGradient,
    createImageData: (w: number, h: number) =>
      ({
        data: new Uint8ClampedArray(Math.max(0, w) * Math.max(0, h) * 4),
        width: w,
        height: h,
      }) as ImageData,
    getImageData: (_x: number, _y: number, w: number, h: number) =>
      ({
        data: new Uint8ClampedArray(Math.max(0, w) * Math.max(0, h) * 4),
        width: w,
        height: h,
      }) as ImageData,
  };

  return ctx as unknown as CanvasRenderingContext2D;
}

HTMLCanvasElement.prototype.getContext = function (
  this: HTMLCanvasElement,
  contextId: string,
) {
  if (contextId !== "2d") {
    return null;
  }
  let ctx = canvas2dContexts.get(this);
  if (!ctx) {
    ctx = createMock2dContext(this);
    canvas2dContexts.set(this, ctx);
  }
  return ctx;
} as unknown as typeof HTMLCanvasElement.prototype.getContext;

HTMLCanvasElement.prototype.toBlob = function (
  callback: BlobCallback,
  type?: string,
) {
  const pngHeader = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ]);
  callback(new Blob([pngHeader], { type: type || "image/png" }));
};

HTMLCanvasElement.prototype.toDataURL = function () {
  return "data:image/png;base64,iVBORw0KGgo=";
};

URL.createObjectURL = () => "blob:mock-url";
URL.revokeObjectURL = () => {};

// Lightweight AudioContext stub so AudioPlaybackEngine initializes cleanly in jsdom.
class MockAudioContext {
  sampleRate: number;
  state: AudioContextState = "running";
  outputLatency = 0;
  destination = {} as AudioDestinationNode;

  constructor(options?: AudioContextOptions) {
    this.sampleRate = options?.sampleRate ?? 44100;
  }

  async resume(): Promise<void> {
    this.state = "running";
  }

  async close(): Promise<void> {
    this.state = "closed";
  }

  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number,
  ): AudioBuffer {
    const channels = Array.from(
      { length: Math.max(1, numberOfChannels) },
      () => new Float32Array(Math.max(0, length)),
    );
    return {
      numberOfChannels,
      length,
      sampleRate,
      duration: length / Math.max(1, sampleRate),
      getChannelData: (ch: number) => channels[ch] ?? new Float32Array(0),
      copyToChannel: (source: Float32Array, ch: number, offset = 0) => {
        const target = channels[ch];
        if (target) {
          target.set(source.subarray(0, target.length - offset), offset);
        }
      },
      copyFromChannel: (dest: Float32Array, ch: number, offset = 0) => {
        const source = channels[ch];
        if (source) {
          dest.set(source.subarray(offset, offset + dest.length));
        }
      },
    } as unknown as AudioBuffer;
  }

  createScriptProcessor(
    bufferSize = 1024,
    numberOfInputChannels = 0,
    numberOfOutputChannels = 2,
  ): ScriptProcessorNode {
    return {
      bufferSize,
      numberOfInputs: numberOfInputChannels,
      numberOfOutputs: numberOfOutputChannels,
      onaudioprocess: null,
      connect: () => {},
      disconnect: () => {},
    } as unknown as ScriptProcessorNode;
  }
}

const audioGlobals = globalThis as unknown as {
  AudioContext?: unknown;
  webkitAudioContext?: unknown;
};
audioGlobals.AudioContext ??= MockAudioContext;
audioGlobals.webkitAudioContext ??= MockAudioContext;

afterEach(() => {
  cleanup();
});
