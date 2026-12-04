'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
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
  const [loaded, setLoaded] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(false);
  // Name the file: `next dev` does not map directory URLs in public/ to index.html.
  const demoUrl = assetUrl('/chart-demo/demo/index.html?lockedTheme=dark');

  useEffect(() => {
    setCanFullscreen(document.fullscreenEnabled);
    const syncFullscreen = () => setFullscreen(document.fullscreenElement === container.current);
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);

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
    try {
      if (document.fullscreenElement === container.current) await document.exitFullscreen();
      else await container.current?.requestFullscreen();
    } catch {
      // Browsers that deny fullscreen can still open the full-window playground.
      setCanFullscreen(false);
    }
  }

  return <div className="chart-preview-section not-prose">
    <div className={children ? 'preview-intro preview-intro--section' : 'preview-intro'}>
      {children}
      <div className="preview-actions" data-hig-density="compact">
        <a href={demoUrl} target="_blank" rel="noreferrer" className="hig-button" data-intent="secondary">Open playground <ArrowUpRight aria-hidden="true" /></a>
        {canFullscreen && <Button intent="ghost" onClick={toggleFullscreen} aria-pressed={fullscreen}>
          {fullscreen ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
          {fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
        </Button>}
      </div>
    </div>
    <p className="preview-summary">Interactive candlestick chart with price and volume readouts, interval selection, drawings, pan and zoom. Live market data may be unavailable; choose a synthetic market in the playground to explore offline.</p>
    {!loaded && <p className="preview-status"><Spinner label="Loading chart playground" /></p>}
    <div ref={container} className="chart-preview">
      <iframe ref={iframe} className="chart-frame" src={demoUrl} loading="lazy" onLoad={() => setLoaded(true)} title="Interactive Bloxwap chart playground" allowFullScreen />
    </div>
  </div>;
}
