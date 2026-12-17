'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, Maximize2, Minimize2 } from 'lucide-react';
import { Button } from '@bloxwap/hig/react/button';
import { Spinner } from '@bloxwap/hig/react/status';
import { assetUrl } from '@/lib/site';

/**
 * Embed the actual demo, including its controls, styling, and keyboard shortcuts. `children` is the
 * section copy shown above the actions; without it only the actions and the chart render.
 */
export function ChartPreview({ children }: { children?: ReactNode }) {
  const container = useRef<HTMLDivElement>(null);
  const iframe = useRef<HTMLIFrameElement>(null);
  const fullscreenTrigger = useRef<HTMLButtonElement>(null);
  const fullscreenExit = useRef<HTMLButtonElement>(null);
  const openPlayground = useRef<HTMLAnchorElement>(null);
  const focusAfterFullscreen = useRef<HTMLElement | null>(null);
  const descriptionId = useId();
  const [loaded, setLoaded] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(false);
  // Name the file: `next dev` does not map directory URLs in public/ to index.html.
  const demoUrl = assetUrl('/chart-demo/demo/index.html?lockedTheme=dark');
  const embeddedDemoUrl = `${demoUrl}&embedded=1`;

  useEffect(() => {
    setCanFullscreen(document.fullscreenEnabled);
    const syncFullscreen = () => setFullscreen(document.fullscreenElement === container.current);
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);

  useEffect(() => {
    if (fullscreen) {
      fullscreenExit.current?.focus();
      return;
    }
    const target = focusAfterFullscreen.current;
    focusAfterFullscreen.current = null;
    if (target?.isConnected) target.focus();
  }, [fullscreen]);

  useEffect(() => {
    const frame = iframe.current;
    if (!frame) return;
    let content: Document | null = null;
    const revealControls = (event: MouseEvent) => {
      if (!event.isTrusted) return;
      // A bottom-rail click can leave the top of a fixed settings card above
      // the page viewport. Reveal the frame after the button has handled it.
      const target = event.target as Element | null;
      if (target?.closest('button')) frame.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };
    const listen = () => {
      content?.removeEventListener('click', revealControls);
      content = frame.contentDocument;
      content?.addEventListener('click', revealControls);
    };
    frame.addEventListener('load', listen);
    listen();
    return () => {
      frame.removeEventListener('load', listen);
      content?.removeEventListener('click', revealControls);
    };
  }, []);

  async function toggleFullscreen() {
    const element = container.current;
    if (!element) return;
    try {
      if (document.fullscreenElement === element) await document.exitFullscreen();
      else {
        focusAfterFullscreen.current = document.activeElement instanceof HTMLElement ? document.activeElement : fullscreenTrigger.current;
        await element.requestFullscreen();
      }
    } catch {
      // Browsers that deny fullscreen can still open the full-window playground.
      setCanFullscreen(false);
      if (!document.fullscreenElement) {
        focusAfterFullscreen.current = null;
        openPlayground.current?.focus();
      }
    }
  }

  return <div className="chart-preview-section not-prose">
    <div className={children ? 'preview-intro preview-intro--section' : 'preview-intro'}>
      {children}
      <div className="preview-actions">
        <a ref={openPlayground} href={demoUrl} target="_blank" rel="noreferrer" className="hig-button" data-intent="secondary">Open playground <ArrowUpRight aria-hidden="true" /></a>
        {canFullscreen && <Button ref={fullscreenTrigger} intent="ghost" onClick={toggleFullscreen} aria-pressed={fullscreen}>
          {fullscreen ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
          {fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
        </Button>}
      </div>
    </div>
    <p id={descriptionId} className="preview-summary">Interactive candlestick chart with price and volume readouts, interval selection, drawings, pan and zoom. Live market data may be unavailable; choose a synthetic market in the playground to explore offline.</p>
    {!loaded && <p className="preview-status"><Spinner label="Loading chart playground" /></p>}
    <div ref={container} className="chart-preview">
      {fullscreen && <Button ref={fullscreenExit} intent="secondary" className="m-2 self-start" onClick={toggleFullscreen}>
        <Minimize2 aria-hidden="true" /> Exit fullscreen
      </Button>}
      <iframe ref={iframe} className="chart-frame" src={embeddedDemoUrl} loading="lazy" onLoad={() => setLoaded(true)} title="Interactive Bloxwap chart playground" aria-describedby={descriptionId} allowFullScreen />
    </div>
  </div>;
}
