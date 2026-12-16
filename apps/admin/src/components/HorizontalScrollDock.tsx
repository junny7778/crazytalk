import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import "./horizontal-scroll-dock.css";

const DOCK_TARGET_SELECTOR = ".table-wrap, .schedule-lessons-scroll";
const WHEEL_SCROLL_SELECTOR = [
  ".table-wrap",
  ".schedule-lessons-scroll",
  ".schedule-grid-scroll",
  ".fixed-calendar-scroll",
  ".sc-calendar-scroll",
  ".teacher-free-grid-wrap",
  ".weekly-slot-grid",
  ".schedule-agenda-week",
  ".ops-week-scroll",
  ".ops-week-grid",
  ".student-detail-tabs",
  ".dashboard-capsule-chart",
  ".fixed-calendar-legend",
  ".flex-calendar-legend",
].join(", ");

type DockMetrics = {
  target: HTMLElement;
  left: number;
  width: number;
  scrollWidth: number;
  clientWidth: number;
};

function scrollElementLeft(el: HTMLElement, nextLeft: number) {
  if (typeof el.scrollTo === "function") {
    el.scrollTo({ left: nextLeft });
  } else {
    el.scrollLeft = nextLeft;
  }
}

function findActiveDockMetrics(): DockMetrics | null {
  const candidates = document.querySelectorAll<HTMLElement>(DOCK_TARGET_SELECTOR);
  const viewportHeight = window.innerHeight;
  let best: { metrics: DockMetrics; visibleHeight: number } | null = null;

  for (const el of candidates) {
    if (el.closest('[role="dialog"]')) continue;
    if (el.scrollHeight > el.clientHeight + 2) continue;
    if (el.scrollWidth <= el.clientWidth + 2) continue;

    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) continue;
    if (rect.top >= viewportHeight - 120) continue;
    if (rect.bottom <= viewportHeight + 2) continue;

    const visibleHeight =
      Math.min(rect.bottom, viewportHeight) - Math.max(rect.top, 0);
    if (visibleHeight <= 0) continue;

    if (!best || visibleHeight > best.visibleHeight) {
      best = {
        visibleHeight,
        metrics: {
          target: el,
          left: rect.left,
          width: rect.width,
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        },
      };
    }
  }

  return best?.metrics ?? null;
}

export default function HorizontalScrollDock() {
  const [dock, setDock] = useState<DockMetrics | null>(null);
  const [scrollState, setScrollState] = useState({ canLeft: false, canRight: false });
  const targetRef = useRef<HTMLElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const syncSource = useRef<"target" | "track" | null>(null);
  const rafId = useRef<number | null>(null);

  const updateEdgeButtons = useCallback((el: HTMLElement | null) => {
    if (!el) {
      setScrollState({ canLeft: false, canRight: false });
      return;
    }
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    const canLeft = el.scrollLeft > 1;
    const canRight = el.scrollLeft < maxScroll - 1;
    setScrollState((prev) =>
      prev.canLeft === canLeft && prev.canRight === canRight
        ? prev
        : { canLeft, canRight },
    );
  }, []);

  const refresh = useCallback(() => {
    rafId.current = null;
    const next = findActiveDockMetrics();
    targetRef.current = next?.target ?? null;
    setDock((prev) => {
      if (!next) return prev ? null : prev;
      if (
        prev &&
        prev.target === next.target &&
        Math.abs(prev.left - next.left) < 0.5 &&
        Math.abs(prev.width - next.width) < 0.5 &&
        prev.scrollWidth === next.scrollWidth &&
        prev.clientWidth === next.clientWidth
      ) {
        return prev;
      }
      return next;
    });
    updateEdgeButtons(next?.target ?? null);
    if (next && trackRef.current && Math.abs(trackRef.current.scrollLeft - next.target.scrollLeft) > 1) {
      syncSource.current = "target";
      trackRef.current.scrollLeft = next.target.scrollLeft;
      syncSource.current = null;
    }
  }, [updateEdgeButtons]);

  const scheduleRefresh = useCallback(() => {
    if (rafId.current !== null) return;
    rafId.current = window.requestAnimationFrame(refresh);
  }, [refresh]);

  useEffect(() => {
    refresh();
    window.addEventListener("scroll", scheduleRefresh, { passive: true });
    window.addEventListener("resize", scheduleRefresh, { passive: true });

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(scheduleRefresh)
        : null;
    resizeObserver?.observe(document.body);

    const mutationObserver =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(scheduleRefresh)
        : null;
    mutationObserver?.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "style"],
    });

    const onWheel = (event: WheelEvent) => {
      if (!event.shiftKey || event.deltaX !== 0 || Math.abs(event.deltaY) === 0) {
        return;
      }
      const origin = event.target instanceof Element ? event.target : null;
      const scroller = origin?.closest<HTMLElement>(WHEEL_SCROLL_SELECTOR);
      if (!scroller || scroller.scrollWidth <= scroller.clientWidth + 1) return;
      event.preventDefault();
      scroller.scrollLeft += event.deltaY;
    };
    document.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      window.removeEventListener("scroll", scheduleRefresh);
      window.removeEventListener("resize", scheduleRefresh);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      document.removeEventListener("wheel", onWheel);
      if (rafId.current !== null) {
        window.cancelAnimationFrame(rafId.current);
        rafId.current = null;
      }
    };
  }, [refresh, scheduleRefresh]);

  useEffect(() => {
    const target = dock?.target;
    const track = trackRef.current;
    if (!target || !track) return;

    syncSource.current = "target";
    track.scrollLeft = target.scrollLeft;
    syncSource.current = null;
    updateEdgeButtons(target);

    const onTargetScroll = () => {
      updateEdgeButtons(target);
      if (syncSource.current === "track") return;
      syncSource.current = "target";
      track.scrollLeft = target.scrollLeft;
      syncSource.current = null;
    };

    target.addEventListener("scroll", onTargetScroll, { passive: true });
    return () => {
      target.removeEventListener("scroll", onTargetScroll);
    };
  }, [dock, updateEdgeButtons]);

  if (!dock) return null;

  const nudge = (direction: -1 | 1) => {
    const target = targetRef.current;
    const track = trackRef.current;
    if (!target) return;
    const step = Math.max(240, Math.round(dock.clientWidth * 0.45));
    const maxScroll = Math.max(0, target.scrollWidth - target.clientWidth);
    const nextLeft = Math.max(0, Math.min(maxScroll, target.scrollLeft + direction * step));
    scrollElementLeft(target, nextLeft);
    if (track) {
      syncSource.current = "target";
      track.scrollLeft = nextLeft;
      syncSource.current = null;
    }
    updateEdgeButtons(target);
  };

  return (
    <div
      className="ct-hscroll-dock"
      role="region"
      aria-label="列表横向滚动条"
      style={{ left: dock.left, width: dock.width }}
    >
      <button
        type="button"
        className="ct-hscroll-dock-btn"
        aria-label="向左滚动列表"
        disabled={!scrollState.canLeft}
        onClick={() => nudge(-1)}
      >
        <ChevronLeft size={14} aria-hidden="true" />
      </button>
      <div
        ref={trackRef}
        className="ct-hscroll-dock-track"
        onScroll={(event) => {
          const target = targetRef.current;
          if (!target || syncSource.current === "target") return;
          syncSource.current = "track";
          target.scrollLeft = event.currentTarget.scrollLeft;
          syncSource.current = null;
          updateEdgeButtons(target);
        }}
      >
        <div
          className="ct-hscroll-dock-spacer"
          style={{ width: dock.scrollWidth }}
        />
      </div>
      <button
        type="button"
        className="ct-hscroll-dock-btn"
        aria-label="向右滚动列表"
        disabled={!scrollState.canRight}
        onClick={() => nudge(1)}
      >
        <ChevronRight size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
