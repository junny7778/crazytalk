import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import * as Popover from "@radix-ui/react-popover";

export function Tooltip({
  content,
  title,
  children,
  disabled = false,
  shouldOpen,
  closeOnClick = false,
  side = "top",
  align = "start",
  openDelay = 120,
  closeDelay = 100,
  anchorClassName,
  anchorStyle,
}: {
  content: ReactNode;
  title?: string;
  children: ReactNode;
  disabled?: boolean;
  shouldOpen?: () => boolean;
  closeOnClick?: boolean;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  openDelay?: number;
  closeDelay?: number;
  anchorClassName?: string;
  anchorStyle?: CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function clearTimers() {
    if (openTimerRef.current !== null) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }

  function closeImmediately() {
    clearTimers();
    setOpen(false);
  }

  useEffect(() => {
    if (disabled) {
      clearTimers();
      setOpen(false);
    }
    return clearTimers;
  }, [disabled]);

  if (disabled) {
    return <>{children}</>;
  }

  function handleOpen() {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (open) return;
    if (shouldOpen && !shouldOpen()) return;
    if (openTimerRef.current !== null) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (openDelay <= 0) {
      setOpen(true);
      return;
    }
    openTimerRef.current = setTimeout(() => {
      openTimerRef.current = null;
      setOpen(true);
    }, openDelay);
  }

  function handleClose() {
    if (openTimerRef.current !== null) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (closeDelay <= 0) {
      setOpen(false);
      return;
    }
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      setOpen(false);
    }, closeDelay);
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen && shouldOpen && !shouldOpen()) return;
        setOpen(nextOpen);
      }}
    >
      <Popover.Anchor asChild>
        <span
          className={
            anchorClassName
              ? `ct-tooltip-anchor ${anchorClassName}`
              : "ct-tooltip-anchor"
          }
          style={anchorStyle}
          onMouseEnter={handleOpen}
          onMouseLeave={handleClose}
          onFocus={handleOpen}
          onBlur={handleClose}
          onClick={closeOnClick ? closeImmediately : undefined}
        >
          {children}
        </span>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          className="ct-tooltip-content"
          role="tooltip"
          side={side}
          align={align}
          sideOffset={8}
          collisionPadding={16}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onMouseEnter={handleOpen}
          onMouseLeave={handleClose}
          onClick={(event) => event.stopPropagation()}
        >
          {title ? <div className="ct-tooltip-title">{title}</div> : null}
          <div className="ct-tooltip-body">{content}</div>
          <Popover.Arrow className="ct-tooltip-arrow" width={12} height={6} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
