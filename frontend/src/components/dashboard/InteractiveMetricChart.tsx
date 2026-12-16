'use client';

import React, { useId, useState } from 'react';

export interface ChartPoint {
  key: string;
  label: string;
  value: number;
  formattedValue: string;
  secondary?: string;
}

/**
 * Interactive SVG line & area chart adapting cleanly across Light and Dark modes.
 */
export function InteractiveMetricChart({
  title,
  headline,
  subtitle = 'Hover across chart',
  color = '#4F46E5',
  points,
  yAxisFormatter,
}: {
  title: string;
  headline: string;
  subtitle?: string;
  color?: string;
  points: ChartPoint[];
  yAxisFormatter?: (v: number) => string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const gradId = useId();

  const width = 560;
  const height = 190;
  const padLeft = 44;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 26;

  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  const safePoints: ChartPoint[] =
    points.length > 0
      ? points
      : [
          {
            key: '0',
            label: 'Start',
            value: 0,
            formattedValue: yAxisFormatter ? yAxisFormatter(0) : '0',
          },
          {
            key: '1',
            label: 'Today',
            value: 0,
            formattedValue: yAxisFormatter ? yAxisFormatter(0) : '0',
          },
        ];

  const maxRaw = Math.max(...safePoints.map((p) => p.value), 0);
  const maxVal = maxRaw > 0 ? maxRaw * 1.15 : 1;

  const coords = safePoints.map((pt, i) => {
    const x =
      safePoints.length === 1
        ? padLeft + innerW / 2
        : padLeft + (i / (safePoints.length - 1)) * innerW;
    const y = padTop + innerH - (pt.value / maxVal) * innerH;
    return { x, y, pt };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1]!.x.toFixed(1)} ${(padTop + innerH).toFixed(1)} L ${coords[0]!.x.toFixed(1)} ${(padTop + innerH).toFixed(1)} Z`
      : '';

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
    const val = maxVal * ratio;
    return {
      y: padTop + innerH - ratio * innerH,
      label: yAxisFormatter ? yAxisFormatter(val) : String(Math.round(val)),
    };
  });

  const active = hoverIdx !== null && coords[hoverIdx] ? coords[hoverIdx] : null;

  return (
    <div className="ssoma-dash-card rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-[#273449] dark:bg-[#111827]">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{title}</p>
          <p className="mt-0.5 text-xl font-bold tracking-tight tabular-nums text-[#0F172A] dark:text-white">
            {headline}
          </p>
        </div>
        <div className="text-right text-[11px] text-slate-400 dark:text-slate-500">
          {active ? (
            <div className="rounded-lg border border-[#E2E8F0] bg-[#F1F5F9] px-2.5 py-1 text-left text-[#475569] dark:border-[#273449] dark:bg-[#0B1120] dark:text-[#F8FAFC]">
              <p className="font-bold">{active.pt.formattedValue}</p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400">
                {active.pt.label}
                {active.pt.secondary ? ` · ${active.pt.secondary}` : ''}
              </p>
            </div>
          ) : (
            <span>{subtitle}</span>
          )}
        </div>
      </div>

      <div className="relative w-full">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-48 w-full select-none overflow-visible"
          role="img"
          aria-label={`${title} trend chart`}
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.14" />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* Horizontal dotted grid & Y ticks */}
          {ticks.map((tk, idx) => (
            <g key={idx}>
              <line
                x1={padLeft}
                y1={tk.y}
                x2={width - padRight}
                y2={tk.y}
                className="stroke-[#E2E8F0] dark:stroke-[#273449]"
                strokeDasharray="3 4"
                strokeWidth="1"
              />
              <text
                x={padLeft - 8}
                y={tk.y + 3}
                textAnchor="end"
                className="fill-slate-400 text-[10px] dark:fill-slate-500"
              >
                {tk.label}
              </text>
            </g>
          ))}

          {/* X-axis endpoints & midpoint labels */}
          {coords.length > 0 && (
            <>
              <text
                x={coords[0]!.x}
                y={height - 6}
                textAnchor="start"
                className="fill-slate-400 text-[10px] dark:fill-slate-500"
              >
                {coords[0]!.pt.label}
              </text>
              {coords.length > 2 && (
                <text
                  x={coords[Math.floor(coords.length / 2)]!.x}
                  y={height - 6}
                  textAnchor="middle"
                  className="fill-slate-400 text-[10px] dark:fill-slate-500"
                >
                  {coords[Math.floor(coords.length / 2)]!.pt.label}
                </text>
              )}
              {coords.length > 1 && (
                <text
                  x={coords[coords.length - 1]!.x}
                  y={height - 6}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px] dark:fill-slate-500"
                >
                  {coords[coords.length - 1]!.pt.label}
                </text>
              )}
            </>
          )}

          {/* Area fill & Smooth line */}
          {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
          {linePath && (
            <path
              d={linePath}
              fill="none"
              stroke={color}
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Hover vertical guideline & point */}
          {active && (
            <g>
              <line
                x1={active.x}
                y1={padTop}
                x2={active.x}
                y2={padTop + innerH}
                stroke={color}
                strokeOpacity="0.4"
                strokeDasharray="3 3"
              />
              <circle
                cx={active.x}
                cy={active.y}
                r="5"
                className="fill-white dark:fill-[#111827]"
                stroke={color}
                strokeWidth="2.5"
              />
            </g>
          )}

          {/* Invisible hit columns */}
          {coords.map((c, idx) => {
            const colWidth = innerW / Math.max(1, coords.length);
            return (
              <rect
                key={c.pt.key}
                x={Math.max(padLeft, c.x - colWidth / 2)}
                y={padTop}
                width={colWidth}
                height={innerH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
                onClick={() => setHoverIdx(idx)}
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
}
