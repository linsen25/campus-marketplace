import { Star } from 'lucide-react'

export function RatingStars({
  rating,
  count,
  emptyLabel = 'New',
  compact = false,
}: {
  rating: number | null
  count: number
  emptyLabel?: string
  compact?: boolean
}) {
  if (!count || rating === null)
    return <span aria-label={emptyLabel}>{emptyLabel}</span>
  return (
    <span
      aria-label={`${rating.toFixed(1)} out of 5 from ${count} reviews`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 2,
        color: '#f3c86b',
      }}
    >
      {Array.from({ length: compact ? 1 : 5 }, (_, index) => (
        <Star
          key={index}
          size={15}
          fill={
            compact || rating >= index + 1
              ? 'currentColor'
              : rating >= index + 0.5
              ? 'currentColor'
              : 'none'
          }
          strokeWidth={2}
        />
      ))}
      <strong style={{ color: 'inherit', marginLeft: 5 }}>
        {rating.toFixed(1)}
      </strong>
      <span style={{ color: '#bba9ca', marginLeft: 3 }}>({count})</span>
    </span>
  )
}
