"use client";

import Link from "next/link";

export default function ErrorPage({
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  return (
    <section className="min-h-[calc(100vh-76px)] flex flex-col items-center justify-center px-6 py-24 text-center bg-background text-foreground">
      <p className="text-xs font-semibold uppercase tracking-[0.25em] text-primary mb-4">
        Error
      </p>
      <h1 className="text-4xl md:text-5xl font-bold tracking-tight text-white mb-4">
        Something Went Wrong
      </h1>
      <p className="text-gray-custom max-w-md mb-8 leading-relaxed">
        An unexpected error occurred while rendering this page. Please try again.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-4">
        <button
          type="button"
          onClick={() => unstable_retry()}
          className="inline-flex items-center justify-center px-7 py-3 rounded-full bg-gradient-to-r from-[#4F8CFF] to-[#6A5CFF] text-white text-sm font-medium hover:scale-[1.03] transition-transform cursor-pointer"
        >
          Try Again
        </button>
        <Link
          href="/"
          className="inline-flex items-center justify-center px-7 py-3 rounded-full bg-white/5 border border-white/10 text-white text-sm font-medium hover:bg-white/10 transition-colors"
        >
          Return Home
        </Link>
      </div>
    </section>
  );
}
