import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type FailureCode, failureCode } from "../api/client";
import { Icon } from "./Icon";
import { Notice } from "./Notice";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Open dialogs, oldest first. A confirmation can open over a drawer; only the top one
 * answers the keyboard, and the page behind stays inert until the last one closes.
 */
const openDialogs: HTMLElement[] = [];

/** The page's own scroll setting, noted when the first dialog opens and put back when the last closes. */
let pageOverflow = "";

interface DialogProps {
  title: string;
  onClose: () => void;
  /** While a request is in flight the dialog cannot be dismissed. */
  busy?: boolean;
  /** A drawer is a full-height panel on the right; on a phone it fills the screen. */
  variant?: "modal" | "drawer";
  /** Small context line above the title. */
  eyebrow?: string;
  children: ReactNode;
}

/**
 * A modal dialog. Focus moves in on open, Tab stays inside, Escape and the close button
 * dismiss it, and focus returns to whatever opened it.
 */
export function Dialog({
  title,
  onClose,
  busy = false,
  variant = "modal",
  eyebrow,
  children,
}: DialogProps) {
  const titleId = useId();
  const panel = useRef<HTMLElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const close = useRef({ onClose, busy });
  close.current = { onClose, busy };

  useEffect(() => {
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = document.getElementById("root");
    const self = scrim.current;
    const below = openDialogs[openDialogs.length - 1];
    if (self) openDialogs.push(self);
    // Whatever is behind is taken out of the tab order and the accessibility tree.
    if (below) below.setAttribute("inert", "");
    else root?.setAttribute("inert", "");
    // Stacked dialogs can close in any order (a drawer and its confirmation close together),
    // so the scroll lock belongs to the stack, not to each dialog.
    if (openDialogs.length === (self ? 1 : 0)) pageOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onTop = () => openDialogs[openDialogs.length - 1] === self;
    const first = panel.current?.querySelector<HTMLElement>("[data-autofocus]") ?? panel.current;
    first?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (!onTop()) return;
      if (event.key === "Escape") {
        // One Escape closes one dialog, even when the one below listens too.
        event.stopImmediatePropagation();
        event.preventDefault();
        if (!close.current.busy) close.current.onClose();
        return;
      }
      if (event.key !== "Tab" || !panel.current) return;
      const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      if (!firstItem || !lastItem) {
        event.preventDefault();
        return;
      }
      const active = document.activeElement;
      const outside = !panel.current.contains(active) || active === panel.current;
      if (event.shiftKey && (active === firstItem || outside)) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && (active === lastItem || outside)) {
        event.preventDefault();
        firstItem.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (self) openDialogs.splice(openDialogs.indexOf(self), 1);
      if (openDialogs.length === 0) document.body.style.overflow = pageOverflow;
      if (below) below.removeAttribute("inert");
      else root?.removeAttribute("inert");
      if (trigger?.isConnected) trigger.focus();
    };
  }, []);

  return createPortal(
    <div ref={scrim} className={`modal-scrim ${variant === "drawer" ? "drawer-scrim" : ""}`}>
      <section
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={variant === "drawer" ? "modal drawer" : "modal"}
      >
        <div className="modal-head">
          <div>
            {eyebrow && <p className="eyebrow">{eyebrow}</p>}
            <h1 id={titleId}>{title}</h1>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Close dialog"
            disabled={busy}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>
        {children}
      </section>
    </div>,
    document.body,
  );
}

const FAILURE_TEXT: Partial<Record<FailureCode, string>> = {
  network: "We couldn’t reach the server. Check your connection and try again.",
  forbidden: "You don’t have permission to do that.",
  not_found: "That no longer exists. Close this and reload the page.",
  has_responses: "Guests have answered this option, so it can’t be deleted.",
  locked: "This option is locked in as the event date. Unlock it first.",
  rate_limited: "Too many attempts. Wait a moment and try again.",
};

export function failureText(code: FailureCode): string {
  return FAILURE_TEXT[code] ?? "Something went wrong and nothing was changed. Try again.";
}

/**
 * Runs one request at a time for a dialog. A second submit while one is in flight is
 * ignored, and a failure is kept as a message so the dialog can stay open.
 */
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** `onFailure` may return true to say it has dealt with the error itself. */
  async function run(action: () => Promise<void>, onFailure?: (error: unknown) => boolean) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      if (mounted.current && !onFailure?.(failure)) setError(failureText(failureCode(failure)));
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return { busy, error, run, clearError: () => setError(null) };
}

interface ConfirmDialogProps {
  title: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  /** For confirmations that need something typed first. */
  confirmDisabled?: boolean;
  /** Resolves when the server has made the change; the caller then closes the dialog. */
  onConfirm: () => Promise<void>;
  onClose: () => void;
  children: ReactNode;
}

/** Explains a consequence, then makes the change only when the server confirms it. */
export function ConfirmDialog({
  title,
  confirmLabel,
  cancelLabel = "Cancel",
  danger = false,
  confirmDisabled = false,
  onConfirm,
  onClose,
  children,
}: ConfirmDialogProps) {
  const { busy, error, run } = useSubmit();
  return (
    <Dialog title={title} onClose={onClose} busy={busy}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!confirmDisabled) void run(onConfirm);
        }}
      >
        {children}
        {error && (
          <Notice kind="error" compact title="That didn’t go through.">
            {error}
          </Notice>
        )}
        <div className="button-row">
          <button type="button" className="btn secondary" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="submit"
            className={`btn ${danger ? "danger" : ""}`}
            disabled={busy || confirmDisabled}
          >
            {busy ? "Saving…" : confirmLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
