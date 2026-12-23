import Link from "next/link";

export default function NotFound() {
  return (
    <section className="min-h-[calc(100vh-76px)] flex flex-col items-center justify-center px-6 py-24 text-center bg-background text-foreground">
      <p className="text-xs font-semibold uppercase tracking-[0.25em] text-primary mb-4">
        404
      </p>
      <h1 className="text-4xl md:text-5xl font-bold tracking-tight text-white mb-4">
        Page Not Found
      </h1>
      <p className="text-gray-custom max-w-md mb-8 leading-relaxed">
        The page you are looking for does not exist or may have been moved.
      </p>
      <Link
        href="/"
        className="inline-flex items-center justify-center px-7 py-3 rounded-full bg-gradient-to-r from-[#4F8CFF] to-[#6A5CFF] text-white text-sm font-medium hover:scale-[1.03] transition-transform"
      >
        Return Home
      </Link>
    </section>
  );
}
