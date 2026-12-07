import { useEffect, useState } from 'react';

/** Width of a DOM node, kept up to date as it resizes. Pass the node itself (from a callback ref held in state). */
export default function useElementWidth(node) {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!node) return undefined;
    setWidth(Math.round(node.getBoundingClientRect().width));
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      const next = Math.round(entries[0].contentRect.width);
      setWidth((current) => (Math.abs(current - next) >= 1 ? next : current));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return width;
}
