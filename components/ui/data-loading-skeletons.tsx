import { Skeleton } from '@/components/ui/skeleton'
import card from '@/components/listings/welcome-demo-cards.module.css'
import skeletonStyles from './skeleton.module.css'

/** Inline placeholder fits existing paragraphs, headings and definition values. */
export function LoadingLine({ label, width = '8rem', height = 16 }: { label: string; width?: string; height?: number }) {
  return <span className={skeletonStyles.skeleton} role="status" aria-label={label} style={{ display: 'inline-block', verticalAlign: 'middle', width, maxWidth: '100%', height }} />
}

/** Match the actual form's label and control geometry, without fake values. */
export function LoadingFields({ label, count = 2, action = false }: { label: string; count?: number; action?: boolean }) {
  return <div role="status" aria-label={label} style={{ display: 'grid', gap: 16, minWidth: 0, width: '100%' }}>
    {Array.from({ length: count }, (_, index) => <div key={index} style={{ display: 'grid', gap: 8 }} aria-hidden="true">
      <Skeleton style={{ width: '40%', height: 14 }} />
      <Skeleton style={{ width: '100%', height: 48, borderRadius: 12 }} />
    </div>)}
    {action && <Skeleton style={{ width: '100%', height: 40, borderRadius: 999 }} />}
  </div>
}

export function ShopCardLoadingGrid({ className, label = 'Loading shops', count = 5 }: { className: string; label?: string; count?: number }) {
  return <div className={className} role="status" aria-label={label}>
    {Array.from({ length: count }, (_, index) => <article key={index} className={card.shopCard} aria-hidden="true">
      <Skeleton className={card.shopMedia} />
      <div className={card.shopInfo}>
        <Skeleton style={{ width: '68%', height: 26 }} />
        <Skeleton style={{ width: '46%', height: 16 }} />
        <Skeleton style={{ width: '80%', height: 24 }} />
        <Skeleton style={{ width: '54%', height: 16 }} />
        <Skeleton style={{ width: '100%', height: 48, borderRadius: 999 }} />
      </div>
    </article>)}
  </div>
}

export function ProfileSummaryLoading({ label }: { label: string }) {
  return <div role="status" aria-label={label} style={{ display: 'grid', gap: 16 }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <Skeleton style={{ width: 48, height: 48, borderRadius: '50%', flexShrink: 0 }} />
      <div style={{ flex: 1, display: 'grid', gap: 8 }}><Skeleton style={{ width: '62%', height: 20 }} /><Skeleton style={{ width: '42%', height: 14 }} /></div>
    </div>
    {Array.from({ length: 6 }, (_, index) => <div key={index} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}><Skeleton style={{ width: '45%', height: 16 }} /><Skeleton style={{ width: '32%', height: 16 }} /></div>)}
  </div>
}

export function ListingDetailLoading() {
  return <article role="status" aria-label="Loading listing" className="grid min-w-0 grid-cols-1 items-start gap-6 tablet:grid-cols-2">
    <Skeleton style={{ width: '100%', aspectRatio: '4 / 5' }} />
    <div style={{ display: 'grid', gap: 16 }}><Skeleton style={{ width: '75%', height: 28 }} /><Skeleton style={{ width: '30%', height: 32 }} /><LoadingFields label="Loading listing details" count={3} action /></div>
  </article>
}
