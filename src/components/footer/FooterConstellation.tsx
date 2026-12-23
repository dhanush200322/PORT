"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useReducedMotion } from "framer-motion";

interface Particle {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

const CONNECTION_DISTANCE = 200;

function getParticleCountSnapshot(): number {
  const width = window.innerWidth;
  if (width > 1024) return 30; // Desktop
  if (width > 768) return 18; // Tablet
  return 8; // Mobile
}

function subscribeResize(callback: () => void) {
  window.addEventListener("resize", callback);
  return () => window.removeEventListener("resize", callback);
}

export default function FooterConstellation() {
  const containerRef = useRef<HTMLDivElement>(null);
  const requestRef = useRef<number | undefined>(undefined);
  const prefersReducedMotion = useReducedMotion();
  const [isVisible, setIsVisible] = useState(false);
  const particleCount = useSyncExternalStore(subscribeResize, getParticleCountSnapshot, () => 0);
  
  // Refs for direct DOM manipulation to avoid React re-renders
  const particlesRef = useRef<Particle[]>([]);
  const circlesRef = useRef<(SVGCircleElement | null)[]>([]);
  const linesRef = useRef<(SVGLineElement | null)[]>([]);
  
  // Track mouse and cached container dimensions without forcing per-frame layout reads
  const mousePosRef = useRef({ x: -1000, y: -1000 });
  const sizeRef = useRef({ width: 0, height: 0 });
  const rectRef = useRef<DOMRect | null>(null);

  // Intersection Observer to pause when out of view
  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsVisible(entry.isIntersecting);
      },
      { threshold: 0 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Cache container size via ResizeObserver (avoids getBoundingClientRect in rAF)
  useEffect(() => {
    const node = containerRef.current;
    if (!node || prefersReducedMotion) return;

    const updateSize = () => {
      sizeRef.current = {
        width: node.clientWidth || window.innerWidth,
        height: node.clientHeight || window.innerHeight,
      };
      rectRef.current = node.getBoundingClientRect();
    };

    updateSize();

    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateSize) : null;
    resizeObserver?.observe(node);
    const handleScroll = () => {
      if (isVisible) rectRef.current = node.getBoundingClientRect();
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("resize", updateSize, { passive: true });

    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("scroll", handleScroll);
      window.removeEventListener("resize", updateSize);
    };
  }, [prefersReducedMotion, isVisible]);

  // Initialize particles when count changes
  useEffect(() => {
    if (prefersReducedMotion || particleCount === 0) return;
    const width = sizeRef.current.width || containerRef.current?.clientWidth || window.innerWidth;
    const height = sizeRef.current.height || containerRef.current?.clientHeight || window.innerHeight;

    particlesRef.current = Array.from({ length: particleCount }).map((_, i) => ({
      id: i,
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 0.5,
      vy: (Math.random() - 0.5) * 0.5,
    }));
  }, [prefersReducedMotion, particleCount]);

  // Animation Loop - Direct DOM mutation
  useEffect(() => {
    if (!isVisible || prefersReducedMotion || particlesRef.current.length === 0) return;

    const animate = () => {
      const { width, height } = sizeRef.current;
      if (width === 0 || height === 0) {
        requestRef.current = requestAnimationFrame(animate);
        return;
      }
      const mouse = mousePosRef.current;

      particlesRef.current.forEach((p, i) => {
        p.x += p.vx;
        p.y += p.vy;

        // Bounce off edges
        if (p.x < 0 || p.x > width) p.vx *= -1;
        if (p.y < 0 || p.y > height) p.vy *= -1;

        // Update Circle DOM
        const circle = circlesRef.current[i];
        if (circle) {
          circle.setAttribute("cx", p.x.toString());
          circle.setAttribute("cy", p.y.toString());
        }

        // Update Line DOM
        const line = linesRef.current[i];
        if (line) {
          const distToMouse = Math.hypot(p.x - mouse.x, p.y - mouse.y);
          if (distToMouse < CONNECTION_DISTANCE) {
            const opacity = (1 - distToMouse / CONNECTION_DISTANCE) * 0.3;
            line.setAttribute("x1", p.x.toString());
            line.setAttribute("y1", p.y.toString());
            line.setAttribute("x2", mouse.x.toString());
            line.setAttribute("y2", mouse.y.toString());
            line.setAttribute("stroke", `rgba(255,255,255,${opacity})`);
            line.style.display = "block";
          } else {
            line.style.display = "none";
          }
        }
      });

      requestRef.current = requestAnimationFrame(animate);
    };

    requestRef.current = requestAnimationFrame(animate);
    return () => {
      if (requestRef.current) cancelAnimationFrame(requestRef.current);
    };
  }, [isVisible, prefersReducedMotion, particleCount]);

  const handleMouseMove = (e: React.MouseEvent) => {
    const rect = rectRef.current ?? containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    rectRef.current = rect;
    mousePosRef.current = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top
    };
  };

  const handleMouseLeave = () => {
    mousePosRef.current = { x: -1000, y: -1000 };
  };

  if (prefersReducedMotion) return null;

  // We map over a static array just to create the initial SVG elements
  const renderArray = Array.from({ length: particleCount });

  return (
    <div 
      ref={containerRef}
      className="absolute inset-0 z-0 pointer-events-auto overflow-hidden"
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
    >
      <svg className="absolute inset-0 w-full h-full pointer-events-none">
        {renderArray.map((_, i) => (
          <g key={`particle-group-${i}`}>
            <circle 
              ref={(el) => { circlesRef.current[i] = el; }}
              r={1.5} 
              fill="rgba(255,255,255,0.4)" 
            />
            <line 
              ref={(el) => { linesRef.current[i] = el; }}
              strokeWidth="1"
              style={{ display: "none" }}
            />
          </g>
        ))}
      </svg>
    </div>
  );
}
