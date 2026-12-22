"use client";

import { useEffect, useId, useRef, useState } from "react";

interface ConfirmationDialogProps {
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

/** A consistent, accessible confirmation dialog for destructive actions. */
export default function ConfirmationDialog({
  title,
  description,
  confirmLabel = "Delete",
  cancelLabel = "Cancel",
  onConfirm,
  onCancel,
}: ConfirmationDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const cancelButton = useRef<HTMLButtonElement>(null);
  const id = useId();
  const titleId = `${id}-title`;
  const descriptionId = `${id}-description`;

  useEffect(() => {
    cancelButton.current?.focus();
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) onCancel();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [busy, onCancel]);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onConfirm();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The action could not be completed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="modal-overlay"
      style={{ zIndex: 1100 }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <section
        className="modal-content slide-in"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        style={{ maxWidth: 440, padding: 24 }}
      >
        <h2 id={titleId} className="text-xl font-bold mb-3" style={{ color: "var(--text-primary)" }}>
          {title}
        </h2>
        <div id={descriptionId} className="mb-5 text-sm" style={{ color: "var(--text-secondary)" }}>
          {description}
        </div>
        {error && <p className="mb-4 text-sm" role="alert" style={{ color: "var(--danger)" }}>{error}</p>}
        <div className="flex justify-end gap-3">
          <button ref={cancelButton} type="button" onClick={onCancel} disabled={busy} className="dr-btn-secondary">
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={() => void confirm()}
            disabled={busy}
            className="dr-btn-danger"
            style={{ background: "var(--danger)", color: "white", borderColor: "var(--danger)" }}
          >
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
