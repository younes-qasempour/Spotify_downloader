import { useCallback, useEffect, useRef, useState } from "react";

interface UseVirtualListOptions {
  count: number;
  itemHeight: number;
  overscan?: number;
}

export function useVirtualList({
  count,
  itemHeight,
  overscan = 5,
}: UseVirtualListOptions) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const pendingScrollRef = useRef<number>(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(460);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      const next = el.clientHeight || 460;
      setViewportHeight((prev) => (prev === next ? prev : next));
    };
    updateSize();

    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const totalHeight = count * itemHeight;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, totalHeight - viewportHeight);
    if (el.scrollTop > maxScroll) {
      el.scrollTop = maxScroll;
      setScrollTop(maxScroll);
    }
  }, [totalHeight, viewportHeight]);

  const onScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    pendingScrollRef.current = e.currentTarget.scrollTop;
    if (rafRef.current === null) {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        setScrollTop(pendingScrollRef.current);
      });
    }
  }, []);

  const rawStart = Math.floor(scrollTop / itemHeight);
  const visibleCount = Math.ceil(viewportHeight / itemHeight);
  const startIndex = count === 0 ? 0 : Math.max(0, rawStart - overscan);
  const endIndex =
    count === 0
      ? 0
      : Math.min(count, rawStart + visibleCount + overscan);
  const offsetY = startIndex * itemHeight;

  return {
    containerRef,
    totalHeight,
    startIndex,
    endIndex,
    offsetY,
    onScroll,
  };
}
