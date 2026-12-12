"""Generate six original, reproducible ambient demo compositions. No sampled music."""
import array, math, os, random, subprocess, wave
from pathlib import Path

root = Path(__file__).resolve().parents[1] / 'mobile/assets/audio'
root.mkdir(parents=True, exist_ok=True)
rate, duration = 22050, 48
arrangements = {
    'coast': [60, 67, 69, 65], 'forest': [57, 60, 65, 64],
    'morning': [65, 60, 67, 69], 'mountain': [55, 62, 60, 65],
    'night': [57, 64, 60, 62], 'meadow': [60, 65, 67, 62],
}
for seed, (name, roots) in enumerate(arrangements.items()):
    random.seed(seed)
    signal = [0.0] * (rate * duration)
    def note(midi, start, length, gain, bright=False):
        freq = 440 * 2 ** ((midi - 69) / 12)
        start_i, count = int(start * rate), int(length * rate)
        for i in range(min(count, len(signal) - start_i)):
            t = i / rate
            env = min(t / .06, 1) * math.exp(-t / (1.8 if bright else 3.5)) * min((length-t)/.5, 1)
            value = math.sin(2 * math.pi * freq * t) + .22 * math.sin(2 * math.pi * freq * 2 * t)
            signal[start_i+i] += gain * env * value
    for bar in range(8):
        base = roots[bar % 4]
        for j, step in enumerate([0, 7, 12, 16]):
            note(base + step - 12, bar * 6 + j * .035, 8, .065)
        for beat, step in enumerate([12, 19, 16, 24, 19, 16, 12, 7]):
            note(base + step, bar * 6 + beat * .75, 2.8, .065 if beat % 2 == 0 else .045, True)
    for i in range(len(signal)-1, int(rate*.34), -1):
        signal[i] += .25 * signal[i-int(rate*.34)]
    peak = max(abs(v) for v in signal)
    samples = array.array('h', (int(v/peak * 24500 * min(i/rate/1.5, 1, (duration-i/rate)/3)) for i, v in enumerate(signal)))
    wav = root / f'{name}.wav'
    with wave.open(str(wav), 'w') as f:
        f.setnchannels(1); f.setsampwidth(2); f.setframerate(rate); f.writeframes(samples.tobytes())
    print(f'Generated {name}.wav (48 seconds)', flush=True)
