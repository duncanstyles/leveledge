// audio.js

export let audioCtx; 
export let oscillator = null; 
export let gainNode = null; 
export let isAudioInitialized = false; 
export let isSoundEnabled = true;

// Helper to toggle state safely from main.js
export function toggleSoundState(enabled) {
    isSoundEnabled = enabled;
    if (isAudioInitialized && audioCtx) {
        if (!isSoundEnabled && audioCtx.state === 'running') {
            audioCtx.suspend().catch(() => {});
        } else if (isSoundEnabled && audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
        }
    }
}

export function initAudio() {
    if (!isAudioInitialized) { 
        audioCtx = new (window.AudioContext || window.webkitAudioContext)(); 
        isAudioInitialized = true;
    }
    if (isSoundEnabled && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
    }
}

export function playBeep(freq, duration) {
    if (!audioCtx || !isSoundEnabled) return; 
    let beepOsc = audioCtx.createOscillator(); let beepGain = audioCtx.createGain();
    beepOsc.connect(beepGain); beepGain.connect(audioCtx.destination); beepOsc.type = 'sine'; beepOsc.frequency.value = freq;
    beepGain.gain.setValueAtTime(0.5, audioCtx.currentTime); beepGain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + duration); beepOsc.start(); beepOsc.stop(audioCtx.currentTime + duration);
}

export function playDoubleBeep() {
    if (!audioCtx || !isSoundEnabled) return; let now = audioCtx.currentTime;
    let osc1 = audioCtx.createOscillator(); let gain1 = audioCtx.createGain(); osc1.connect(gain1); gain1.connect(audioCtx.destination); osc1.type = 'sine'; osc1.frequency.value = 600;
    gain1.gain.setValueAtTime(0.5, now); gain1.gain.exponentialRampToValueAtTime(0.01, now + 0.15); osc1.start(now); osc1.stop(now + 0.15);
    let osc2 = audioCtx.createOscillator(); let gain2 = audioCtx.createGain(); osc2.connect(gain2); gain2.connect(audioCtx.destination); osc2.type = 'sine'; osc2.frequency.value = 1200;
    gain2.gain.setValueAtTime(0.5, now + 0.15); gain2.gain.exponentialRampToValueAtTime(0.01, now + 0.35); osc2.start(now + 0.15); osc2.stop(now + 0.35);
}

export function playTick(freq, duration) {
    if (!audioCtx || !isSoundEnabled) return; let tickOsc = audioCtx.createOscillator(); let tickGain = audioCtx.createGain();
    tickOsc.connect(tickGain); tickGain.connect(audioCtx.destination); tickOsc.type = 'square'; tickOsc.frequency.value = freq;
    tickGain.gain.setValueAtTime(0.6, audioCtx.currentTime); tickGain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + duration); tickOsc.start(); tickOsc.stop(audioCtx.currentTime + duration);
}

export function playSuccessSound() {
    if (!audioCtx || !isSoundEnabled) return; 
    let now = audioCtx.currentTime;
    // Play a pleasant, quick C-Major chord (C5, E5, G5)
    [523.25, 659.25, 783.99].forEach((freq, i) => {
        let osc = audioCtx.createOscillator(); 
        let gain = audioCtx.createGain();
        osc.connect(gain); gain.connect(audioCtx.destination); 
        osc.type = 'sine'; osc.frequency.value = freq;
        gain.gain.setValueAtTime(0, now); 
        gain.gain.linearRampToValueAtTime(0.3, now + 0.05); 
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.4 + (i * 0.1)); 
        osc.start(now); osc.stop(now + 0.5 + (i * 0.1));
    });
}

export function playBombSound(slowMo = false) {
    // Crisp croquet ball roquet clack (keeps exported name for backward compatibility)
    if (!audioCtx || !isSoundEnabled) return;
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    const pitchScale = slowMo ? 0.72 : 1.0;
    const decayScale = slowMo ? 1.55 : 1.0;

    // 1. Primary composite-ball woody resonance (~1.65 kHz & ~2.55 kHz overtone)
    [
        { freq: 1650 * pitchScale, peak: 0.65, decay: 0.048 * decayScale },
        { freq: 2580 * pitchScale, peak: 0.42, decay: 0.032 * decayScale },
        { freq: 520  * pitchScale, peak: 0.35, decay: 0.035 * decayScale }
    ].forEach(({ freq, peak, decay }) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.78, now + decay);

        gain.gain.setValueAtTime(peak, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + decay);

        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + decay + 0.005);
    });

    // 2. Crisp 14 ms high-passed contact transient ("click")
    const clickDur = 0.016 * decayScale;
    const bufferSize = Math.max(64, Math.floor(audioCtx.sampleRate * clickDur));
    const noiseBuffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
        output[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.25));
    }

    const noise = audioCtx.createBufferSource();
    noise.buffer = noiseBuffer;

    const hp = audioCtx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(2400 * pitchScale, now);
    hp.Q.setValueAtTime(1.8, now);

    const noiseGain = audioCtx.createGain();
    noiseGain.gain.setValueAtTime(0.85, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + clickDur);

    noise.connect(hp);
    hp.connect(noiseGain);
    noiseGain.connect(audioCtx.destination);
    noise.start(now);
    noise.stop(now + clickDur + 0.005);
}

export const playClackSound = playBombSound;