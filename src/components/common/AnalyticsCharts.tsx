import React from 'react';
import { formatGrade } from '../../engine/gradeMath';
import type { GradeDistribution } from '../../engine/analytics';
import type { LomloeKeyCompetenceDef } from '../../types/gradebook';

export const DISTRIBUTION_SEGMENTS = [
  {
    key: 'insuficiente' as const,
    label: 'Insuficiente',
    shortLabel: 'IN (<5)',
    color: '#F43F5E',
    softBg: '#FFE4E6',
    textColor: '#9F1239',
  },
  {
    key: 'suficiente' as const,
    label: 'Suficiente',
    shortLabel: 'SU (5–6)',
    color: '#F97316',
    softBg: '#FFEDD5',
    textColor: '#9A3412',
  },
  {
    key: 'bien' as const,
    label: 'Bien',
    shortLabel: 'BI (6–7)',
    color: '#EAB308',
    softBg: '#FEF9C3',
    textColor: '#854D0E',
  },
  {
    key: 'notable' as const,
    label: 'Notable',
    shortLabel: 'NT (7–9)',
    color: '#3B82F6',
    softBg: '#DBEAFE',
    textColor: '#1E40AF',
  },
  {
    key: 'sobresaliente' as const,
    label: 'Sobresaliente',
    shortLabel: 'SB (9–10)',
    color: '#10B981',
    softBg: '#D1FAE5',
    textColor: '#065F46',
  },
] as const;

export function getSemanticGradeTone(grade: number | null, passThreshold = 5): {
  bg: string;
  border: string;
  text: string;
  bar: string;
} {
  if (grade === null || !Number.isFinite(grade)) {
    return {
      bg: '#F8FAFC',
      border: '#E2E8F0',
      text: '#64748B',
      bar: '#CBD5E1',
    };
  }
  if (grade < passThreshold) {
    return {
      bg: '#FFF1F2',
      border: '#FECDD3',
      text: '#BE123C',
      bar: '#F43F5E',
    };
  }
  if (grade < Math.max(passThreshold + 1, 6)) {
    return {
      bg: '#FFF7ED',
      border: '#FED7AA',
      text: '#C2410C',
      bar: '#F97316',
    };
  }
  if (grade < 7) {
    return {
      bg: '#FEFCE8',
      border: '#FEF08A',
      text: '#A16207',
      bar: '#EAB308',
    };
  }
  if (grade < 9) {
    return {
      bg: '#EFF6FF',
      border: '#BFDBFE',
      text: '#1D4ED8',
      bar: '#3B82F6',
    };
  }
  return {
    bg: '#ECFDF5',
    border: '#A7F3D0',
    text: '#047857',
    bar: '#10B981',
  };
}

export const GradeBadgePill: React.FC<{
  grade: number | null;
  decimals?: number;
  passThreshold?: number;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  suffix?: string;
}> = ({ grade, decimals = 2, passThreshold = 5, size = 'sm', suffix = '' }) => {
  const tone = getSemanticGradeTone(grade, passThreshold);
  const sizeClass =
    size === 'xs'
      ? 'px-1.5 py-0.5 text-[10.5px]'
      : size === 'md'
        ? 'px-2.5 py-1 text-sm'
        : size === 'lg'
          ? 'px-3 py-1.5 text-lg'
          : 'px-2 py-0.5 text-xs';

  return (
    <span
      style={{
        backgroundColor: tone.bg,
        borderColor: tone.border,
        color: tone.text,
      }}
      className={`inline-flex items-center justify-center rounded-lg border font-bold tabular-nums leading-none ${sizeClass}`}
    >
      {grade !== null && Number.isFinite(grade)
        ? `${formatGrade(grade, decimals)}${suffix}`
        : '—'}
    </span>
  );
};

/** Compact stacked horizontal bar of the 5 grade intervals */
export const GradeDistributionBar: React.FC<{
  distribution: GradeDistribution;
  heightClass?: string;
  showLegend?: boolean;
}> = ({ distribution, heightClass = 'h-2', showLegend = false }) => {
  const total = distribution.total;
  if (total === 0) {
    return (
      <div className={`w-full ${heightClass} rounded-full bg-slate-100 border border-slate-200/70`} />
    );
  }

  return (
    <div className="space-y-1.5">
      <div
        className={`w-full ${heightClass} rounded-full overflow-hidden flex bg-slate-100 ring-1 ring-inset ring-black/5`}
        role="img"
        aria-label={`Distribución de ${total} calificaciones: ${distribution.insuficiente} insuficientes, ${distribution.suficiente} suficientes, ${distribution.bien} bien, ${distribution.notable} notables, ${distribution.sobresaliente} sobresalientes`}
      >
        {DISTRIBUTION_SEGMENTS.map((seg) => {
          const count = distribution[seg.key];
          if (count <= 0) return null;
          const pct = (count / total) * 100;
          return (
            <div
              key={seg.key}
              style={{ width: `${pct}%`, backgroundColor: seg.color }}
              title={`${seg.label}: ${count} (${Math.round(pct)}%)`}
              className="h-full first:rounded-l-full last:rounded-r-full transition-all"
            />
          );
        })}
      </div>

      {showLegend && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-slate-600">
          {DISTRIBUTION_SEGMENTS.map((seg) => {
            const count = distribution[seg.key];
            const pct = total > 0 ? Math.round((count / total) * 100) : 0;
            return (
              <span key={seg.key} className="inline-flex items-center gap-1 tabular-nums">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: seg.color }}
                />
                <span className="font-medium">{seg.shortLabel}:</span>
                <strong className="text-slate-800">{count}</strong>
                <span className="text-slate-400">({pct}%)</span>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
};

/** Crisp SVG Donut Chart for grade distribution + pass rate center */
export const GradeDistributionDonut: React.FC<{
  distribution: GradeDistribution;
  passRate: number | null;
  size?: number;
}> = ({ distribution, passRate, size = 148 }) => {
  const strokeWidth = 18;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const center = size / 2;
  const total = distribution.total;

  let offsetAcc = 0;
  const arcs =
    total > 0
      ? DISTRIBUTION_SEGMENTS.map((seg) => {
          const count = distribution[seg.key];
          const fraction = count / total;
          const length = fraction * circumference;
          const dashOffset = -offsetAcc;
          offsetAcc += length;
          return { seg, count, pct: Math.round(fraction * 100), length, dashOffset };
        }).filter((a) => a.count > 0)
      : [];

  return (
    <div className="flex flex-col sm:flex-row items-center gap-4">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="block"
          role="img"
          aria-label={
            passRate !== null
              ? `Aprobados: ${passRate}% sobre ${total} evaluaciones`
              : 'Sin calificaciones registradas'
          }
        >
          <circle
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            stroke="#F1F5F9"
            strokeWidth={strokeWidth}
          />
          <g transform={`rotate(-90 ${center} ${center})`}>
            {arcs.map((a) => (
              <circle
                key={a.seg.key}
                cx={center}
                cy={center}
                r={radius}
                fill="none"
                stroke={a.seg.color}
                strokeWidth={strokeWidth}
                strokeDasharray={`${Math.max(0, a.length - 1)} ${circumference}`}
                strokeDashoffset={a.dashOffset}
                strokeLinecap="butt"
              >
                <title>{`${a.seg.label}: ${a.count} (${a.pct}%)`}</title>
              </circle>
            ))}
          </g>
          <text
            x={center}
            y={center - 3}
            textAnchor="middle"
            className="fill-slate-900 font-extrabold"
            style={{ fontSize: '21px' }}
          >
            {passRate !== null ? `${Math.round(passRate)}%` : '—'}
          </text>
          <text
            x={center}
            y={center + 14}
            textAnchor="middle"
            className="fill-slate-500 font-semibold"
            style={{ fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}
          >
            Aprobados
          </text>
        </svg>
      </div>

      <div className="flex-1 w-full space-y-1.5">
        {DISTRIBUTION_SEGMENTS.map((seg) => {
          const count = distribution[seg.key];
          const pct = total > 0 ? Math.round((count / total) * 100) : 0;
          return (
            <div key={seg.key} className="flex items-center gap-2 text-xs">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: seg.color }}
              />
              <span className="w-24 text-slate-700 font-medium truncate">{seg.label}</span>
              <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${pct}%`, backgroundColor: seg.color }}
                />
              </div>
              <span className="w-16 text-right tabular-nums text-[11px] text-slate-700 font-semibold shrink-0">
                {count} <span className="text-slate-400 font-normal">({pct}%)</span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export interface RadarDatum {
  competence: LomloeKeyCompetenceDef;
  value: number | null; // 0..10
  secondaryValue?: number | null; // e.g., class average when viewing a student
}

/** Crisp 8-axis SVG Radar chart for LOMLOE Key Competences */
export const LomloeRadarChart: React.FC<{
  data: RadarDatum[];
  size?: number;
  primaryLabel?: string;
  secondaryLabel?: string;
  primaryColor?: string;
}> = ({
  data,
  size = 248,
  primaryLabel = 'Media',
  secondaryLabel,
  primaryColor = '#2563EB',
}) => {
  const count = data.length;
  if (count < 3) return null;

  const cx = size / 2;
  const cy = size / 2;
  const maxR = size * 0.34;
  const rings = [2.5, 5, 7.5, 10];

  const polar = (idx: number, val: number) => {
    const angle = (Math.PI * 2 * idx) / count - Math.PI / 2;
    const r = (Math.max(0, Math.min(10, val)) / 10) * maxR;
    return {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    };
  };

  const buildPolygonPoints = (vals: Array<number | null>) =>
    vals
      .map((v, i) => {
        const pt = polar(i, v ?? 0);
        return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
      })
      .join(' ');

  const hasPrimary = data.some((d) => d.value !== null);
  const hasSecondary = data.some(
    (d) => d.secondaryValue !== undefined && d.secondaryValue !== null
  );

  return (
    <div className="flex flex-col items-center">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="block max-w-full"
        role="img"
        aria-label="Gráfico radar de Competencias Clave LOMLOE"
      >
        {/* Concentric polygons */}
        {rings.map((ring) => {
          const pts = data
            .map((_, i) => {
              const p = polar(i, ring);
              return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
            })
            .join(' ');
          const isPassRing = ring === 5;
          return (
            <polygon
              key={ring}
              points={pts}
              fill={ring === 10 ? '#F8FAFC' : 'none'}
              stroke={isPassRing ? '#94A3B8' : '#E2E8F0'}
              strokeWidth={isPassRing ? 1.1 : 0.8}
              strokeDasharray={isPassRing ? '3 2.5' : undefined}
            />
          );
        })}

        {/* Axis spokes */}
        {data.map((d, i) => {
          const outer = polar(i, 10);
          return (
            <line
              key={d.competence.id}
              x1={cx}
              y1={cy}
              x2={outer.x}
              y2={outer.y}
              stroke="#E2E8F0"
              strokeWidth={0.8}
            />
          );
        })}

        {/* Secondary polygon (e.g. class mean) */}
        {hasSecondary && (
          <polygon
            points={buildPolygonPoints(data.map((d) => d.secondaryValue ?? 0))}
            fill="rgba(100, 116, 139, 0.14)"
            stroke="#64748B"
            strokeWidth={1.5}
            strokeDasharray="4 3"
          />
        )}

        {/* Primary polygon */}
        {hasPrimary && (
          <polygon
            points={buildPolygonPoints(data.map((d) => d.value ?? 0))}
            fill={`${primaryColor}24`}
            stroke={primaryColor}
            strokeWidth={2}
          />
        )}

        {/* Vertices & labels */}
        {data.map((d, i) => {
          const labelPt = polar(i, 12.15);
          const valPt = d.value !== null ? polar(i, d.value) : null;
          return (
            <g key={d.competence.id}>
              {valPt && (
                <circle
                  cx={valPt.x}
                  cy={valPt.y}
                  r={3.8}
                  fill={d.competence.color}
                  stroke="#FFFFFF"
                  strokeWidth={1.5}
                >
                  <title>{`${d.competence.code} (${d.competence.shortName}): ${formatGrade(d.value, 2)}`}</title>
                </circle>
              )}
              <text
                x={labelPt.x}
                y={labelPt.y - 1}
                textAnchor="middle"
                dominantBaseline="central"
                style={{ fontSize: '9.5px', fontWeight: 800, fill: '#334155' }}
              >
                {d.competence.code}
              </text>
              <text
                x={labelPt.x}
                y={labelPt.y + 10}
                textAnchor="middle"
                dominantBaseline="central"
                style={{
                  fontSize: '9px',
                  fontWeight: 700,
                  fill: d.value !== null ? d.competence.color : '#94A3B8',
                }}
              >
                {d.value !== null ? formatGrade(d.value, 1) : '—'}
              </text>
            </g>
          );
        })}
      </svg>

      {(secondaryLabel || primaryLabel) && (
        <div className="flex flex-wrap items-center justify-center gap-3 text-[10.5px] text-slate-600 mt-1">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <span
              className="w-3 h-1.5 rounded-full"
              style={{ backgroundColor: primaryColor }}
            />
            <span>{primaryLabel}</span>
          </span>
          {secondaryLabel && hasSecondary && (
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-500">
              <span className="w-3 h-0 border-t-2 border-dashed border-slate-500" />
              <span>{secondaryLabel}</span>
            </span>
          )}
          <span className="inline-flex items-center gap-1 text-slate-400">
            <span className="w-2.5 h-0 border-t border-dashed border-slate-400" />
            <span>Aprobado (5,0)</span>
          </span>
        </div>
      )}
    </div>
  );
};

export interface ComparisonBarItem {
  id: string;
  label: string;
  sublabel?: string;
  value: number | null; // 0..10
  passRate?: number | null;
  accentColor?: string;
  badgeText?: string;
}

/** Crisp horizontal comparison bars with 5.0 pass threshold guide */
export const HorizontalComparisonBars: React.FC<{
  items: ComparisonBarItem[];
  passThreshold?: number;
  emptyText?: string;
}> = ({ items, passThreshold = 5, emptyText = 'Sin datos suficientes todavía.' }) => {
  if (items.length === 0) {
    return <p className="text-xs text-slate-500 italic py-2">{emptyText}</p>;
  }

  const thresholdPct = (passThreshold / 10) * 100;

  return (
    <div className="space-y-2">
      {items.map((item) => {
        const val = item.value;
        const pct = val !== null ? Math.max(0, Math.min(100, (val / 10) * 100)) : 0;
        const tone = getSemanticGradeTone(val, passThreshold);
        const barFill = item.accentColor ?? tone.bar;

        return (
          <div key={item.id} className="space-y-0.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0 flex items-center gap-1.5">
                {item.accentColor && (
                  <span
                    className="w-2 h-2 rounded-full shrink-0 border border-black/10"
                    style={{ backgroundColor: item.accentColor }}
                  />
                )}
                <span className="font-semibold text-slate-800 truncate">{item.label}</span>
                {item.sublabel && (
                  <span className="text-[10.5px] text-slate-400 truncate hidden sm:inline">
                    · {item.sublabel}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0 tabular-nums">
                {item.badgeText && (
                  <span className="text-[10px] font-semibold text-slate-500">
                    {item.badgeText}
                  </span>
                )}
                {item.passRate !== undefined && item.passRate !== null && (
                  <span className="text-[10.5px] text-slate-500">
                    {Math.round(item.passRate)}% apr.
                  </span>
                )}
                <GradeBadgePill grade={val} passThreshold={passThreshold} size="xs" />
              </div>
            </div>
            <div className="relative h-2.5 w-full rounded-full bg-slate-100 overflow-hidden ring-1 ring-inset ring-black/5">
              {val !== null && (
                <div
                  className="h-full rounded-full transition-all"
                  style={{ width: `${pct}%`, backgroundColor: barFill }}
                />
              )}
              <div
                aria-hidden="true"
                title={`Aprobado (${passThreshold})`}
                style={{ left: `${thresholdPct}%` }}
                className="absolute top-0 bottom-0 w-px bg-slate-400/75"
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};

export interface TermEvolutionPoint {
  label: string;
  primary: number | null;
  secondary?: number | null;
}

/** Crisp SVG line chart for term-by-term grade evolution (0..10 scale) */
export const TermEvolutionChart: React.FC<{
  points: TermEvolutionPoint[];
  primaryLabel?: string;
  secondaryLabel?: string;
  primaryColor?: string;
  height?: number;
}> = ({
  points,
  primaryLabel = 'Media',
  secondaryLabel,
  primaryColor = '#2563EB',
  height = 144,
}) => {
  if (points.length === 0) {
    return <p className="text-xs text-slate-500 italic">Sin evaluaciones registradas.</p>;
  }

  const width = 420;
  const padL = 32;
  const padR = 24;
  const padT = 22;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const getX = (idx: number) =>
    points.length === 1 ? padL + plotW / 2 : padL + (idx / (points.length - 1)) * plotW;
  const getY = (val: number) => padT + plotH - (Math.max(0, Math.min(10, val)) / 10) * plotH;

  const buildPath = (vals: Array<number | null>) => {
    const segments: string[] = [];
    let drawing = false;
    vals.forEach((v, i) => {
      if (v === null || !Number.isFinite(v)) {
        drawing = false;
        return;
      }
      const x = getX(i).toFixed(1);
      const y = getY(v).toFixed(1);
      segments.push(`${drawing ? 'L' : 'M'} ${x} ${y}`);
      drawing = true;
    });
    return segments.join(' ');
  };

  const primaryPath = buildPath(points.map((p) => p.primary));
  const secondaryPath = buildPath(points.map((p) => p.secondary ?? null));
  const hasSecondary = points.some((p) => p.secondary !== undefined && p.secondary !== null);

  return (
    <div className="space-y-1">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block"
        role="img"
        aria-label="Evolución de calificaciones por evaluación"
      >
        {[0, 5, 10].map((tick) => {
          const y = getY(tick);
          return (
            <g key={tick}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke={tick === 5 ? '#94A3B8' : '#E2E8F0'}
                strokeWidth={tick === 5 ? 1 : 0.8}
                strokeDasharray={tick === 5 ? '4 3' : undefined}
              />
              <text
                x={padL - 6}
                y={y + 3}
                textAnchor="end"
                style={{ fontSize: '9.5px', fill: '#64748B', fontWeight: 600 }}
              >
                {tick}
              </text>
            </g>
          );
        })}

        {hasSecondary && secondaryPath && (
          <path
            d={secondaryPath}
            fill="none"
            stroke="#64748B"
            strokeWidth={1.75}
            strokeDasharray="4 3"
          />
        )}

        {primaryPath && (
          <path
            d={primaryPath}
            fill="none"
            stroke={primaryColor}
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {points.map((pt, idx) => {
          const x = getX(idx);
          return (
            <g key={`${pt.label}-${idx}`}>
              <text
                x={x}
                y={height - 7}
                textAnchor="middle"
                style={{ fontSize: '10px', fill: '#475569', fontWeight: 700 }}
              >
                {pt.label}
              </text>
              {pt.secondary !== undefined && pt.secondary !== null && (
                <circle
                  cx={x}
                  cy={getY(pt.secondary)}
                  r={3.2}
                  fill="#64748B"
                  stroke="#FFFFFF"
                  strokeWidth={1.2}
                />
              )}
              {pt.primary !== null && (
                <>
                  <circle
                    cx={x}
                    cy={getY(pt.primary)}
                    r={4.5}
                    fill={primaryColor}
                    stroke="#FFFFFF"
                    strokeWidth={1.8}
                  />
                  <text
                    x={x}
                    y={Math.max(12, getY(pt.primary) - 9)}
                    textAnchor="middle"
                    style={{ fontSize: '10.5px', fill: '#0F172A', fontWeight: 800 }}
                  >
                    {formatGrade(pt.primary, 2)}
                  </text>
                </>
              )}
            </g>
          );
        })}
      </svg>

      <div className="flex flex-wrap items-center gap-3 text-[10.5px] text-slate-600 px-1">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <span
            className="w-3 h-1 rounded-full"
            style={{ backgroundColor: primaryColor }}
          />
          <span>{primaryLabel}</span>
        </span>
        {secondaryLabel && hasSecondary && (
          <span className="inline-flex items-center gap-1.5 text-slate-500">
            <span className="w-3 h-0 border-t-2 border-dashed border-slate-500" />
            <span>{secondaryLabel}</span>
          </span>
        )}
      </div>
    </div>
  );
};
