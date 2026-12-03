import { Skeleton } from '@/components/ui/skeleton'
import styles from './review-card.module.css'

export function ReviewListSkeleton({ count = 2 }: { count?: number }) {
  return <div className={styles.reviewLoadingList} role="status" aria-label="Loading reviews" aria-busy="true">
    {Array.from({ length: count }, (_, index) => <div className={styles.reviewLoadingCard} key={index} aria-hidden="true">
      <div className={styles.reviewLoadingHead}><Skeleton className={styles.reviewLoadingAvatar}/><div className={styles.reviewLoadingIdentity}><Skeleton className={styles.reviewLoadingName}/><Skeleton className={styles.reviewLoadingDate}/></div><Skeleton className={styles.reviewLoadingStars}/></div>
      <div className={styles.reviewLoadingTags}>{[0,1,2].map(i => <Skeleton key={i}/>)}</div>
      <Skeleton className={styles.reviewLoadingLine}/><Skeleton className={styles.reviewLoadingShort}/>
    </div>)}
  </div>
}
