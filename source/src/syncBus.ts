type Listener = () => void;
const listeners = new Set<Listener>();

export function onLocalDataChanged(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function noteLocalDataChanged(): void {
  for (const fn of listeners) fn();
}
