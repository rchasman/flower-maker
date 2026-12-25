import type { ReactNode } from "react";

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
  return (
    <aside className="drawer" aria-label={title}>
      <div className="drawer__header">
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
