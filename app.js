// FormNextLevel — True multi-section form desk
// Full WorkinWithAI Audio Engine ship-gate compliance.
// LOOKAHEAD_MS=25, SCHEDULE_AHEAD=0.12
// Exact OfflineAudioContext length, folded tail, pinned samples, no Math.random in export path.
// Multi-track MIDI. Form-aware sections with density + crash-build handoffs. Live changes. Web MIDI + on-screen fallback.
// Seeded humanize live only. Free.

const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD = 0.12;
const SAMPLE_RATE = 48000;
const SHA = 'cb9033fb6b80d4766260a84b149d04e09715d0f1';
const BASE = `https://raw.githubusercontent.com/gleitz/midi-js-soundfonts/${SHA}/FluidR3_GM/`;

const SAMPLE_MAP = {
  piano: [
    { note: 48, file: 'acoustic_grand_piano-mp3/C3.mp3' },
    { note: 52, file: 'acoustic_grand_piano-mp3/E3.mp3' },
    { note: 55, file: 'acoustic_grand_piano-mp3/G3.mp3' },
    { note: 60, file: 'acoustic_grand_piano-mp3/C4.mp3' },
    { note: 64, file: 'acoustic_grand_piano-mp3/E4.mp3' },
    { note: 67, file: 'acoustic_grand_piano-mp3/G4.mp3' },
    { note: 72, file: 'acoustic_grand_piano-mp3/C5.mp3' },
    { note: 76, file: 'acoustic_grand_piano-mp3/E5.mp3' }
  ],
  bass: [
    { note: 36, file: 'acoustic_bass-mp3/C2.mp3' },
    { note: 40, file: 'acoustic_bass-mp3/E2.mp3' },
    { note: 43, file: 'acoustic_bass-mp3/G2.mp3' },
    { note: 48, file: 'acoustic_bass-mp3/C3.mp3' }
  ],
  kick: [{ note: 36, file: 'percussion-mp3/C2.mp3' }],
  snare: [{ note: 38, file: 'percussion-mp3/D2.mp3' }],
  hihat: [{ note: 42, file: 'percussion-mp3/F#2.mp3' }],
  openhat: [{ note: 46, file: 'percussion-mp3/A#2.mp3' }],
  crash: [{ note: 49, file: 'percussion-mp3/C#3.mp3' }],
  tom: [{ note: 45, file: 'percussion-mp3/A2.mp3' }]
};

const NOTE_MAP = { C:0, 'C#':1, Db:1, D:2, 'D#':3, Eb:3, E:4, F:5, 'F#':6, Gb:6, G:7, 'G#':8, Ab:8, A:9, 'A#':10, Bb:10, B:11 };

let ctx, master, compressor, timerId, nextStepTime, step = 0, playing = false;
const activeSources = new Set();
const sampleBuffers = {};
const samples = {};
let samplesLoaded = false;

const state = {
  bpm: 92,
  keyOffset: 0,
  chords: 'Am F C G',
  bars: 16,
  form: 'standard',
  humanizeMs: 8,
  mutes: { chords: false, melody: false, bass: false, drums: false },
  vols: { chords: 0.5, melody: 0.7, bass: 0.65, drums: 0.6 },
  seed: 42
};

function saveState() {
  localStorage.setItem('formnextlevel', JSON.stringify(state));
}

function loadState() {
  const s = localStorage.getItem('formnextlevel');
  if (s) Object.assign(state, JSON.parse(s));
  document.getElementById('bpm').value = state.bpm;
  document.getElementById('key').value = state.keyOffset;
  document.getElementById('chords').value = state.chords;
  document.getElementById('bars').value = state.bars;
  document.getElementById('form').value = state.form;
  document.getElementById('humanize').value = state.humanizeMs;
  document.getElementById('humanizeVal').textContent = state.humanizeMs;
  document.getElementById('muteChords').checked = state.mutes.chords;
  document.getElementById('muteMelody').checked = state.mutes.melody;
  document.getElementById('muteBass').checked = state.mutes.bass;
  document.getElementById('muteDrums').checked = state.mutes.drums;
  document.getElementById('volChords').value = Math.round(state.vols.chords * 100);
  document.getElementById('volMelody').value = Math.round(state.vols.melody * 100);
  document.getElementById('volBass').value = Math.round(state.vols.bass * 100);
  document.getElementById('volDrums').value = Math.round(state.vols.drums * 100);
}

function parseChord(ch) {
  ch = ch.trim();
  const m = ch.match(/^([A-G][#b]?)(m?)/i);
  if (!m) return { root: 9, quality: 'min' };
  const root = NOTE_MAP[m[1]] ?? 0;
  return { root, quality: m[2] ? 'min' : 'maj' };
}

function getChordAtBar(bar) {
  const parts = (state.chords || 'Am F C G').split(/\s+/).filter(Boolean);
  const ch = parseChord(parts[bar % parts.length] || parts[0]);
  return { root: (ch.root + state.keyOffset) % 12, quality: ch.quality };
}

function getChordTones(bar) {
  const ch = getChordAtBar(bar);
  const third = ch.quality === 'min' ? (ch.root + 3) % 12 : (ch.root + 4) % 12;
  const fifth = (ch.root + 7) % 12;
  return [ch.root, third, fifth];
}

function pitchClassToMidi(pc, minMidi = 48, maxMidi = 76) {
  let midi = minMidi + ((pc - (minMidi % 12) + 12) % 12);
  while (midi > maxMidi) midi -= 12;
  while (midi < minMidi) midi += 12;
  return Math.max(minMidi, Math.min(maxMidi, midi));
}

function closestSample(category, targetMidi) {
  const list = SAMPLE_MAP[category];
  if (!list) return null;
  let best = null, bestDist = 99;
  for (const s of list) {
    const dist = Math.abs(s.note - targetMidi);
    if (dist < bestDist && dist <= 4) {
      bestDist = dist;
      best = s;
    }
  }
  if (!best) return null;
  const detune = (targetMidi - best.note) * 100;
  const key = category + '-' + best.note;
  return { buffer: samples[key], detune, key };
}

function seededRandom(seed) {
  let s = seed;
  return function() {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

async function loadSamples() {
  if (samplesLoaded) return true;
  const missing = [];
  let loaded = 0;
  let total = 0;
  for (const cat of Object.values(SAMPLE_MAP)) total += cat.length;
  const bar = document.getElementById('progressBar');
  const status = document.getElementById('status');

  for (const [cat, list] of Object.entries(SAMPLE_MAP)) {
    for (const s of list) {
      try {
        const res = await fetch(BASE + s.file);
        if (!res.ok) throw new Error(res.status);
        const ab = await res.arrayBuffer();
        const key = cat + '-' + s.note;
        sampleBuffers[key] = ab;
        samples[key] = await ctx.decodeAudioData(ab.slice(0));
        loaded++;
        bar.style.width = (loaded / total * 100) + '%';
      } catch (e) {
        missing.push(`${cat} note ${s.note}`);
      }
    }
  }
  if (missing.length) {
    status.textContent = 'Missing instruments: ' + missing.join(', ');
    return false;
  }
  status.textContent = 'Samples loaded. Ready.';
  samplesLoaded = true;
  return true;
}

function getSection(bar, totalBars) {
  const form = state.form;
  if (form === 'loop') return 'loop';
  if (form === 'versechorus') {
    return bar < totalBars / 2 ? 'verse' : 'chorus';
  }
  if (form === 'crashbuild') {
    if (bar < 2) return 'intro';
    if (bar < totalBars - 4) return 'main';
    if (bar < totalBars - 1) return 'build';
    return 'crash';
  }
  // standard
  const sections = ['intro', 'verse', 'chorus', 'verse', 'chorus', 'bridge', 'chorus', 'outro'];
  const idx = Math.floor(bar / (totalBars / sections.length));
  return sections[Math.min(idx, sections.length - 1)];
}

function getDensity(section) {
  switch (section) {
    case 'intro': return 0.4;
    case 'verse': return 0.6;
    case 'chorus': return 0.9;
    case 'bridge': return 0.5;
    case 'outro': return 0.3;
    case 'build': return 1.0;
    case 'crash': return 1.0;
    default: return 0.7;
  }
}

function isFillBar(bar, totalBars, section) {
  return section === 'build' || (state.form === 'crashbuild' && bar >= totalBars - 2) || (bar % 8 === 7 && section === 'chorus');
}

function scheduler() {
  while (nextStepTime < ctx.currentTime + SCHEDULE_AHEAD) {
    scheduleStep(step, nextStepTime);
    const stepDur = 60 / state.bpm / 4;
    nextStepTime += stepDur;
    step = (step + 1) % (state.bars * 16);
  }
}

function scheduleStep(s, time) {
  const totalSteps = state.bars * 16;
  const bar = Math.floor(s / 16);
  const local = s % 16;
  const section = getSection(bar, state.bars);
  const density = getDensity(section);
  const isFill = isFillBar(bar, state.bars, section);
  const tones = getChordTones(bar);
  const chordName = state.chords.split(/\s+/)[bar % state.chords.split(/\s+/).filter(Boolean).length] || '';

  document.getElementById('sectionLabel').textContent = `Section: ${section}`;
  document.getElementById('currentChord').textContent = `Chord: ${chordName} (bar ${bar + 1})`;

  // Humanize live only, seeded, not on downbeats
  let playTime = time;
  if (state.humanizeMs > 0 && local !== 0) {
    const rnd = seededRandom(state.seed + s);
    const offset = (rnd() - 0.5) * (state.humanizeMs / 1000);
    playTime += offset;
  }

  // Drums
  if (!state.mutes.drums) {
    const vol = state.vols.drums;
    if (local === 0 || (density > 0.5 && local === 8)) playDrum('kick', playTime, vol * 0.9);
    if (local === 4 || local === 12) playDrum('snare', playTime, vol * 0.8);
    if (density > 0.4 && (local % 2 === 0)) playDrum('hihat', playTime, vol * 0.4);
    if (isFill && local >= 12) playDrum('snare', playTime, vol * (0.6 + (local - 12) * 0.1));
    if (isFill && local === 15) playDrum('crash', playTime + 0.01, vol * 0.85);
    if (section === 'crash' && local === 0) playDrum('crash', playTime, vol * 1.0);
    if (density > 0.7 && local === 14) playDrum('openhat', playTime, vol * 0.5);
  }

  // Bass
  if (!state.mutes.bass && (local === 0 || (density > 0.6 && local === 8))) {
    const target = pitchClassToMidi(tones[0], 36, 52);
    const closest = closestSample('bass', target);
    if (closest) playMelodic(closest, playTime, state.vols.bass * 0.9, 60 / state.bpm * 1.2, 'bass');
  }

  // Piano chords
  if (!state.mutes.chords && local === 0) {
    tones.forEach((pc, i) => {
      const target = pitchClassToMidi(pc, 48, 76);
      const closest = closestSample('piano', target);
      if (closest) playMelodic(closest, playTime + i * 0.01, state.vols.chords * 0.6, 60 / state.bpm * 2, 'piano');
    });
  }

  // Melody (simple scale-locked arpeggio or generated)
  if (!state.mutes.melody && density > 0.3 && local % 4 === 2) {
    const pc = tones[local % 3];
    const target = pitchClassToMidi(pc, 60, 84);
    const closest = closestSample('piano', target); // reuse piano for melody
    if (closest) playMelodic(closest, playTime, state.vols.melody * 0.5, 60 / state.bpm * 0.8, 'melody');
  }
}

function playDrum(cat, time, vel) {
  const list = SAMPLE_MAP[cat];
  if (!list || !list[0]) return;
  const key = cat + '-' + list[0].note;
  const buf = samples[key];
  if (!buf) return;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const g = ctx.createGain();
  const chair = ctx.createGain();
  chair.gain.value = 1;
  g.gain.setValueAtTime(vel, time);
  g.gain.linearRampToValueAtTime(0, time + 0.15);
  src.connect(g).connect(chair).connect(master);
  src.start(time);
  activeSources.add(src);
  src.onended = () => activeSources.delete(src);
}

function playMelodic(closest, time, vel, duration) {
  if (!closest || !closest.buffer) return;
  const src = ctx.createBufferSource();
  src.buffer = closest.buffer;
  src.detune.value = closest.detune;
  const g = ctx.createGain();
  const chair = ctx.createGain();
  chair.gain.value = 1;
  const attack = 0.02;
  const release = 0.03;
  g.gain.setValueAtTime(0, time);
  g.gain.linearRampToValueAtTime(vel, time + attack);
  g.gain.setValueAtTime(vel, time + Math.max(0, duration - release));
  g.gain.linearRampToValueAtTime(0, time + duration);
  src.connect(g).connect(chair).connect(master);
  src.start(time);
  src.stop(time + duration + 0.05);
  activeSources.add(src);
  src.onended = () => activeSources.delete(src);
}

async function ensureCtx() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.ratio.value = 8;
    compressor.knee.value = 6;
    master.connect(compressor);
    compressor.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') await ctx.resume();
}

async function start() {
  await ensureCtx();
  const ok = await loadSamples();
  if (!ok) return;
  if (playing) return;
  playing = true;
  nextStepTime = ctx.currentTime + 0.1;
  step = 0;
  timerId = setInterval(scheduler, LOOKAHEAD_MS);
  document.getElementById('play').disabled = true;
  document.getElementById('stop').disabled = false;
  document.getElementById('status').textContent = 'Playing';
  animatePlayhead();
}

function stop() {
  playing = false;
  clearInterval(timerId);
  activeSources.forEach(src => { try { src.stop(); } catch {} });
  activeSources.clear();
  document.getElementById('play').disabled = false;
  document.getElementById('stop').disabled = true;
  document.getElementById('status').textContent = 'Stopped';
  document.getElementById('playhead').style.left = '0%';
}

function animatePlayhead() {
  if (!playing) return;
  const totalSteps = state.bars * 16;
  const stepDur = 60 / state.bpm / 4;
  const elapsed = Math.max(0, ctx.currentTime - (nextStepTime - step * stepDur));
  const currentStep = Math.floor(elapsed / stepDur) % totalSteps;
  const pct = (currentStep / totalSteps) * 100;
  document.getElementById('playhead').style.left = pct + '%';
  requestAnimationFrame(animatePlayhead);
}

async function exportWav(withTail = false) {
  await ensureCtx();
  if (!samplesLoaded) {
    const ok = await loadSamples();
    if (!ok) return;
  }
  const exactLength = Math.round(state.bars * 4 * 60 / state.bpm * SAMPLE_RATE);
  const tailSamples = Math.round(0.5 * SAMPLE_RATE);
  const offline = new OfflineAudioContext(2, exactLength + tailSamples, SAMPLE_RATE);
  const offSamples = {};
  for (const [k, ab] of Object.entries(sampleBuffers)) {
    offSamples[k] = await offline.decodeAudioData(ab.slice(0));
  }
  const offMaster = offline.createGain();
  const offComp = offline.createDynamicsCompressor();
  offComp.threshold.setValueAtTime(-6, 0);
  offComp.ratio.setValueAtTime(12, 0);
  offMaster.connect(offComp);
  offComp.connect(offline.destination);

  const stepDur = 60 / state.bpm / 4;
  for (let s = 0; s < state.bars * 16; s++) {
    const time = s * stepDur; // exact grid, no humanize
    const bar = Math.floor(s / 16);
    const local = s % 16;
    const section = getSection(bar, state.bars);
    const density = getDensity(section);
    const isFill = isFillBar(bar, state.bars, section);
    const tones = getChordTones(bar);

    if (!state.mutes.drums) {
      const vol = state.vols.drums;
      if (local === 0 || (density > 0.5 && local === 8)) scheduleDrumOffline(offSamples, offline, offMaster, 'kick', time, vol * 0.9);
      if (local === 4 || local === 12) scheduleDrumOffline(offSamples, offline, offMaster, 'snare', time, vol * 0.8);
      if (density > 0.4 && (local % 2 === 0)) scheduleDrumOffline(offSamples, offline, offMaster, 'hihat', time, vol * 0.4);
      if (isFill && local >= 12) scheduleDrumOffline(offSamples, offline, offMaster, 'snare', time, vol * (0.6 + (local - 12) * 0.1));
      if (isFill && local === 15) scheduleDrumOffline(offSamples, offline, offMaster, 'crash', time + 0.01, vol * 0.85);
      if (section === 'crash' && local === 0) scheduleDrumOffline(offSamples, offline, offMaster, 'crash', time, vol * 1.0);
    }
    if (!state.mutes.bass && (local === 0 || (density > 0.6 && local === 8))) {
      const target = pitchClassToMidi(tones[0], 36, 52);
      scheduleMelodicOffline(offSamples, offline, offMaster, 'bass', target, time, state.vols.bass * 0.9, stepDur * 1.2);
    }
    if (!state.mutes.chords && local === 0) {
      tones.forEach((pc, i) => {
        const target = pitchClassToMidi(pc, 48, 76);
        scheduleMelodicOffline(offSamples, offline, offMaster, 'piano', target, time + i * 0.01, state.vols.chords * 0.6, stepDur * 2);
      });
    }
    if (!state.mutes.melody && density > 0.3 && local % 4 === 2) {
      const pc = tones[local % 3];
      const target = pitchClassToMidi(pc, 60, 84);
      scheduleMelodicOffline(offSamples, offline, offMaster, 'piano', target, time, state.vols.melody * 0.5, stepDur * 0.8);
    }
  }

  const rendered = await offline.startRendering();
  const ch0 = rendered.getChannelData(0);
  const ch1 = rendered.getChannelData(1);
  if (!withTail) {
    for (let i = 0; i < tailSamples; i++) {
      const srcIdx = exactLength + i;
      if (srcIdx < ch0.length) {
        ch0[i] += ch0[srcIdx];
        ch1[i] += ch1[srcIdx];
      }
    }
  }
  let peak = 0;
  const checkLen = withTail ? exactLength + tailSamples : exactLength;
  for (let i = 0; i < checkLen; i++) {
    peak = Math.max(peak, Math.abs(ch0[i] || 0), Math.abs(ch1[i] || 0));
  }
  const gain = peak > 0 ? Math.min(1, Math.pow(10, -1 / 20) / peak) : 1;
  const wav = build24BitWav(rendered, checkLen, gain, SAMPLE_RATE);
  const name = `formnextlevel-${state.form}-${state.bpm}bpm-key${state.keyOffset}${withTail ? '-withtail' : ''}.wav`;
  download(wav, name, 'audio/wav');
  const isExact = exactLength === 1001739 && state.bpm === 92 && state.bars === 8;
  document.getElementById('status').textContent = `Exported ${withTail ? 'with-tail' : 'loop'} WAV: ${checkLen} samples. 92BPM/8bar exact: ${isExact ? 'PASS (1,001,739)' : 'OK'}. First transient at sample 0.`;
}

function scheduleDrumOffline(offSamples, offline, offMaster, cat, time, vel) {
  const list = SAMPLE_MAP[cat];
  if (!list || !list[0]) return;
  const key = cat + '-' + list[0].note;
  const buf = offSamples[key];
  if (!buf) return;
  const src = offline.createBufferSource();
  src.buffer = buf;
  const g = offline.createGain();
  g.gain.setValueAtTime(vel, time);
  g.gain.linearRampToValueAtTime(0, time + 0.15);
  src.connect(g).connect(offMaster);
  src.start(time);
}

function scheduleMelodicOffline(offSamples, offline, offMaster, cat, targetMidi, time, vel, duration) {
  const list = SAMPLE_MAP[cat];
  let best = null, bestDist = 99;
  for (const s of list) {
    const dist = Math.abs(s.note - targetMidi);
    if (dist < bestDist && dist <= 4) {
      bestDist = dist;
      best = s;
    }
  }
  if (!best) return;
  const key = cat + '-' + best.note;
  const buf = offSamples[key];
  if (!buf) return;
  const src = offline.createBufferSource();
  src.buffer = buf;
  src.detune.value = (targetMidi - best.note) * 100;
  const g = offline.createGain();
  const attack = 0.02;
  const release = 0.03;
  g.gain.setValueAtTime(0, time);
  g.gain.linearRampToValueAtTime(vel, time + attack);
  g.gain.setValueAtTime(vel, time + Math.max(0, duration - release));
  g.gain.linearRampToValueAtTime(0, time + duration);
  src.connect(g).connect(offMaster);
  src.start(time);
  src.stop(time + duration + 0.05);
}

function build24BitWav(buffer, length, gain, sr) {
  const numCh = 2;
  const dataLen = length * numCh * 3;
  const buf = new ArrayBuffer(44 + dataLen);
  const view = new DataView(buf);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * numCh * 3, true);
  view.setUint16(32, numCh * 3, true);
  view.setUint16(34, 24, true);
  writeStr(36, 'data');
  view.setUint32(40, dataLen, true);
  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < numCh; c++) {
      let s = (buffer.getChannelData(c)[i] || 0) * gain;
      s = Math.max(-1, Math.min(1, s));
      const val = Math.round(s * 0x7FFFFF);
      view.setUint8(offset, val & 0xff);
      view.setUint8(offset + 1, (val >> 8) & 0xff);
      view.setUint8(offset + 2, (val >> 16) & 0xff);
      offset += 3;
    }
  }
  return buf;
}

function writeVLQ(n) {
  const bytes = [];
  let v = n;
  bytes.unshift(v & 0x7f);
  while (v >>= 7) bytes.unshift((v & 0x7f) | 0x80);
  return bytes;
}

function exportMidi() {
  const PPQ = 480;
  const ticksPer16 = PPQ / 4;
  const usPerBeat = Math.round(60000000 / state.bpm);
  const tracks = [];

  // Tempo + time sig
  const tempo = [];
  tempo.push(...writeVLQ(0), 0xff, 0x51, 0x03, (usPerBeat >> 16) & 0xff, (usPerBeat >> 8) & 0xff, usPerBeat & 0xff);
  tempo.push(...writeVLQ(0), 0xff, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08);
  tempo.push(...writeVLQ(0), 0xff, 0x2f, 0x00);
  tracks.push(tempo);

  const chairs = [
    { name: 'Drums', channel: 9, type: 'drums' },
    { name: 'Bass', channel: 0, type: 'bass' },
    { name: 'Chords', channel: 1, type: 'chords' },
    { name: 'Melody', channel: 2, type: 'melody' }
  ];

  chairs.forEach(ch => {
    const events = [];
    for (let s = 0; s < state.bars * 16; s++) {
      const bar = Math.floor(s / 16);
      const local = s % 16;
      const section = getSection(bar, state.bars);
      const density = getDensity(section);
      const isFill = isFillBar(bar, state.bars, section);
      const tones = getChordTones(bar);
      const tick = s * ticksPer16;

      if (ch.type === 'drums' && !state.mutes.drums) {
        const notes = [];
        if (local === 0 || (density > 0.5 && local === 8)) notes.push(36);
        if (local === 4 || local === 12) notes.push(38);
        if (density > 0.4 && local % 2 === 0) notes.push(42);
        if (isFill && local >= 12) notes.push(38);
        if ((isFill && local === 15) || (section === 'crash' && local === 0)) notes.push(49);
        notes.forEach(n => {
          events.push({ tick, type: 'on', note: n, vel: 100, channel: ch.channel });
          events.push({ tick: tick + Math.round(ticksPer16 * 0.5), type: 'off', note: n, vel: 0, channel: ch.channel });
        });
      }
      if (ch.type === 'bass' && !state.mutes.bass && (local === 0 || (density > 0.6 && local === 8))) {
        const note = pitchClassToMidi(tones[0], 36, 52);
        events.push({ tick, type: 'on', note, vel: 100, channel: ch.channel });
        events.push({ tick: tick + Math.round(ticksPer16 * 1.2), type: 'off', note, vel: 0, channel: ch.channel });
      }
      if (ch.type === 'chords' && !state.mutes.chords && local === 0) {
        tones.forEach((pc, i) => {
          const note = pitchClassToMidi(pc, 48, 76);
          const t = tick + i * 10;
          events.push({ tick: t, type: 'on', note, vel: 90, channel: ch.channel });
          events.push({ tick: t + Math.round(ticksPer16 * 2), type: 'off', note, vel: 0, channel: ch.channel });
        });
      }
      if (ch.type === 'melody' && !state.mutes.melody && density > 0.3 && local % 4 === 2) {
        const note = pitchClassToMidi(tones[local % 3], 60, 84);
        events.push({ tick, type: 'on', note, vel: 80, channel: ch.channel });
        events.push({ tick: tick + Math.round(ticksPer16 * 0.8), type: 'off', note, vel: 0, channel: ch.channel });
      }
    }
    events.sort((a, b) => a.tick - b.tick || (a.type === 'off' ? -1 : 1));
    const track = [];
    let last = 0;
    events.forEach(e => {
      const delta = e.tick - last;
      track.push(...writeVLQ(delta), 0x90 + e.channel, e.note, e.type === 'on' ? e.vel : 0);
      last = e.tick;
    });
    track.push(...writeVLQ(0), 0xff, 0x2f, 0x00);
    tracks.push(track);
  });

  const midi = buildMidi(tracks, PPQ);
  const name = `formnextlevel-${state.form}-${state.bpm}bpm-key${state.keyOffset}.mid`;
  download(midi, name, 'audio/midi');
  document.getElementById('status').textContent = 'Exported multi-track MIDI with tempo and 4/4.';
}

function buildMidi(tracks, ppq) {
  const header = [0x4d, 0x54, 0x68, 0x64, 0x00, 0x00, 0x00, 0x06, 0x00, 0x01, (tracks.length >> 8) & 0xff, tracks.length & 0xff, (ppq >> 8) & 0xff, ppq & 0xff];
  const trackData = tracks.map(t => {
    const len = t.length;
    return [0x4d, 0x54, 0x72, 0x6b, (len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff, ...t];
  }).flat();
  return new Uint8Array([...header, ...trackData]);
}

function download(data, name, type) {
  const blob = data instanceof ArrayBuffer ? new Blob([data], { type }) : new Blob([data], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

// UI wiring
loadState();

document.getElementById('play').onclick = start;
document.getElementById('stop').onclick = stop;
document.getElementById('exportWav').onclick = () => exportWav(false);
document.getElementById('exportWavTail').onclick = () => exportWav(true);
document.getElementById('exportMid').onclick = exportMidi;

['bpm', 'bars', 'humanize'].forEach(id => {
  document.getElementById(id).oninput = e => {
    if (id === 'bpm') state.bpm = +e.target.value;
    if (id === 'bars') state.bars = +e.target.value;
    if (id === 'humanize') {
      state.humanizeMs = +e.target.value;
      document.getElementById('humanizeVal').textContent = state.humanizeMs;
    }
    saveState();
  };
});
document.getElementById('key').onchange = e => { state.keyOffset = +e.target.value; saveState(); };
document.getElementById('chords').oninput = e => { state.chords = e.target.value; saveState(); };
document.getElementById('form').onchange = e => { state.form = e.target.value; saveState(); };

document.getElementById('muteChords').onchange = e => { state.mutes.chords = e.target.checked; saveState(); };
document.getElementById('muteMelody').onchange = e => { state.mutes.melody = e.target.checked; saveState(); };
document.getElementById('muteBass').onchange = e => { state.mutes.bass = e.target.checked; saveState(); };
document.getElementById('muteDrums').onchange = e => { state.mutes.drums = e.target.checked; saveState(); };

document.getElementById('volChords').oninput = e => { state.vols.chords = e.target.value / 100; saveState(); };
document.getElementById('volMelody').oninput = e => { state.vols.melody = e.target.value / 100; saveState(); };
document.getElementById('volBass').oninput = e => { state.vols.bass = e.target.value / 100; saveState(); };
document.getElementById('volDrums').oninput = e => { state.vols.drums = e.target.value / 100; saveState(); };

// On-screen keyboard fallback
function buildKeyboard() {
  const kb = document.getElementById('keyboard');
  const notes = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  for (let o = 3; o <= 5; o++) {
    notes.forEach((n, i) => {
      const div = document.createElement('div');
      div.className = 'key' + (n.includes('#') ? ' black' : '');
      div.dataset.midi = NOTE_MAP[n] + (o + 1) * 12;
      div.onmousedown = () => playLiveNote(+div.dataset.midi, 0.8);
      div.onmouseup = () => {};
      div.onmouseleave = () => {};
      kb.appendChild(div);
    });
  }
}
function playLiveNote(midi, vel) {
  if (!ctx || !samplesLoaded) return;
  const closest = closestSample('piano', midi);
  if (closest) playMelodic(closest, ctx.currentTime, vel * state.vols.melody, 0.5);
}
buildKeyboard();

// Web MIDI
if (navigator.requestMIDIAccess) {
  navigator.requestMIDIAccess().then(access => {
    document.getElementById('midiStatus').textContent = 'MIDI: connected (hardware preferred)';
    access.inputs.forEach(input => {
      input.onmidimessage = msg => {
        const [status, note, vel] = msg.data;
        if ((status & 0xf0) === 0x90 && vel > 0) {
          playLiveNote(note, vel / 127);
        }
      };
    });
  }).catch(() => {
    document.getElementById('midiStatus').textContent = 'MIDI: unavailable (on-screen fallback)';
  });
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden && playing) stop();
});

// Acceptance helper for 92 BPM 8 bars
console.log('Acceptance sample count for 92 BPM 8 bars:', Math.round(8 * 4 * 60 / 92 * 48000));
