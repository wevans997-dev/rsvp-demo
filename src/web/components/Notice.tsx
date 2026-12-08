import type { ReactNode, Ref } from "react";
import { Icon, type IconName } from "./Icon";

interface NoticeProps {
  kind?: "info" | "error" | "success" | "warning";
  title?: string;
  icon?: IconName;
  compact?: boolean;
  /** Errors interrupt; everything else waits its turn. Pass "none" for static text. */
  announce?: "alert" | "status" | "none";
  children?: ReactNode;
  ref?: Ref<HTMLDivElement>;
}

export function Notice({
  kind = "info",
  title,
  icon = "info",
  compact = false,
  announce,
  children,
  ref,
}: NoticeProps) {
  const role = announce ?? (kind === "error" ? "alert" : "status");
  return (
    <div
      ref={ref}
      tabIndex={ref ? -1 : undefined}
      className={`notice ${kind === "info" ? "" : kind} ${compact ? "compact" : ""}`}
      role={role === "none" ? undefined : role}
    >
      <Icon name={icon} />
      <div>
        {title && <strong>{title}</strong>}
        {children}
      </div>
    </div>
  );
}
