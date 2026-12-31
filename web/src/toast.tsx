import { X } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";

/**
 * One short message at the bottom of the screen. With an Undo it stays until she uses it, closes
 * it or moves to another page: nobody should have to race a timer. Without one it leaves by itself.
 */
type Message = { id: number; label: string; undo?: string };

let current: Message | null = null;
let count = 0;
const listeners = new Set<() => void>();

function set(message: Message | null) {
  current = message;
  listeners.forEach((tell) => tell());
}
export const say = (label: string, undo?: string) => set({ id: ++count, label, undo });
export const hush = () => set(null);

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

export function Toast({ onUndo }: { onUndo: (token: string) => void }) {
  const message = useSyncExternalStore(subscribe, () => current);
  useEffect(() => {
    if (!message || message.undo) return;
    const timer = setTimeout(hush, 6000);
    return () => clearTimeout(timer);
  }, [message]);
  return (
    <div className="toast-place" role="status">
      {message && (
        <div className="toast" key={message.id}>
          <span>{message.label}</span>
          {message.undo && <button type="button" className="undo" onClick={() => { hush(); onUndo(message.undo!); }}>Undo</button>}
          <button type="button" className="icon-button" aria-label="Dismiss" onClick={hush}><X size={18} /></button>
        </div>
      )}
    </div>
  );
}
