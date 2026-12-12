import React, { useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import type { SliderProps } from '@react-native-community/slider';

const adjustmentKeys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);
const css = `
.yxl-slider { appearance:none; -webkit-appearance:none; background:transparent; padding:0; border:0; cursor:pointer; }
.yxl-slider::-webkit-slider-runnable-track { height:4px; border-radius:99px; background:linear-gradient(to right,var(--slider-fill) 0%,var(--slider-fill) var(--slider-progress),var(--slider-track) var(--slider-progress),var(--slider-track) 100%); }
.yxl-slider::-webkit-slider-thumb { appearance:none; -webkit-appearance:none; width:16px; height:16px; margin-top:-6px; border:0; border-radius:50%; background:var(--slider-thumb); }
.yxl-slider::-moz-range-track { height:4px; border-radius:99px; background:var(--slider-track); }
.yxl-slider::-moz-range-progress { height:4px; border-radius:99px; background:var(--slider-fill); }
.yxl-slider::-moz-range-thumb { width:16px; height:16px; border:0; border-radius:50%; background:var(--slider-thumb); }
.yxl-slider:focus-visible { outline:2px solid var(--slider-thumb); outline-offset:4px; border-radius:4px; }
.yxl-slider:disabled { opacity:.4; cursor:default; }
.yxl-slider[data-testid="immersive-player-seek"]::-webkit-slider-runnable-track { height:2px; }
.yxl-slider[data-testid="immersive-player-seek"]::-moz-range-track, .yxl-slider[data-testid="immersive-player-seek"]::-moz-range-progress { height:2px; }
.yxl-slider[data-testid="immersive-player-seek"]::-webkit-slider-thumb { width:10px; height:10px; margin-top:-4px; }
.yxl-slider[data-testid="immersive-player-seek"]::-moz-range-thumb { width:10px; height:10px; }
`;

/** Native range controls calculate pointer positions against the current layout. */
export default function PlatformSlider({
  value = 0, minimumValue = 0, maximumValue = 1, lowerLimit, upperLimit, step = 0,
  minimumTrackTintColor = '#111111', maximumTrackTintColor = '#E5E5E5', thumbTintColor,
  accessibilityLabel, accessibilityHint, accessibilityValue, accessibilityState,
  disabled = false, inverted = false, testID, style, onSlidingStart, onSlidingComplete, onValueChange, onSlidingCancel,
}: SliderProps & { onSlidingCancel?: () => void }) {
  const [draft, setDraft] = useState<number | null>(null);
  const interacting = useRef(false);
  const min = Math.max(minimumValue, lowerLimit ?? minimumValue);
  const max = Math.max(min, Math.min(maximumValue, upperLimit ?? maximumValue));
  const clamp = (n: number) => Math.max(min, Math.min(max, Number.isFinite(n) ? n : min));
  const shown = clamp(draft ?? value);
  const begin = (input: HTMLInputElement) => {
    if (interacting.current) return;
    interacting.current = true;
    setDraft(clamp(input.valueAsNumber));
    onSlidingStart?.(clamp(input.valueAsNumber));
  };
  const complete = (input: HTMLInputElement) => {
    if (!interacting.current) return;
    interacting.current = false;
    onSlidingComplete?.(clamp(input.valueAsNumber));
    setDraft(null);
  };
  const inputStyle = {
    width: '100%', height: 18, minWidth: 0, margin: 0,
    ...StyleSheet.flatten(style),
    direction: inverted ? 'rtl' : 'ltr',
    '--slider-fill': minimumTrackTintColor,
    '--slider-track': maximumTrackTintColor,
    '--slider-thumb': thumbTintColor ?? minimumTrackTintColor,
    '--slider-progress': `${max > min ? (shown - min) / (max - min) * 100 : 0}%`,
  } as React.CSSProperties;

  return <><style>{css}</style><input
    type="range" className="yxl-slider" data-testid={testID}
    aria-label={accessibilityLabel} aria-description={accessibilityHint} aria-valuetext={accessibilityValue?.text}
    min={min} max={max} step={step > 0 ? step : 'any'} value={shown}
    disabled={disabled || accessibilityState?.disabled} style={inputStyle}
    onPointerDown={event => {
      if (event.button !== 0) return;
      begin(event.currentTarget);
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerUp={event => complete(event.currentTarget)}
    onPointerCancel={() => {
      interacting.current = false;
      setDraft(null);
      // Drop the parent preview as well, without committing a seek.
      onSlidingCancel?.();
    }}
    onLostPointerCapture={event => complete(event.currentTarget)}
    onKeyDown={event => { if (adjustmentKeys.has(event.key)) begin(event.currentTarget); }}
    onKeyUp={event => { if (adjustmentKeys.has(event.key)) complete(event.currentTarget); }}
    onBlur={event => complete(event.currentTarget)}
    onChange={event => {
      const next = clamp(event.currentTarget.valueAsNumber);
      setDraft(next);
      onValueChange?.(next);
      // Assistive technology can change a range without a pointer or key sequence.
      if (!interacting.current) { onSlidingComplete?.(next); setDraft(null); }
    }}
  /></>;
}
