import {
  type AnchorHTMLAttributes,
  createContext,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/**
 * A very small history router. Location lives in ordinary React state so a navigation and a
 * session change made in the same tick render together; the route guard never sees one
 * without the other.
 */
export interface RouteLocation {
  pathname: string;
  /** One-off message for the destination, such as "saved". Kept in memory only. */
  flash: string | null;
}

interface NavigateOptions {
  replace?: boolean;
  flash?: string;
  /** Skip the unsaved-changes question: for redirects and for leaving after a save. */
  force?: boolean;
}

/** Answers whether the visitor agrees to leave the current page. */
type LeaveGuard = () => boolean;

interface RouterValue {
  location: RouteLocation;
  navigate: (to: string, options?: NavigateOptions) => void;
  /** True when nothing objects to leaving, or the visitor agreed to. */
  confirmLeave: () => boolean;
  setLeaveGuard: (guard: LeaveGuard | null) => void;
}

const RouterContext = createContext<RouterValue | null>(null);

/** A message never outlives the page it was sent to: a reload or Back starts without one. */
const readLocation = (flash: string | null = null): RouteLocation => ({
  pathname: window.location.pathname,
  flash,
});

export function RouterProvider({ children }: { children: ReactNode }) {
  const [location, setLocation] = useState(() => readLocation());

  const guard = useRef<LeaveGuard | null>(null);
  const shown = useRef(location.pathname);
  shown.current = location.pathname;

  const confirmLeave = useCallback(() => guard.current?.() ?? true, []);
  const setLeaveGuard = useCallback((next: LeaveGuard | null) => {
    guard.current = next;
  }, []);

  useEffect(() => {
    const onPop = () => {
      // Back or forward with unsaved changes: if the visitor declines, put the page back.
      if (window.location.pathname !== shown.current && !confirmLeave()) {
        window.history.pushState(null, "", shown.current);
        return;
      }
      setLocation(readLocation());
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [confirmLeave]);

  const navigate = useCallback(
    (to: string, options: NavigateOptions = {}) => {
      if (!options.force && !confirmLeave()) return;
      if (options.replace) window.history.replaceState(null, "", to);
      else window.history.pushState(null, "", to);
      setLocation(readLocation(options.flash));
    },
    [confirmLeave],
  );

  const value = useMemo(
    () => ({ location, navigate, confirmLeave, setLeaveGuard }),
    [location, navigate, confirmLeave, setLeaveGuard],
  );
  return <RouterContext value={value}>{children}</RouterContext>;
}

function useRouter(): RouterValue {
  const value = useContext(RouterContext);
  if (!value) throw new Error("Router is missing");
  return value;
}

export const useLocation = () => useRouter().location;
export const useNavigate = () => useRouter().navigate;
/** For actions that leave the page without navigating first, such as signing out. */
export const useConfirmLeave = () => useRouter().confirmLeave;

/**
 * While `active`, asks before the visitor leaves the page with unsaved changes: links and
 * Back inside the app, and closing or reloading the tab. They can always choose to leave.
 */
export function useUnsavedChangesWarning(active: boolean, message: string) {
  const { setLeaveGuard } = useRouter();
  useEffect(() => {
    if (!active) return;
    setLeaveGuard(() => window.confirm(message));
    const onUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", onUnload);
    return () => {
      setLeaveGuard(null);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [active, message, setLeaveGuard]);
}

export function Redirect({ to, flash }: { to: string; flash?: string }) {
  const navigate = useNavigate();
  // A redirect is the app's decision, not the visitor's, so it never asks about unsaved changes.
  useLayoutEffect(() => navigate(to, { replace: true, flash, force: true }), [navigate, to, flash]);
  return null;
}

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { to: string };

export function Link({ to, onClick, ...rest }: LinkProps) {
  const navigate = useNavigate();
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    const plainClick =
      event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
    if (event.defaultPrevented || !plainClick) return;
    event.preventDefault();
    navigate(to);
  };
  return <a href={to} onClick={handleClick} {...rest} />;
}
