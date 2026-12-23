"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { motion, useScroll, useMotionValueEvent } from "framer-motion";
import { useLenis } from "lenis/react";
import Link from "next/link";
import clsx from "clsx";
import { Download, Menu } from "lucide-react";

const MobileMenu = dynamic(() => import("./MobileMenu"), { ssr: false });

const NAV_LINKS = [
  { name: "About", href: "#about" },
  { name: "Expertise", href: "#expertise" },
  { name: "Projects", href: "#projects" },
  { name: "Automation", href: "#automation" },
  { name: "Experience", href: "#experience" },
  { name: "Services", href: "#services" },
  { name: "Contact", href: "#contact" },
];

export default function Navbar() {
  const lenis = useLenis();
  const { scrollY } = useScroll();
  const [isScrolled, setIsScrolled] = useState(false);
  const [activeSection, setActiveSection] = useState<string>("");
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [hasOpenedMobileMenu, setHasOpenedMobileMenu] = useState(false);
  const [hoveredLink, setHoveredLink] = useState<string | null>(null);

  useMotionValueEvent(scrollY, "change", (latest) => {
    setIsScrolled(latest > 20);
    if (latest < 200) setActiveSection("");
  });

  useEffect(() => {
    const ids = NAV_LINKS.map((l) => l.href.slice(1));
    const sections = ids
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    if (sections.length === 0 || typeof IntersectionObserver === "undefined") return;

    const intersectingRatios = new Map<string, number>();
    let observer: IntersectionObserver | null = null;

    const createObserver = () => {
      observer?.disconnect();
      intersectingRatios.clear();
      const vh = window.innerHeight;
      const topMargin = -Math.round(vh * 0.25);
      const bottomMargin = -Math.round(vh * 0.55);

      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              intersectingRatios.set(entry.target.id, entry.intersectionRatio);
            } else {
              intersectingRatios.delete(entry.target.id);
            }
          }

          let nextActive = "";
          let maxRatio = -1;
          for (const [id, ratio] of intersectingRatios.entries()) {
            if (ratio > maxRatio) {
              maxRatio = ratio;
              nextActive = id;
            }
          }
          setActiveSection(nextActive);
        },
        { rootMargin: `${topMargin}px 0px ${bottomMargin}px 0px`, threshold: [0, 0.25, 0.5] }
      );

      sections.forEach((sec) => observer?.observe(sec));
    };

    createObserver();
    window.addEventListener("resize", createObserver, { passive: true });
    return () => {
      window.removeEventListener("resize", createObserver);
      observer?.disconnect();
    };
  }, []);

  const scrollToTop = (e: React.MouseEvent) => {
    e.preventDefault();
    setActiveSection("");
    if (lenis) {
      lenis.scrollTo(0);
    } else {
      const prefersReducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: 0, behavior: prefersReducedMotion ? "auto" : "smooth" });
    }
  };

  return (
    <>
      <motion.header
        initial={{ y: -100, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
        className={clsx(
          "fixed top-0 left-0 right-0 z-40 transition-all duration-300 ease-in-out h-[68px] md:h-[72px] lg:h-[76px] flex items-center",
          isScrolled
            ? "bg-background/20 backdrop-blur-xl border-b border-white/[0.08] shadow-[0_4px_30px_rgba(0,0,0,0.05)]"
            : "bg-transparent border-b border-transparent shadow-none"
        )}
      >
        <div className="relative max-w-[1400px] w-full mx-auto px-8 flex items-center justify-between h-full">
          {/* Logo */}
          <a
            href="#"
            onClick={scrollToTop}
            className="flex items-center text-2xl font-bold tracking-tighter text-white/90 hover:text-white transition-colors relative group select-none"
            aria-label="D. Scroll to top"
          >
            <span className="relative">
              D
              {/* Subtle glass effect behind the logo on hover */}
              <span className="absolute inset-0 bg-white/10 blur-md rounded-full opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
            </span>
            <span className="text-primary">.</span>
          </a>

          {/* Desktop Navigation */}
          <nav className="hidden lg:flex items-center justify-center gap-1 xl:gap-6 flex-1 min-w-0 px-4 h-full" onMouseLeave={() => setHoveredLink(null)}>
            {NAV_LINKS.map((link) => {
              const isActive = activeSection === link.name.toLowerCase();
              return (
                <Link
                  key={link.name}
                  href={link.href}
                  onMouseEnter={() => setHoveredLink(link.name)}
                  onClick={() => setActiveSection(link.name.toLowerCase())}
                  className={clsx(
                    "relative px-3 xl:px-4 py-2 text-[15px] font-medium transition-colors duration-200 whitespace-nowrap",
                    isActive ? "text-white" : "text-gray-custom hover:text-white"
                  )}
                >
                  {link.name}
                  
                  {/* Hover Background/Underline effect */}
                  {hoveredLink === link.name && (
                    <motion.div
                      layoutId="navbar-hover"
                      className="absolute left-1/2 -translate-x-1/2 -bottom-1 h-1 w-1 bg-primary rounded-full opacity-80"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ type: "spring", stiffness: 400, damping: 30 }}
                    />
                  )}

                  {/* Active Indicator */}
                  {isActive && hoveredLink !== link.name && (
                    <motion.div
                      layoutId="navbar-active"
                      className="absolute left-1/2 -translate-x-1/2 -bottom-1 h-1 w-1 bg-primary/50 rounded-full"
                      transition={{ type: "spring", stiffness: 400, damping: 30 }}
                    />
                  )}
                </Link>
              );
            })}
          </nav>

          {/* Desktop Resume Button */}
          <a
            href="/resume.pdf"
            download="Dhanush_AV_Resume.pdf"
            className="hidden lg:flex shrink-0 items-center gap-2 px-6 py-2.5 rounded-full text-[15px] font-medium bg-gradient-to-r from-[#4F8CFF] to-[#6A5CFF] text-white hover:scale-[1.03] transition-all duration-250 shadow-[0_4px_14px_0_rgba(79,140,255,0.39)] hover:shadow-[0_6px_20px_rgba(79,140,255,0.23)]"
          >
            Resume <Download className="w-4 h-4" />
          </a>

          {/* Mobile Menu Toggle */}
          <button
            onClick={() => {
              setHasOpenedMobileMenu(true);
              setIsMobileMenuOpen(true);
            }}
            className="lg:hidden p-2 -mr-2 text-gray-custom hover:text-white transition-colors"
            aria-label="Open menu"
            aria-expanded={isMobileMenuOpen}
          >
            <Menu className="w-6 h-6" />
          </button>
        </div>
      </motion.header>

      {/* Mobile Menu Component (loaded on demand) */}
      {hasOpenedMobileMenu && (
        <MobileMenu
          isOpen={isMobileMenuOpen}
          onClose={() => setIsMobileMenuOpen(false)}
          links={NAV_LINKS}
        />
      )}
    </>
  );
}
