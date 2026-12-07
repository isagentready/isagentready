import { useEffect, useState, type ReactElement } from "react";

/** Tracks reading progress through an article element with a top indicator bar. */
export const ReadingProgress = ({ targetId }: { readonly targetId: string }): ReactElement => {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    let frame = 0;
    const measure = (): void => {
      frame = 0;
      const article = document.getElementById(targetId);
      if (article === null) {
        return;
      }
      const rect = article.getBoundingClientRect();
      const total = Math.max(1, article.offsetHeight - window.innerHeight * 0.6);
      const passed = Math.min(Math.max(-rect.top, 0), total);
      setProgress(passed / total);
    };
    const schedule = (): void => {
      if (frame === 0) {
        frame = window.requestAnimationFrame(measure);
      }
    };
    measure();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame !== 0) {
        window.cancelAnimationFrame(frame);
      }
    };
  }, [targetId]);

  return (
    <div
      id="blog-reading-progress"
      aria-hidden="true"
      className="fixed inset-x-0 top-0 z-50 h-0.5 pointer-events-none motion-reduce:hidden"
    >
      <div
        className="h-full w-full origin-left bg-primary transition-transform duration-100 ease-out"
        style={{ transform: `scaleX(${progress})` }}
      />
    </div>
  );
};
