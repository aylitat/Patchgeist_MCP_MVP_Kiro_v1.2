import { useI18n } from './i18n';

const STATUS_KEY: Record<string, string> = {
  open: 'open',
  in_progress: 'in progress',
  blocked: 'blocked',
  review: 'review',
  done: 'done',
  cancelled: 'cancelled',
  pending: 'pending',
  approved: 'approved',
  rejected: 'rejected',
  executed: 'executed',
  claimed: 'claimed',
};

/**
 * A coloured status badge. The colour is tied to the raw status, so the meaning does
 * not depend on the language. The text is translated.
 */
export function Chip({ value }: { value: string }) {
  const { t } = useI18n();
  return <span className={`chip s-${value}`}>{t(STATUS_KEY[value] ?? value)}</span>;
}
