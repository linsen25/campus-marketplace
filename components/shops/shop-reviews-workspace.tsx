import { ContentReadError } from '@/components/listings/content-state-error'
import { useState } from 'react'
import { Rating } from 'react-advanced-rating'
import { MessageCircle, Reply, Star } from 'lucide-react'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Rating02Expression } from '@/components/ui/rating-02'
import FilterInteraction from '@/components/filter-interaction'
import ShiningButton from '@/components/animata/button/shining-button'
import { ReviewCard } from '@/components/reviews/review-card'
import { Skeleton } from '@/components/ui/skeleton'
import { RatingStars } from '@/components/reviews/rating-stars'
import { ratingBucket, sortReviews, useShopReviews } from '@/components/reviews/use-shop-reviews'
import { useOwnShopProfile } from '@/hooks/use-own-shop-profile'
import { shopPath } from '@/lib/shop-presentation'
import { ShopStorefrontHero } from './shop-storefront-preview'
import styles from './shop-reviews-workspace.module.css'

function Select({label,value,options,onChange}:{label:string;value:string;options:{value:string;label:string}[];onChange:(value:string)=>void}) {
  const [open,setOpen]=useState(false)
  return <div className={styles.filterItem}><FilterInteraction triggerClassName={styles.filterTrigger} panelClassName={styles.filterPanel} label={label} appearance="select" isOpen={open} value={value} options={options} onOpenChange={setOpen} onChange={onChange}/></div>
}
function CardBackdrop({ image }: { image: string }) {
  if (!image) return null
  return <span className={styles.backdrop} aria-hidden="true"><img src={image} alt="" onError={event=>{event.currentTarget.hidden=true}}/></span>
}
function ShopReviewsSkeleton() {
  return <section className={styles.workspace} aria-label="Shop Reviews" aria-busy="true">
    <div className={styles.hero}><Skeleton className={styles.loadingAvatar}/><div className={styles.loadingLines}><Skeleton className={styles.loadingTitle}/><Skeleton className={styles.loadingShort}/></div><Skeleton className={styles.loadingButton}/></div>
    <div className={styles.stats}>{Array.from({length:4},(_,i)=><div key={i} className={styles.statCard}><div className={styles.loadingLines}><Skeleton className={styles.loadingTitle}/><Skeleton className={styles.loadingNumber}/>{Array.from({length:3},(_,j)=><Skeleton key={j} className={styles.loadingLine}/>)}</div></div>)}</div>
    <div className={styles.toolbar}><Skeleton className={styles.loadingTabs}/><Skeleton className={styles.loadingButton}/></div>
    {Array.from({length:2},(_,i)=><div key={i} className={styles.loadingReview}><div className={styles.loadingRow}><Skeleton className={styles.loadingAvatar}/><div className={styles.loadingLines}><Skeleton className={styles.loadingTitle}/><Skeleton className={styles.loadingShort}/></div></div><Skeleton className={styles.loadingLine}/><Skeleton className={styles.loadingShort}/><Skeleton className={styles.loadingLine}/></div>)}
  </section>
}
export function ShopReviewsWorkspace({ username }: { username: string | null }) {
  const profile = useOwnShopProfile(true)
  const shop = profile.status === 'ready' ? profile.shop : null
  const data = useShopReviews(shop?.id)
  const [status,setStatus] = useState('all')
  const [rating,setRating] = useState('all')
  const [tag,setTag] = useState('all')
  const [sort,setSort] = useState('newest')
  if (profile.status === 'loading' || (shop && data.loading)) return <ShopReviewsSkeleton/>
  if (!shop) return <p role="status">Your Shop profile is unavailable. Complete Shop setup or retry from Settings.</p>
  const count = data.summary?.reviewCount
  const replied = data.reviews.filter(row=>row.reply).length
  const complete = count !== undefined && count === data.reviews.length && !data.loading && !data.error
  const replyPercent = complete && count ? Math.round(replied/count*100) : null
  const tags = Array.from(new Set(data.reviews.flatMap(row=>row.quickTags))).sort()
  const filtered = sortReviews(data.reviews.filter(row => (status==='all'||(status==='replied'?Boolean(row.reply):!row.reply)) && (rating==='all'||ratingBucket(row)===Number(rating)) && (tag==='all'||row.quickTags.includes(tag))),sort)
  const image = username && shop.logoPath ? `/api/shop/logo-image/${encodeURIComponent(username)}` : ''
  return <section className={styles.workspace} aria-label="Shop Reviews">
    <div className={styles.hero}><CardBackdrop image={image}/><ShopStorefrontHero shop={{name:shop.name,category:shop.category,description:shop.description,about:shop.about??null,imageUrl:image,emailVerified:false,uwoVerified:false,membershipTier:null}} imageUrl={image} showFavorite={false} ratingDisplay={data.summary ? <RatingStars rating={data.summary.averageRating} count={data.summary.reviewCount} emptyLabel="No reviews yet"/> : <span>—</span>}/>{username && <ShiningButton variant="green" widthMode="intrinsic" href={shopPath(username)}>View Shop</ShiningButton>}</div>
    <div className={styles.stats}>
      <div className={styles.statCard}><CardBackdrop image={image}/><div className={styles.statCopy}><div className={styles.statHeading}><div className={styles.statIcon}><Star/></div><span>Average Shop Rating</span></div><strong>{data.summary?.averageRating?.toFixed(1)??'—'} <small>/ 5</small></strong><div className={styles.summaryStars}><Rating value={data.summary?.averageRating ?? 0} precision={0.5} readOnly color="#f3c86b" inactiveColor="rgba(255,255,255,0.35)" emptyStyle="outline" size="md" animation="none" aria-label={count ? `${data.summary?.averageRating?.toFixed(1) ?? '—'} out of 5` : 'No ratings yet'}/></div><small>{count === undefined ? '—' : `Based on ${count} reviews`}</small></div></div>
      <div className={styles.statCard}><CardBackdrop image={image}/><div className={styles.statCopy}><div className={styles.statHeading}><div className={styles.statIcon}><MessageCircle/></div><span>Total Reviews</span></div><strong>{count??'—'}</strong><div className={styles.breakdown}><span>Replied</span><b>{complete ? replied : '—'}</b><span>Awaiting Reply</span><b>{complete ? (count??0)-replied : '—'}</b></div></div></div>
      <div className={styles.statCard}><CardBackdrop image={image}/><div className={styles.statCopy}><div className={styles.statHeading}><div className={styles.statIcon}><Reply/></div><span>Reply Rate</span></div><div className={styles.replyGauge} role="img" aria-label={replyPercent === null ? 'Reply rate unavailable' : `Reply rate ${replyPercent}%`}><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="41" className={styles.gaugeTrack}/>{replyPercent !== null && replyPercent > 0 && <circle cx="50" cy="50" r="41" pathLength="100" strokeDasharray={`${replyPercent} 100`} className={styles.gaugeValue}/> }</svg><strong>{replyPercent === null ? '—' : `${replyPercent}%`}</strong></div><small>{complete ? `${replied} of ${count} replied` : '—'}</small></div></div>
      <div className={`${styles.statCard} ${styles.distribution}`}><CardBackdrop image={image}/><span>Rating Distribution</span>{[5,4,3,2,1].map(stars=>{const n=data.reviews.filter(row=>ratingBucket(row)===stars).length;const percent=complete&&count ? Math.round(n/count*100):0;return <div key={stars} className={styles.bar}><span>{stars}</span><span className={styles.expression}><Rating02Expression value={stars}/></span><span className={styles.track} role="progressbar" aria-label={`${stars} star reviews`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={complete?percent:undefined}><span style={{width:`${percent}%`}}/></span><small>{complete?`${percent}%`:'—'}</small></div>})}</div>
    </div>
    <div className={styles.toolbar}><SegmentedControl className={styles.tabs} ariaLabel="Reply status" value={status} items={[{value:'all',label:'All Reviews'},{value:'waiting',label:'Awaiting Reply'},{value:'replied',label:'Replied'}]} onChange={setStatus}/><div className={styles.filters}>
      <Select label="Ratings" value={rating} options={[{value:'all',label:'All Ratings'},...[5,4,3,2,1].map(n=>({value:String(n),label:`${n} stars`}))]} onChange={setRating}/>
      <Select label="Tags" value={tag} options={[{value:'all',label:'All Tags'},...tags.map(t=>({value:t,label:t}))]} onChange={setTag}/>
      <Select label="Sort" value={sort} options={[{value:'newest',label:'Newest'},{value:'oldest',label:'Oldest'},{value:'highest',label:'Highest rated'},{value:'lowest',label:'Lowest rated'}]} onChange={setSort}/>
    </div></div>
    {data.error ? <ContentReadError title="Unable to load reviews" message={data.error} variant="green" onRetry={data.retry} /> : filtered.length ? <div className={styles.list}>{filtered.map(review=><ReviewCard key={review.reviewId} review={review} ownerMode shopWorkspace actionVariant="green" shopIdentity={{name:shop.name,image:image || undefined}} onReply={reply=>data.updateReply(review.reviewId,reply)}/>)}</div> : <p className={styles.empty}>{data.reviews.length?'No reviews match the filters.':'No reviews yet. Reviews appear after completed orders are rated.'}</p>}
  </section>
}
