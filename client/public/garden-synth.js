const tau = 2 * Math.PI;

// Two-pole state-variable filter with trapezoidal integration for moving cutoffs.
class Bandpass {
  low = 0;
  band = 0;

  sample(input, g, damping) {
    const band = (this.band + g * (input - this.low)) / (1 + g * (g + damping));
    this.low += 2 * g * band;
    this.band = 2 * band - this.band;
    return damping * band;
  }
}

// Paul Kellet's pink noise filter.
function pinkNoise() {
  let a = 0,
    b = 0,
    c = 0,
    d = 0,
    e = 0,
    f = 0,
    delay = 0;
  return white => {
    a = 0.99886 * a + white * 0.0555179;
    b = 0.99332 * b + white * 0.0750759;
    c = 0.969 * c + white * 0.153852;
    d = 0.8665 * d + white * 0.3104856;
    e = 0.55 * e + white * 0.5329522;
    f = -0.7616 * f - white * 0.016898;
    const pink = a + b + c + d + e + f + delay + white * 0.5362;
    delay = white * 0.115926;
    return pink * 0.11;
  };
}

function hann(u) {
  return 0.5 * (1 - Math.cos(tau * u));
}

class Birdsong {
  phase = new Float64Array(4);
  startHz = new Float64Array(4);
  endHz = new Float64Array(4);
  age = new Float64Array(4);
  dur = new Float64Array(4);
  notesLeft = new Uint8Array(4);
  gap = new Float64Array(4);
  amp = new Float64Array(4);
  nextSong = 0.18;

  sample(density, dt, random) {
    const drive = Math.sqrt(density);
    this.nextSong -= drive * dt;
    let sum = 0;
    for (let j = 0; j < this.phase.length; j++) {
      if (this.age[j] >= this.dur[j]) {
        if (this.notesLeft[j] && this.gap[j] > 0) {
          this.gap[j] -= dt;
          continue;
        }
        if (!this.notesLeft[j]) {
          if (this.nextSong > 0) continue;
          this.nextSong = 0.55 + 1.1 * random();
          this.notesLeft[j] = 2 + Math.floor(3 * random());
          this.amp[j] = 0.24 + 0.1 * random();
        }
        this.notesLeft[j]--;
        this.gap[j] = 0.045 + 0.085 * random();
        const base = 2650 + 1350 * random();
        const leap = (random() - 0.35) * 900;
        this.startHz[j] = base;
        this.endHz[j] = Math.max(2650, Math.min(4800, base + leap));
        this.dur[j] = 0.055 + 0.055 * random();
        this.age[j] = 0;
        this.phase[j] = 0;
      }
      const u = this.age[j] / this.dur[j];
      const curved = u * u * (3 - 2 * u);
      const hz = this.startHz[j] + curved * (this.endHz[j] - this.startHz[j]);
      this.phase[j] += tau * hz * dt;
      this.age[j] += dt;
      const env = hann(u);
      const tone = Math.sin(this.phase[j]) + 0.08 * Math.sin(2 * this.phase[j]);
      sum += this.amp[j] * env * tone;
    }
    return sum * drive;
  }
}

class FrogChorus {
  age = new Float64Array(3);
  dur = new Float64Array(3);
  hz = new Float64Array(3);
  nextCall = 0.08;

  sample(density, dt, random) {
    const drive = Math.sqrt(density);
    this.nextCall -= drive * dt;
    if (this.nextCall <= 0) {
      let delay = 0;
      for (let j = 0; j < this.age.length; j++) {
        if (j > 0) delay += 0.18 + 0.24 * random();
        this.age[j] = -delay;
        this.dur[j] = 0.24 + 0.14 * random();
        this.hz[j] = 630 + 230 * random();
      }
      this.nextCall = delay + 0.65 + 1.1 * random();
    }
    let sum = 0;
    for (let j = 0; j < this.age.length; j++) {
      const age = this.age[j];
      if (age >= this.dur[j]) continue;
      this.age[j] += dt;
      if (age < 0) continue;
      const phase = tau * age * this.hz[j];
      const pulse = 0.55 + 0.45 * Math.sin(tau * age * 26);
      sum +=
        hann(age / this.dur[j]) *
        pulse *
        (Math.sin(phase) + 0.16 * Math.sin(2 * phase));
    }
    return 0.2 * drive * sum;
  }
}

const parameters = [
  "wind",
  "birds",
  "frogs",
  "bees",
  "blooms",
  "ember",
  "gainTarget",
];

class GardenSynth extends AudioWorkletProcessor {
  target = new Float64Array(parameters.length);
  current = new Float64Array(parameters.length);
  birds = new Birdsong();
  frogs = new FrogChorus();
  wind = new Bandpass();
  crackleFilter = new Bandpass();
  pink = pinkNoise();
  time = 0;
  crackle = 0;
  rumble = 0;
  beePhase = 0;
  wingPhase = 0;
  hum = 0;

  constructor() {
    super();
    this.dt = 1 / sampleRate;
    this.smoothing = 1 - Math.exp(-this.dt / 0.15);
    this.emberDecay = Math.exp(-this.dt / 0.005);
    this.roarCutoff = 1 - Math.exp(-tau * 110 * this.dt);
    this.humCutoff = 1 - Math.exp(-tau * 360 * this.dt);
    this.snapCutoff = Math.tan(Math.PI * this.dt * 2400);
    this.port.onmessage = ({ data }) => {
      for (let i = 0; i < parameters.length; i++) {
        const value = data?.[parameters[i]];
        this.target[i] = Number.isFinite(value)
          ? Math.max(0, Math.min(value, 1))
          : 0;
      }
    };
  }

  process(_inputs, outputs) {
    const output = outputs[0][0];
    const m = this.current;
    const dt = this.dt;
    for (let i = 0; i < output.length; i++) {
      for (let k = 0; k < m.length; k++)
        m[k] += (this.target[k] - m[k]) * this.smoothing;
      const t = this.time * tau;
      this.time += dt;
      const breath =
        0.28 +
        0.72 *
          Math.pow(
            0.5 + 0.5 * Math.sin(t * 0.09 + 0.6 * Math.sin(t * 0.037)),
            1.6,
          );
      const center = 850 * (0.9 + 0.22 * breath);
      const filteredPink = this.wind.sample(
        this.pink(2 * Math.random() - 1),
        Math.tan(Math.PI * dt * center),
        0.55,
      );
      const wind = 0.55 * Math.sqrt(m[0]) * breath * filteredPink;
      const birds = m[1] > 0.001 ? this.birds.sample(m[1], dt, Math.random) : 0;
      const frogs = m[2] > 0.001 ? this.frogs.sample(m[2], dt, Math.random) : 0;

      const passBy =
        0.18 + 0.82 * Math.pow(Math.max(0, Math.sin(t * 0.14 + 0.4)), 2.2);
      this.beePhase =
        (this.beePhase + tau * dt * (195 + 3 * Math.sin(t * 0.43))) % tau;
      this.wingPhase =
        (this.wingPhase + tau * dt * (293 + 4 * Math.sin(t * 0.67))) % tau;
      const buzz = Math.sin(this.beePhase) + 0.42 * Math.sin(this.wingPhase);
      this.hum += this.humCutoff * (buzz - this.hum);
      const meadow =
        this.hum * Math.pow(m[3], 0.7) * passBy * (0.04 + 0.055 * m[4]);

      const ember = m[5];
      let fire = 0;
      if (ember > 0.001) {
        const white = 2 * Math.random() - 1;
        this.rumble += this.roarCutoff * (white - this.rumble);
        this.crackle *= this.emberDecay;
        if (Math.random() < (3 + 6 * ember) * ember * dt)
          this.crackle = 0.35 + 0.65 * Math.random();
        const snap = this.crackleFilter.sample(
          white * this.crackle,
          this.snapCutoff,
          0.35,
        );
        fire = 0.35 * ember * (0.5 * this.rumble + 1.8 * snap);
      }
      const masterGain = m[6];
      const mix = wind + birds + frogs + meadow + fire;
      const sample = 0.24 * Math.tanh(mix) * masterGain;
      output[i] = Number.isFinite(sample) ? sample : 0;
    }
    return true;
  }
}

registerProcessor("garden-synth", GardenSynth);
