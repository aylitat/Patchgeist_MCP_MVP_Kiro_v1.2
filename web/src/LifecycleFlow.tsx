import { useId } from 'react';
import { useI18n } from './i18n';

/**
 * The issue lifecycle as a diagram. The current status glows. The arrows that leave
 * the current status, which are the moves that are legal from here, are lit. Every
 * other arrow stays dim. The rules match the server's transition table.
 */
const NODES: Record<string, { x: number; y: number; label: string }> = {
  open: { x: 60, y: 80, label: 'open' },
  in_progress: { x: 230, y: 80, label: 'in progress' },
  review: { x: 400, y: 80, label: 'review' },
  done: { x: 560, y: 80, label: 'done' },
  blocked: { x: 230, y: 200, label: 'blocked' },
  cancelled: { x: 400, y: 200, label: 'cancelled' },
};

const EDGES: { from: string; to: string; action: string; curve?: number }[] = [
  { from: 'open', to: 'in_progress', action: 'accept' },
  { from: 'in_progress', to: 'review', action: 'submit' },
  { from: 'review', to: 'done', action: 'approve' },
  { from: 'review', to: 'in_progress', action: 'reject', curve: -34 },
  { from: 'in_progress', to: 'blocked', action: 'block' },
  { from: 'blocked', to: 'in_progress', action: 'unblock', curve: -0 },
  { from: 'open', to: 'cancelled', action: 'cancel', curve: 40 },
  { from: 'in_progress', to: 'cancelled', action: 'cancel', curve: 30 },
];

const W = 620;
const H = 290;
const R = 30;

function point(from: { x: number; y: number }, to: { x: number; y: number }, offset: number) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const start = { x: from.x + ux * R, y: from.y + uy * R };
  const end = { x: to.x - ux * (R + 6), y: to.y - uy * (R + 6) };
  const mid = { x: (start.x + end.x) / 2 - uy * offset, y: (start.y + end.y) / 2 + ux * offset };
  return { start, end, mid };
}

export function LifecycleFlow({ status }: { status: string }) {
  const { t } = useI18n();
  const markerId = useId().replace(/:/g, '');
  const legal = new Set(EDGES.filter((e) => e.from === status).map((e) => e.to + ':' + e.action));
  const current = NODES[status];
  const currentLabel = current ? t(current.label) : status;

  return (
    <figure className="flow" aria-label={t('Lifecycle diagram, current status {status}', { status: currentLabel })}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-hidden="true">
        <defs>
          <marker id={`arrow-${markerId}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
          </marker>
          <linearGradient id={`lit-${markerId}`} x1="0" x2="1">
            <stop offset="0%" style={{ stopColor: 'var(--echo-accent)' }} />
            <stop offset="100%" style={{ stopColor: 'var(--echo-primary-cap-ink)' }} />
          </linearGradient>
        </defs>

        {EDGES.map((edge) => {
          const from = NODES[edge.from];
          const to = NODES[edge.to];
          if (!from || !to) return null;
          const { start, end, mid } = point(from, to, edge.curve ?? 0);
          const isLit = edge.from === status;
          const d = edge.curve ? `M ${start.x} ${start.y} Q ${mid.x} ${mid.y} ${end.x} ${end.y}` : `M ${start.x} ${start.y} L ${end.x} ${end.y}`;
          return (
            <g key={`${edge.from}-${edge.to}-${edge.action}`} className={isLit ? 'edge lit' : 'edge'} style={{ color: isLit ? 'var(--echo-primary-cap-ink)' : 'var(--echo-primary-cap-base)' }}>
              <path d={d} fill="none" stroke={isLit ? `url(#lit-${markerId})` : 'currentColor'} strokeWidth={isLit ? 2.4 : 1.5} strokeDasharray={isLit ? '7 6' : undefined} markerEnd={`url(#arrow-${markerId})`} />
              <text x={mid.x} y={mid.y - 6} textAnchor="middle" className="edge-label" opacity={isLit ? 1 : 0.45}>
                {t(edge.action)}
              </text>
            </g>
          );
        })}

        {Object.entries(NODES).map(([key, node]) => {
          const isCurrent = key === status;
          const isNext = [...legal].some((l) => l.startsWith(key + ':'));
          return (
            <g key={key} transform={`translate(${node.x}, ${node.y})`}>
              {isCurrent && <circle r={R + 10} className="pulse" />}
              <circle r={R} className={`node ${isCurrent ? 'node-current' : isNext ? 'node-next' : ''} n-${key}`} />
              <text y={4} textAnchor="middle" className="node-label">
                {t(node.label)}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="note">
        {current ? t('Now: {status}. Lit arrows are the moves that are legal from here.', { status: currentLabel }) : t('Unknown status {status}', { status })}
      </figcaption>
    </figure>
  );
}
