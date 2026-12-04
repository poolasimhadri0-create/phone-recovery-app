import { useEffect, useRef, useState } from 'react';

/**
 * Reveals children smoothly with slide + scale as they scroll into view.
 * Falls back immediately to visible when IntersectionObserver is unavailable (e.g. unit tests).
 */
export function ScrollReveal({
  children,
  delayMs = 0,
  className = '',
  style,
  as: Tag = 'div',
  ...rest
}) {
  const ref = useRef(null);
  const [visible, setVisible] = useState(() => typeof IntersectionObserver !== 'function');

  useEffect(() => {
    if (visible || typeof IntersectionObserver !== 'function') return undefined;
    const node = ref.current;
    if (!node) {
      setVisible(true);
      return undefined;
    }

    // Immediate visible check if already within initial viewport so Dashboard never waits
    const rect = node.getBoundingClientRect?.();
    if (rect && rect.top <= window.innerHeight + 80) {
      setVisible(true);
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting || entry.boundingClientRect.top < window.innerHeight) {
            setVisible(true);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.02, rootMargin: '0px 0px 40px 0px' }
    );

    observer.observe(node);
    const safetyTimer = window.setTimeout(() => setVisible(true), 220);
    return () => {
      window.clearTimeout(safetyTimer);
      observer.disconnect();
    };
  }, [visible]);

  return (
    <Tag
      ref={ref}
      className={`umrn-scroll-reveal ${visible ? 'umrn-scroll-reveal--visible' : ''} ${className}`.trim()}
      style={{
        '--reveal-delay': `${delayMs}ms`,
        ...style,
      }}
      {...rest}
    >
      {children}
    </Tag>
  );
}
