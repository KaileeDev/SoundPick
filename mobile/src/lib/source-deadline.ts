export function sourceDeadline(action: () => void, delay: number) {
  const timer = setTimeout(action, delay);
  return () => clearTimeout(timer);
}
