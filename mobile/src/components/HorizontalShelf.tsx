import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { Platform, ScrollView, ScrollViewProps } from 'react-native';
import { useTheme } from '../state/ThemeContext';

type Props = ScrollViewProps & { step?: number; resetKey?: string | number };

/** Native touch scrolling plus mouse dragging on web, with click/drag separation. */
export function HorizontalShelf({ children, step, resetKey, ...props }: Props) {
  const scroll = useRef<React.ElementRef<typeof ScrollView>>(null), { reduceMotion } = useTheme();
  const offset = useRef(0), previous = useRef({ step, resetKey });
  useLayoutEffect(() => {
    const before = previous.current;
    const page = before.step ? Math.round(offset.current / before.step) : 0;
    const target = before.resetKey !== resetKey ? 0 : step ? page * step : offset.current;
    previous.current = { step, resetKey }; offset.current = target;
    const frame = requestAnimationFrame(() => scroll.current?.scrollTo({ x: target, animated: false }));
    return () => cancelAnimationFrame(frame);
  }, [step, resetKey]);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const element = scroll.current?.getNativeScrollRef() as unknown as HTMLElement | null;
    if (!element) return;
    element.dataset.horizontalShelf = 'true';
    element.tabIndex = 0;
    element.setAttribute('role', 'region');
    let drag: { id: number; x: number; y: number; offset: number; active: boolean } | null = null;
    let suppressClickUntil = 0;
    let settle: ReturnType<typeof setTimeout> | undefined;
    // RN Web decorates this DOM node's scrollTo with the RN { x, animated } API.
    const moveTo = (left: number) => scroll.current?.scrollTo({ x: left, animated: !reduceMotion });
    const snap = (animated = !reduceMotion) => {
      if (!step || drag?.active) return;
      if (!element.clientWidth) return;
      const target = Math.max(0, Math.min(element.scrollWidth - element.clientWidth, Math.round(element.scrollLeft / step) * step));
      if (Math.abs(target - element.scrollLeft) > 1) scroll.current?.scrollTo({ x: target, animated });
    };
    const scrolled = () => { offset.current = element.scrollLeft; clearTimeout(settle); settle = setTimeout(() => snap(), 150); };
    const focus = () => { clearTimeout(settle); settle = setTimeout(() => snap(false), 150); };
    let measuredWidth = element.clientWidth;
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (element.clientWidth === measuredWidth) return;
      measuredWidth = element.clientWidth;
      if (measuredWidth) focus();
    });
    observer?.observe(element);
    const down = (event: PointerEvent) => {
      clearTimeout(settle);
      suppressClickUntil = 0;
      if (event.pointerType !== 'mouse' || event.button !== 0 || element.scrollWidth <= element.clientWidth) return;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, offset: element.scrollLeft, active: false };
    };
    const move = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.id) return;
      if (event.buttons !== 1) { drag = null; delete element.dataset.dragging; return; }
      const x = event.clientX - drag.x, y = event.clientY - drag.y;
      if (!drag.active) {
        if (Math.abs(y) > 8 && Math.abs(y) > Math.abs(x)) { drag = null; return; }
        if (Math.abs(x) < 7) return;
        drag.active = true;
        element.setPointerCapture(event.pointerId);
        element.dataset.dragging = 'true';
      }
      event.preventDefault();
      element.scrollLeft = drag.offset - x;
    };
    const finish = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.id) return;
      const active = drag.active;
      drag = null; delete element.dataset.dragging;
      if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId);
      if (!active) return;
      suppressClickUntil = Date.now() + 350;
      snap();
    };
    const cancel = () => { drag = null; delete element.dataset.dragging; };
    const click = (event: MouseEvent) => {
      if (event.detail === 0 || Date.now() >= suppressClickUntil) return;
      event.preventDefault(); event.stopPropagation();
    };
    const preventImageDrag = (event: DragEvent) => event.preventDefault();
    const key = (event: KeyboardEvent) => {
      if (event.target !== element || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      moveTo(element.scrollLeft + (event.key === 'ArrowRight' ? 1 : -1) * (step || element.clientWidth * .85));
    };
    element.addEventListener('pointerdown', down);
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', finish);
    element.addEventListener('pointercancel', cancel);
    element.addEventListener('click', click, true);
    element.addEventListener('dragstart', preventImageDrag);
    element.addEventListener('keydown', key);
    element.addEventListener('scroll', scrolled, { passive: true });
    element.addEventListener('focusin', focus);
    const frame = requestAnimationFrame(() => snap(false));
    return () => {
      element.removeEventListener('pointerdown', down);
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', finish);
      element.removeEventListener('pointercancel', cancel);
      element.removeEventListener('click', click, true);
      element.removeEventListener('dragstart', preventImageDrag);
      element.removeEventListener('keydown', key);
      element.removeEventListener('scroll', scrolled);
      element.removeEventListener('focusin', focus);
      observer?.disconnect(); cancelAnimationFrame(frame);
      clearTimeout(settle);
      delete element.dataset.horizontalShelf; delete element.dataset.dragging;
    };
  }, [step, reduceMotion]);
  return <ScrollView {...props} ref={scroll} onScroll={event => { offset.current = event.nativeEvent.contentOffset.x; props.onScroll?.(event); }} scrollEventThrottle={props.scrollEventThrottle ?? 16} horizontal nestedScrollEnabled directionalLockEnabled showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" decelerationRate={step ? 'fast' : 'normal'} snapToAlignment="start" snapToInterval={step}>{children}</ScrollView>;
}
