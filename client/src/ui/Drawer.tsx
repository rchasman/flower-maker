import { useRef, type ReactNode } from "react";

interface DrawerProps {
  title: string;
  onClose: () => void;
  headerExtra?: ReactNode;
  flushBody?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}

export function Drawer({
  title,
  onClose,
  headerExtra,
  flushBody = false,
  footer,
  children,
}: DrawerProps) {
  const startY = useRef<number | null>(null);

  return (
    <aside className="drawer" aria-label={title}>
      <div
        className="drawer__header"
        onPointerDown={event => {
          if (event.pointerType === "touch" && event.isPrimary)
            startY.current = event.clientY;
        }}
        onPointerCancel={() => {
          startY.current = null;
        }}
        onPointerUp={event => {
          if (event.pointerType !== "touch" || !event.isPrimary) return;
          const start = startY.current;
          startY.current = null;
          if (start !== null && event.clientY - start > 40) onClose();
        }}
      >
        <div className="drawer__header-lead">
          {headerExtra}
          <h2 className="drawer__title">{title}</h2>
        </div>
        <button
          type="button"
          className="btn btn--quiet drawer__close"
          onClick={onClose}
          aria-label={`Close ${title}`}
        >
          ×
        </button>
      </div>
      <div
        className={
          flushBody ? "drawer__body drawer__body--flush" : "drawer__body"
        }
      >
        {children}
      </div>
      {footer ? <div className="drawer__footer">{footer}</div> : null}
    </aside>
  );
}
