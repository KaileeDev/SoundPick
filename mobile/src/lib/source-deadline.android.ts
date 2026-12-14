import { requireOptionalNativeModule } from 'expo-modules-core';

const bridge = requireOptionalNativeModule<{
  waitForDeadline?: (id: number, delay: number) => Promise<boolean>;
  cancelDeadline: (id: number) => Promise<void>;
}>('SoundPickSource');
let sequence = 0;

// Android can suspend React timers while the audio service keeps playing.
// The native completion reaches JS without waiting for a new Activity frame.
export function sourceDeadline(action: () => void, delay: number) {
  if (!bridge?.waitForDeadline) {
    const timer = setTimeout(action, delay);
    return () => clearTimeout(timer);
  }
  const id = ++sequence;
  let active = true;
  const fire = () => {
    if (!active) return;
    active = false;
    action();
  };
  void bridge.waitForDeadline(id, Math.ceil(delay)).then(elapsed => { if (elapsed) fire(); }, fire);
  return () => {
    if (!active) return;
    active = false;
    void bridge.cancelDeadline(id).catch(() => {});
  };
}
