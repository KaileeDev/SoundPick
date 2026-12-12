import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

export type SleepSetting = 'end' | number;
export type SleepTimer = { kind: 'end' } | { kind: 'time'; deadline: number; minutes: number } | null;

export function useSleepTimer(pause: () => void, notify: (message: string) => void) {
  const [sleep, update] = useState<SleepTimer>(null);
  const live = useRef<SleepTimer>(null);
  const setSleep = useCallback((minutes: SleepSetting) => {
    const plan: SleepTimer = minutes === 'end' ? { kind: 'end' }
      : minutes > 0 ? { kind: 'time', minutes, deadline: Date.now() + minutes * 60000 } : null;
    live.current = plan;
    update(plan);
  }, []);
  const expire = useCallback((finished: boolean) => {
    const plan = live.current;
    if (!plan || (plan.kind === 'end' ? !finished : Date.now() < plan.deadline)) return false;
    setSleep(0);
    pause();
    notify('定时关闭已结束播放');
    return true;
  }, [notify, pause, setSleep]);
  useEffect(() => {
    if (sleep?.kind !== 'time') return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      clearTimeout(timer);
      if (live.current !== sleep || expire(false)) return;
      timer = setTimeout(schedule, Math.max(1, sleep.deadline - Date.now()));
    };
    schedule();
    const listener = AppState.addEventListener('change', state => { if (state === 'active') schedule(); });
    return () => { clearTimeout(timer); listener.remove(); };
  }, [expire, sleep]);
  return { sleep, setSleep, expire };
}
