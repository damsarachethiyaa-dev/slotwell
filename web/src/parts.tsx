import { X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";

const ToastContext = createContext<(text: string) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function Toasts({ children }: { children: ReactNode }) {
  const [text, setText] = useState("");
  const timer = useRef(0);
  const show = useCallback((next: string) => {
    clearTimeout(timer.current);
    setText(next);
    timer.current = window.setTimeout(() => setText(""), 5000);
  }, []);
  return (
    <ToastContext value={show}>
      {children}
      <div className="toast" role="status" data-open={!!text || undefined}>{text}</div>
    </ToastContext>
  );
}

/** Runs something that can fail, and keeps the button quiet until it is finished. */
export function useAction<A extends unknown[]>(work: (...args: A) => Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (...args: A) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work(...args);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}

export function Field({ label, hint, children, ...input }: { label: string; hint?: string; children?: ReactNode } & ComponentProps<"input">) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children ?? <input id={id} aria-describedby={hint ? `${id}-hint` : undefined} {...input} />}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
    </div>
  );
}

export function Area({ label, ...area }: { label: string } & ComponentProps<"textarea">) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <textarea id={id} rows={3} {...area} />
    </div>
  );
}

export function Select({ label, hint, children, ...select }: { label: string; hint?: string } & ComponentProps<"select">) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} {...select}>{children}</select>
      {hint && <small>{hint}</small>}
    </div>
  );
}

export const ErrorLine = ({ children }: { children: ReactNode }) => (children ? <p className="error" role="alert">{children}</p> : null);

/** A sheet from the side. The browser keeps the focus inside and closes it with Escape. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} className="sheet" aria-label={title} onClose={onClose} onMouseDown={(e) => e.target === ref.current && ref.current.close()}>
      <div className="sheet-in">
        <header>
          <h2>{title}</h2>
          <button type="button" className="icon" aria-label="Close" onClick={() => ref.current?.close()}><X size={22} /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
