import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

// Only gate visual work. Native playback, completion, interruption and
// sleep deadlines must keep receiving events while the screen is off.
function subscribe(notify: () => void) {
  const listener = AppState.addEventListener('change', notify);
  return () => listener.remove();
}

function visible() {
  return AppState.currentState !== 'background';
}

export function useForeground() {
  return useSyncExternalStore(subscribe, visible, () => true);
}
