import { Flag } from 'lucide-react';
import type { CustomerOrderSummary, CustomerProfile } from '../shared/types';

interface CustomerFlagBadgeProps {
  profile: CustomerProfile | null | undefined;
  summary?: CustomerOrderSummary | null;
  testId?: string;
  compact?: boolean;
  showReason?: boolean;
}

export function buildCustomerFlagTooltip(
  profile: CustomerProfile | null | undefined,
  summary?: CustomerOrderSummary | null
): string {
  if (!profile?.isFlagged) return '';
  const parts: string[] = ['Flagged customer'];
  if (profile.flagReason) {
    parts.push(profile.flagReason);
  }
  if (summary && summary.waitlistCount > 0) {
    parts.push(
      `${summary.completedCount}/${summary.waitlistCount} waitlists completed`
    );
  }
  if (profile.notes) {
    const trimmed = profile.notes.length > 140 ? `${profile.notes.slice(0, 140)}...` : profile.notes;
    parts.push(`Note: ${trimmed}`);
  }
  return parts.join(' · ');
}

export function CustomerFlagBadge({
  profile,
  summary,
  testId,
  compact = false,
  showReason = false,
}: CustomerFlagBadgeProps) {
  if (!profile?.isFlagged) return null;

  const tooltip = buildCustomerFlagTooltip(profile, summary);

  if (compact) {
    return (
      <span
        data-testid={testId}
        title={tooltip}
        aria-label={tooltip}
        className="inline-flex shrink-0 items-center text-[#F87171]"
      >
        <Flag className="h-3 w-3 fill-[#DC2626]/40 text-[#F87171]" aria-hidden="true" />
      </span>
    );
  }

  return (
    <span
      data-testid={testId}
      title={tooltip}
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] font-semibold text-[#F87171]"
    >
      <Flag className="h-3 w-3 shrink-0 fill-[#DC2626]/40 text-[#F87171]" aria-hidden="true" />
      <span>Flagged</span>
      {showReason && profile.flagReason && (
        <span className="max-w-[220px] truncate font-normal text-[#FCA5A5]">
          · {profile.flagReason}
        </span>
      )}
    </span>
  );
}
