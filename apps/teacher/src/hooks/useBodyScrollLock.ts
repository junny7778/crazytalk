import { useEffect, type RefObject } from "react";

type LockEntry = {
  scrollContainerRef?: RefObject<HTMLElement | null>;
};

type SavedStyles = {
  htmlOverflow: string;
  htmlOverscrollBehavior: string;
  bodyOverflow: string;
  bodyOverscrollBehavior: string;
  bodyPaddingRight: string;
};

const SCROLLABLE_OVERFLOW_VALUES = new Set(["auto", "scroll", "overlay"]);

const activeLocks: LockEntry[] = [];
let savedStyles: SavedStyles | null = null;
let lastTouchX = 0;
let lastTouchY = 0;
let listenersAttached = false;

function resolveElement(target: EventTarget | null): HTMLElement | null {
  if (target instanceof HTMLElement) return target;
  let current = target instanceof Node ? target.parentNode : null;
  while (current) {
    if (current instanceof HTMLElement) return current;
    current = current.parentNode;
  }
  return null;
}

function handleTouchStart(event: TouchEvent) {
  if (event.touches.length !== 1) return;
  lastTouchX = event.touches[0].clientX;
  lastTouchY = event.touches[0].clientY;
}

function canNodeScrollInDirection(
  node: HTMLElement,
  deltaX: number,
  deltaY: number,
): boolean {
  const style = window.getComputedStyle(node);
  const isHorizontal = Math.abs(deltaX) > Math.abs(deltaY);

  if (isHorizontal) {
    if (
      SCROLLABLE_OVERFLOW_VALUES.has(style.overflowX) &&
      node.scrollWidth > node.clientWidth
    ) {
      return (
        (deltaX > 0 && node.scrollLeft > 0) ||
        (deltaX < 0 && node.scrollLeft + node.clientWidth < node.scrollWidth - 1)
      );
    }
    return false;
  }

  if (
    SCROLLABLE_OVERFLOW_VALUES.has(style.overflowY) &&
    node.scrollHeight > node.clientHeight
  ) {
    return (
      (deltaY > 0 && node.scrollTop > 0) ||
      (deltaY < 0 && node.scrollTop + node.clientHeight < node.scrollHeight - 1)
    );
  }
  return false;
}

function handleTouchMove(event: TouchEvent) {
  if (event.touches.length !== 1 || activeLocks.length === 0) return;

  const el = resolveElement(event.target);
  if (el?.closest("video, input[type='range']")) return;

  const touch = event.touches[0];
  const deltaX = touch.clientX - lastTouchX;
  const deltaY = touch.clientY - lastTouchY;
  lastTouchX = touch.clientX;
  lastTouchY = touch.clientY;

  const boundary =
    activeLocks[activeLocks.length - 1].scrollContainerRef?.current ?? null;
  const popoverBoundary =
    el?.closest<HTMLElement>(".ct-date-content, .ct-time-popup") ?? null;
  const activeBoundary = popoverBoundary ?? boundary;
  if (!el || !activeBoundary || !activeBoundary.contains(el)) {
    if (event.cancelable) event.preventDefault();
    return;
  }

  if (deltaX === 0 && deltaY === 0) return;

  let node: HTMLElement | null = el;
  while (node) {
    if (canNodeScrollInDirection(node, deltaX, deltaY)) {
      return;
    }
    if (node === activeBoundary) break;
    node = node.parentElement;
  }

  if (event.cancelable) event.preventDefault();
}

function applyDocumentLock() {
  const html = document.documentElement;
  const body = document.body;

  savedStyles = {
    htmlOverflow: html.style.overflow,
    htmlOverscrollBehavior: html.style.overscrollBehavior,
    bodyOverflow: body.style.overflow,
    bodyOverscrollBehavior: body.style.overscrollBehavior,
    bodyPaddingRight: body.style.paddingRight,
  };

  const scrollbarWidth =
    html.clientWidth > 0 ? Math.max(0, window.innerWidth - html.clientWidth) : 0;

  html.style.overflow = "hidden";
  html.style.overscrollBehavior = "none";
  body.style.overflow = "hidden";
  body.style.overscrollBehavior = "none";

  if (scrollbarWidth > 0) {
    const computedPaddingRight =
      parseFloat(window.getComputedStyle(body).paddingRight) || 0;
    body.style.paddingRight = `${computedPaddingRight + scrollbarWidth}px`;
  }

  if (!listenersAttached) {
    document.addEventListener("touchstart", handleTouchStart, { passive: true });
    document.addEventListener("touchmove", handleTouchMove, { passive: false });
    listenersAttached = true;
  }
}

function releaseDocumentLock() {
  const html = document.documentElement;
  const body = document.body;

  if (savedStyles) {
    html.style.overflow = savedStyles.htmlOverflow;
    html.style.overscrollBehavior = savedStyles.htmlOverscrollBehavior;
    body.style.overflow = savedStyles.bodyOverflow;
    body.style.overscrollBehavior = savedStyles.bodyOverscrollBehavior;
    body.style.paddingRight = savedStyles.bodyPaddingRight;
    savedStyles = null;
  }

  if (listenersAttached) {
    document.removeEventListener("touchstart", handleTouchStart);
    document.removeEventListener("touchmove", handleTouchMove);
    listenersAttached = false;
  }
}

/**
 * Locks background document scrolling while `locked` is true using reference counting
 * and blocks mobile touch overscroll/backdrop scroll-through outside `scrollContainerRef`.
 */
export function useBodyScrollLock(
  locked: boolean,
  scrollContainerRef?: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!locked) return;

    const entry: LockEntry = { scrollContainerRef };
    if (activeLocks.length === 0) {
      applyDocumentLock();
    }
    activeLocks.push(entry);

    return () => {
      const idx = activeLocks.lastIndexOf(entry);
      if (idx !== -1) {
        activeLocks.splice(idx, 1);
      }
      if (activeLocks.length === 0) {
        releaseDocumentLock();
      }
    };
  }, [locked, scrollContainerRef]);
}
