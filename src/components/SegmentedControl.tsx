import { useCallback, useLayoutEffect, useRef, useState } from "react";

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  count?: number;
  dot?: boolean;
}

interface Props<T extends string> {
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  fullWidth?: boolean;
  compact?: boolean;
  ariaLabel?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  fullWidth = false,
  compact = false,
  ariaLabel,
}: Props<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [pill, setPill] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const measure = useCallback(() => {
    const activeBtn = btnRefs.current[value];
    if (!activeBtn) return;
    setPill({
      left: activeBtn.offsetLeft,
      width: activeBtn.offsetWidth,
      ready: true,
    });
  }, [value]);

  const depsKey = options
    .map((o) => `${o.value}:${o.label}:${o.count ?? ""}:${o.dot ? "1" : ""}`)
    .join("|");

  useLayoutEffect(() => {
    measure();
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(container);
    return () => observer.disconnect();
  }, [measure, depsKey]);

  return (
    <div
      ref={containerRef}
      className={`segmented ${fullWidth ? "segmented-full" : ""} ${compact ? "segmented-compact" : ""}`}
      role="tablist"
      aria-label={ariaLabel}
    >
      {pill.ready && (
        <span
          className="seg-indicator"
          aria-hidden="true"
          style={{
            width: `${pill.width}px`,
            transform: `translateX(${pill.left}px)`,
          }}
        />
      )}
      {options.map((opt) => {
        const isActive = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              btnRefs.current[opt.value] = el;
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            className={`seg-item tabular ${isActive ? "active" : ""}`}
            onClick={() => onChange(opt.value)}
          >
            <span>{opt.label}</span>
            {opt.count !== undefined && opt.count > 0 && (
              <span className="seg-count">{opt.count}</span>
            )}
            {opt.dot && <span className="seg-dot" aria-label="有新版本" />}
          </button>
        );
      })}
    </div>
  );
}
