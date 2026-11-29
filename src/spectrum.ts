// Little spectrum in the info bar: vertical bars that follow the music.
// Web Audio taps the <audio> element: element -> analyser -> speakers.
// The audio comes through our own stream:// relay, which allows this (YouTube's servers don't).

const BARS = 16;
const FPS = 30; // plenty for tiny bars, half the CPU of 60

export function startSpectrum(audio: HTMLAudioElement, canvas: HTMLCanvasElement) {
  let ctx: AudioContext | undefined;
  let analyser: AnalyserNode;
  let bins: Uint8Array<ArrayBuffer>;
  let frame = 0;
  let last = 0;
  const g = canvas.getContext("2d")!;
  // Draw at the screen's real pixel density so bars stay crisp on scaled displays (125 %, Retina).
  canvas.width = canvas.clientWidth * devicePixelRatio;
  canvas.height = canvas.clientHeight * devicePixelRatio;

  // Created on the first play (browsers only allow sound after a click). From then on the
  // element plays *through* this graph, so it must be running whenever the audio plays.
  function setup() {
    ctx = new AudioContext();
    analyser = ctx.createAnalyser();
    analyser.fftSize = 256; // 128 frequency bins, ~170 Hz each
    analyser.smoothingTimeConstant = 0.75; // gentle falloff instead of flicker
    bins = new Uint8Array(analyser.frequencyBinCount);
    ctx.createMediaElementSource(audio).connect(analyser);
    analyser.connect(ctx.destination);
  }

  function draw(t: number) {
    frame = requestAnimationFrame(draw);
    if (t - last < 1000 / FPS) return;
    last = t;
    analyser.getByteFrequencyData(bins);
    const w = canvas.width, h = canvas.height, gap = 2;
    const bw = (w - gap * (BARS - 1)) / BARS;
    g.clearRect(0, 0, w, h);
    g.fillStyle = getComputedStyle(canvas).color; // = the theme's ink, light or dark
    for (let i = 0; i < BARS; i++) {
      // Spread bars over bins 1..~84, more of them on the low notes where music lives.
      const v = bins[Math.floor((i + 1) ** 1.6)] / 255;
      const bh = Math.max(1, v * h); // 1 px stub even when silent
      g.fillRect(i * (bw + gap), h - bh, bw, bh);
    }
  }

  audio.addEventListener("play", () => {
    if (!ctx) setup();
    ctx!.resume();
    if (!frame) frame = requestAnimationFrame(draw);
  });
  // Paused: stop drawing and suspend the graph, so idle CPU stays at zero.
  audio.addEventListener("pause", () => {
    cancelAnimationFrame(frame);
    frame = 0;
    g.clearRect(0, 0, canvas.width, canvas.height);
    ctx?.suspend();
  });
}
