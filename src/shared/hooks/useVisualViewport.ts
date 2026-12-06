import { useState, useEffect } from 'react';

export function useVisualViewport() {
  const [viewportOffset, setViewportOffset] = useState(0);

  useEffect(() => {
    if (!window.visualViewport) return;

    const visualViewport = window.visualViewport;

    // Write the live visual-viewport height and keyboard inset to CSS vars
    // on :root so stylesheets (and components using inline styles) can size
    // themselves without JS: `height: var(--vvh, 100dvh)` and
    // `margin-bottom: var(--keyboard-inset, 0px)`. This is additive to the
    // existing return-value API — no caller is affected.
    const applyCssVariables = (offset: number) => {
      const vvh = visualViewport.height;
      const root = document.documentElement;
      root.style.setProperty('--vvh', `${vvh}px`);
      root.style.setProperty('--keyboard-inset', `${offset}px`);
    };

    // Keyboard height, computed as the gap between the layout viewport
    // (window.innerHeight) and the visual viewport (visualViewport.height).
    //
    // Platform behaviour:
    //   iOS Safari: layout viewport does NOT shrink → offset = keyboard height
    //   Android Chrome (interactive-widget=resizes-content): layout viewport
    //     DOES shrink → offset = 0, browser reflows natively
    //   Android Chrome (older): layout viewport does NOT shrink → offset = KH
    const handleResize = () => {
      const offset = Math.max(0, window.innerHeight - visualViewport.height);
      setViewportOffset(offset);
      applyCssVariables(offset);
    };

    visualViewport.addEventListener('resize', handleResize);
    visualViewport.addEventListener('scroll', handleResize);
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);

    handleResize();

    return () => {
      visualViewport.removeEventListener('resize', handleResize);
      visualViewport.removeEventListener('scroll', handleResize);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
    };
  }, []);

  return viewportOffset;
}

export function useKeyboardOpen() {
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const viewportOffset = useVisualViewport();

  useEffect(() => {
    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') {
        setIsKeyboardOpen(true);
      }
    };
    const handleFocusOut = () => {
      setIsKeyboardOpen(false);
    };

    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);

    return () => {
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
    };
  }, []);

  return isKeyboardOpen || viewportOffset > 50;
}