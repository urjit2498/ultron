"use client";

import { useEffect, useRef, useState } from "react";
import type { OrbState } from "./Orb";
import { easeParams, ORB_PARAMS, particleCount, sampleFilaments, sampleSphere, type OrbParams } from "./particle-params";

/**
 * The particle energy sphere. Draws into a canvas that overflows the orb box so the glow and strands
 * can extend past it. Reads the live audio level from the parent's `--orb-level` inline style (set by
 * the voice engine). Falls back to nothing (the CSS orb underneath shows) when WebGL is unavailable.
 */
export function ParticleOrb({ state, size }: { state: OrbState; size: "md" | "lg" | "xl" }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = canvas?.parentElement;
    if (!canvas || !host) return;
    let disposed = false;
    let frame = 0;
    let cleanup = () => undefined as void;

    void import("./particle-renderer").then(({ createRenderer }) => {
      if (disposed) return;
      const count = particleCount({ width: window.innerWidth, cores: navigator.hardwareConcurrency || 4, size });
      const renderer = createRenderer(canvas, sampleSphere(count), sampleFilaments(size === "md" ? 50 : 170, 16));
      if (!renderer) return; // no WebGL: CSS orb stays
      setReady(true);

      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
      const params: OrbParams = { ...ORB_PARAMS[stateRef.current] };
      const resize = () => {
        const rect = canvas.getBoundingClientRect();
        renderer.resize(rect.width, rect.height, Math.min(window.devicePixelRatio || 1, 2));
      };
      resize();
      const observer = new ResizeObserver(resize);
      observer.observe(canvas);

      let last = performance.now();
      let visible = true;
      const tick = (now: number) => {
        const dt = Math.min(0.1, (now - last) / 1000);
        last = now;
        easeParams(params, ORB_PARAMS[stateRef.current], dt);
        const level = Number.parseFloat(host.style.getPropertyValue("--orb-level")) || 0;
        renderer.draw(now / 1000, params, level);
        if (!reduced.matches && visible && document.visibilityState === "visible") frame = requestAnimationFrame(tick);
        else frame = 0;
      };
      const start = () => {
        if (!frame) {
          last = performance.now();
          frame = requestAnimationFrame(tick);
        }
      };
      // Reduced motion: one gentle still frame, redrawn only when the state changes.
      const io = new IntersectionObserver(([entry]) => {
        visible = !!entry?.isIntersecting;
        if (visible) start();
      });
      io.observe(canvas);
      const onVisibility = () => document.visibilityState === "visible" && start();
      document.addEventListener("visibilitychange", onVisibility);
      const onMotion = () => start();
      reduced.addEventListener("change", onMotion);
      start();

      cleanup = () => {
        cancelAnimationFrame(frame);
        observer.disconnect();
        io.disconnect();
        document.removeEventListener("visibilitychange", onVisibility);
        reduced.removeEventListener("change", onMotion);
        renderer.dispose();
      };
      // Redraw a still frame on state changes when the loop is paused (reduced motion).
      const redraw = setInterval(() => {
        if (!frame && reduced.matches) {
          Object.assign(params, ORB_PARAMS[stateRef.current]);
          renderer.draw(12, params, 0);
        }
      }, 400);
      const prev = cleanup;
      cleanup = () => {
        clearInterval(redraw);
        prev();
      };
    });

    return () => {
      disposed = true;
      cleanup();
    };
  }, [size]);

  return <canvas ref={canvasRef} aria-hidden="true" data-ready={ready || undefined} className="orb-particles pointer-events-none absolute inset-[-30%] h-[160%] w-[160%]" />;
}
