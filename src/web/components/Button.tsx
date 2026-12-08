import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> {
  variant?: "primary" | "secondary";
  block?: boolean;
  icon?: IconName;
  children: ReactNode;
}

export function Button({
  variant = "primary",
  block = true,
  icon,
  type = "button",
  children,
  ...rest
}: ButtonProps) {
  const classes = ["btn", variant === "secondary" ? "secondary" : "", block ? "block" : ""];
  return (
    <button type={type} className={classes.filter(Boolean).join(" ")} {...rest}>
      {children}
      {icon && <Icon name={icon} />}
    </button>
  );
}
