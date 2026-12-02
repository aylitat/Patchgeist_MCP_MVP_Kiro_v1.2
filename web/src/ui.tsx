import { Badge, type BadgeVariant } from './components/echo/badge';
import { EmptyState } from './components/echo/empty-state';
import { useI18n } from './i18n';
import ghostUrl from './assets/halloween/ghost.svg';

/** An empty list: Echo's EmptyState with the ghost as its illustration. */
export function Empty({ title, description }: { title: string; description?: string }) {
  return (
    <EmptyState
      title={title}
      description={description}
      illustration={<img src={ghostUrl} alt="" width={56} height={62} />}
    />
  );
}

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
 * Badge variant per status. Meaning sits in the variant, not the language:
 * active work is the lit accent, finished work is the LCD readout, closed or
 * blocked work is an outline, and waiting work is neutral.
 */
const STATUS_VARIANT: Record<string, BadgeVariant> = {
  in_progress: 'accent',
  review: 'accent',
  pending: 'accent',
  done: 'lcd',
  executed: 'lcd',
  claimed: 'lcd',
  approved: 'lcd',
  blocked: 'outline',
  cancelled: 'outline',
  rejected: 'outline',
  open: 'neutral',
};

/** A status badge. The variant follows the raw status; the text is translated. */
export function Chip({ value }: { value: string }) {
  const { t } = useI18n();
  return <Badge variant={STATUS_VARIANT[value] ?? 'neutral'}>{t(STATUS_KEY[value] ?? value)}</Badge>;
}
