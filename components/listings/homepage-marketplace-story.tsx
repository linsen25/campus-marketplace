import { ArrowLeft, ArrowRight, Handshake, MessageSquare, PackageCheck, Search, Star, Store } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { useEffect, useId, useRef, useState } from 'react'
import type { ComponentProps, KeyboardEvent } from 'react'
import dynamic from 'next/dynamic'

import ShiningButton from '@/components/animata/button/shining-button'
import { OfferCard } from '@/components/home/offer-ui'
import { MessageHistory } from '@/components/home/message-history'
import { MessagesChatHeader } from '@/components/home/messages-chat-header'
import type { Message } from '@/types/message'
import chatStyles from '@/components/home/messages-chat.module.css'
import { LocalTabContent } from '@/components/ui/local-tab-content'
import { demoShopProducts, lunaStudioDemo } from '@/components/shops/shop-demo-data'
import type { ChatListing } from '@/types/conversation'
import type { Offer, OfferTerms } from '@/types/offer'

import layout from './homepage-listing-demo.module.css'
import styles from './homepage-marketplace-story.module.css'
import { WelcomeTransactionShopDetail } from './welcome-transaction-shop-detail'
import { welcomeTransactionOrder } from './welcome-transaction-order'
import type { ExamplePhase } from './welcome-transaction-order'
import { WelcomeShopDemoCard } from './welcome-shop-demo-card'
import { WelcomeResaleCard } from './welcome-resale-card'
import { WelcomeTransactionMarket, welcomeResaleListings } from './welcome-transaction-market'

// Load the real components only when needed. All props below are isolated fixtures.
const PendingAgreementCard = dynamic<ComponentProps<typeof import('@/components/home/agreement-card').PendingAgreementCard>>(() => import('@/components/home/agreement-card').then(module => module.PendingAgreementCard))
const SharedAgreementDialog = dynamic<ComponentProps<typeof import('@/components/home/agreement-card').SharedAgreementDialog>>(() => import('@/components/home/agreement-card').then(module => module.SharedAgreementDialog), { ssr: false })
const ReviewComposer = dynamic<ComponentProps<typeof import('@/components/home/review-composer').ReviewComposer>>(() => import('@/components/home/review-composer').then(module => module.ReviewComposer), { ssr: false })
const WelcomeOrderExample = dynamic<ComponentProps<typeof import('@/components/home/formal-v2-order-detail').WelcomeOrderExample>>(() => import('@/components/home/formal-v2-order-detail').then(module => module.WelcomeOrderExample), { ssr: false })

const stages = [
  { id: 'market', title: 'Market', heading: 'Explore your campus marketplace.', copy: 'Browse the Resale feed or discover student-run shops, then choose what interests you.', path: 'Market', Icon: Store },
  { id: 'find', title: 'Discover', heading: 'Find something you love.', copy: 'Browse second-hand finds or discover a student-run shop. Explore products and save what interests you.', path: 'Market / Shop detail', Icon: Search },
  { id: 'connect', title: 'Connect', heading: 'Start a conversation.', copy: 'Ask questions, discuss products and negotiate an offer in the same conversation.', path: 'Messages / Make Offer', Icon: MessageSquare },
  { id: 'agree', title: 'Agree', heading: 'Set your own terms.', copy: 'Confirm the price, payment method and whether to meet or arrange delivery.', path: 'Shared Agreement', Icon: Handshake },
  { id: 'exchange', title: 'Exchange', heading: 'Bring the exchange to life.', copy: 'Follow the order, arrange your meetup or delivery and complete the exchange. Online payments through Stripe are in testing.', path: 'Order Workspace', Icon: PackageCheck },
  { id: 'review', title: 'Review', heading: 'Share your experience.', copy: 'Leave feedback for the seller or shop and the product, helping the campus community make informed decisions.', path: 'Completed / Review', Icon: Star },
] as const
type Stage = typeof stages[number]['id']
type Channel = 'shop' | 'resale'
const demoBuyer = 'welcome-demo-buyer'
const demoSeller = 'welcome-demo-seller'
const demoDate = '2026-10-17T18:00:00.000Z'

function demoTransaction(channel: Channel, shopIndex: number, resaleIndex: number) {
  const isShop = channel === 'shop'
  const shopProduct = demoShopProducts[shopIndex].listing
  const product = isShop ? shopProduct : welcomeResaleListings[resaleIndex]
  const chatListing: ChatListing = { id: product.id, liveId: null, title: product.title, price: product.price, currency: 'CAD', category: product.category, photoUrls: [...product.photoUrls], availability: 'available', provenance: isShop ? { channel: 'shop', shopName: lunaStudioDemo.name } : { channel: 'resale' } }
  const initial = Math.max(0, product.price - 500)
  const terms: OfferTerms = { fulfillment: 'on_campus', itemAmountCents: Math.max(0, product.price - 300), currency: 'CAD', paymentMode: 'uu_pay', paymentMethod: 'uu_pay', meetupLocation: 'Weldon Library', meetingLocationDetail: 'Main entrance', scheduledAt: demoDate, note: '' }
  // Meeting only, readiness true: the real Agreement never opens private address or payment setup in this demo.
  const offer: Offer = { id: 'welcome-demo-offer', protocolVersion: 2, conversationId: 'welcome-demo-conversation', listingId: chatListing.id, buyerId: demoBuyer, sellerId: demoSeller, senderId: demoSeller, recipientId: demoBuyer, status: 'Active', createdAt: demoDate, updatedAt: demoDate, terms, askingPriceCents: product.price, listingUpdatedAtAtOffer: null, linkedOrderId: null, replacementOfferId: null, replacedAt: null, withdrawnAt: null, withdrawnBy: null, withdrawalNote: null, canWithdraw: false, canAccept: true, mutationKind: 'counter', changedFields: ['Price'], sharedAgreement: { buyerConfirmedAt: null, sellerConfirmedAt: demoDate, buyerReady: true, sellerReady: true, blockReason: null } }
  return { product, chatListing, offer, initial, sellerName: isShop ? lunaStudioDemo.name : product.seller.displayName }
}

function FlowPreview({ stage, channel, go, shopIndex = 2, chooseShop = () => undefined, resaleIndex = 0, chooseResale = () => undefined }: { stage: Stage; channel: Channel; go: (stage: Stage) => void; shopIndex?: number; chooseShop?: (index: number) => void; resaleIndex?: number; chooseResale?: (index: number) => void }) {
  const { product, chatListing, offer, initial, sellerName } = demoTransaction(channel, shopIndex, resaleIndex)
  const variant = channel === 'shop' ? 'green' : 'purple'
  const sellerAvatar = channel === 'shop' ? lunaStudioDemo.image : '/static/images/uu-welcome-alex-avatar.svg'
  const [shopDetail, setShopDetail] = useState(true)
  const [declined, setDeclined] = useState(false)
  const [agreementOpen, setAgreementOpen] = useState(false)
  const [phase, setPhase] = useState<ExamplePhase>('payment')
  const [reviewOpen, setReviewOpen] = useState(false)
  const [reviewFinished, setReviewFinished] = useState(false)
  if (stage === 'market') return <WelcomeTransactionMarket channel={channel} onChooseResale={index => { chooseResale(index); go('find') }} onChooseShop={() => go('find')} />
  if (stage === 'find') return <div className={styles.discovery}>
    {channel === 'shop' && shopDetail ? <WelcomeTransactionShopDetail onChoose={index => { chooseShop(index); go('connect') }} onBack={() => go('market')} /> : <div className={styles.discoveryLayout}>
      <div className={styles.findCard}>{channel === 'shop' ? <WelcomeShopDemoCard onOpen={() => setShopDetail(true)} /> : <WelcomeResaleCard listing={product} />}</div>
      <div className={styles.discoveryCopy}>
        <span className={styles.eyebrow}>{channel === 'shop' ? 'Explore a storefront' : 'Explore a listing'}</span>
        <h4>{channel === 'shop' ? lunaStudioDemo.name : product.title}</h4>
        <p>{channel === 'shop' ? 'Open the storefront and choose a product to follow through the exchange.' : 'Open the card to inspect the photos, seller identity and exchange preferences.'}</p>
        <ShiningButton variant={variant} widthMode="full" onClick={() => channel === 'shop' ? setShopDetail(true) : go('connect')}>{channel === 'shop' ? 'Explore products' : 'Connect with seller'}</ShiningButton>
      </div>
    </div>}
  </div>
  if (stage === 'connect') {
    const at = (minutes: number) => new Date(Date.parse(demoDate) + minutes * 60000).toISOString()
    const messages: Message[] = [
      { id: 'welcome-message-buyer', conversationId: offer.conversationId, senderId: demoBuyer, type: 'TEXT', content: `Would you take CA$${initial / 100}?`, createdAt: at(-4), canWithdraw: false },
      { id: 'welcome-message-seller', conversationId: offer.conversationId, senderId: demoSeller, type: 'TEXT', content: `How about CA$${offer.terms.itemAmountCents / 100}?`, createdAt: at(-2), canWithdraw: false },
    ]
    const first: Offer = { ...offer, id: 'welcome-initial-offer', senderId: demoBuyer, recipientId: demoSeller, status: 'Replaced', terms: { ...offer.terms, itemAmountCents: initial }, createdAt: at(-3), updatedAt: at(-1), replacementOfferId: offer.id, replacedAt: offer.createdAt, mutationKind: 'create', sharedAgreement: undefined, changedFields: [], canAccept: false }
    const counter: Offer = declined ? { ...offer, status: 'Declined', sharedAgreement: undefined, canAccept: false } : offer
    return <section className={`${chatStyles.panel} ${styles.chatExample}`} data-chat-channel={channel} aria-label="Example conversation">
      <MessagesChatHeader name={sellerName} image={sellerAvatar} listing={chatListing} otherParticipantId={demoSeller} onViewListing={() => go('find')} />
      <MessageHistory conversationId={offer.conversationId} messages={messages} offers={[first, counter]} currentUserId={demoBuyer} currentUsername="Example buyer" name={sellerName} image={sellerAvatar} active={true} localExample={{ buyerAvatarUrl: '/static/images/default-avatar.png' }}
        renderOffer={value => <OfferCard offer={value} listing={chatListing} viewerId={demoBuyer} participantName={sellerName} blocked={false} canEdit={false} onEdit={() => undefined} onWithdraw={async () => undefined} onAccept={async () => go('agree')} onDeny={async () => setDeclined(true)} />}
        renderPendingAgreement={value => <PendingAgreementCard offer={value} listing={chatListing} viewerId={demoBuyer} onOpen={() => go('agree')} />} />
      <div className={styles.chatExampleFooter}>{declined ? <ShiningButton variant={variant} widthMode="full" onClick={() => setDeclined(false)}>Restart example offer</ShiningButton> : <ShiningButton variant={variant} widthMode="full" onClick={() => go('agree')}>Review Agreement</ShiningButton>}</div>
    </section>
  }
  if (stage === 'agree') return <div className={styles.agreement}>
    <p className={styles.eyebrow}>Illustrative Agreement · no charge or order</p>
    <PendingAgreementCard offer={offer} listing={chatListing} viewerId={demoBuyer} onOpen={() => setAgreementOpen(true)} />
    {agreementOpen && <SharedAgreementDialog offer={offer} listing={chatListing} viewerId={demoBuyer} loading={false} onClose={() => setAgreementOpen(false)} onRefresh={async () => undefined} onConfirm={async () => { setAgreementOpen(false); go('exchange') }} />}
    <p className={styles.exampleNote}>Open the Agreement to see the negotiated terms and confirmation process. All values are illustrative.</p>
  </div>
  const example = welcomeTransactionOrder(offer, chatListing, sellerName, product.condition ?? 'Not specified', product.description, product.subcategory ?? '', stage === 'review' ? 'completed' : phase)
  const next = () => {
    if (phase === 'payment') setPhase('handoff')
    else if (phase === 'handoff') setPhase('protection')
    else go('review')
  }
  if (stage === 'exchange') return <WelcomeOrderExample {...example} onBack={() => go('agree')} onAdvance={next} onGoToReview={() => go('review')}
    actionLabel={phase === 'payment' ? 'Explore paid example' : phase === 'handoff' ? 'Explore handoff example' : 'View completed example'}
    statusNote={phase === 'payment' ? 'Example payment step. No payment form or charge is initiated.' : phase === 'handoff' ? 'Illustrative meetup and inspection. No real handoff credential is generated.' : 'Illustrative protection stage. No real funds or protection claim exists.'} />
  const eligibility = { eligible: true, alreadyReviewed: false, reason: null, expiresAt: null }
  if (reviewFinished) return <div role="status" className={styles.exampleFinished}><h4>Thanks for exploring UU.</h4><p>No review was submitted.</p><ShiningButton variant={variant} onClick={() => { setReviewFinished(false); setReviewOpen(true) }}>Try the review again</ShiningButton></div>
  if (reviewOpen) return <ReviewComposer orderId={example.order.id} order={{ id: example.order.id, title: product.title, imageUrl: product.photoUrls[0], sellerName, completedAt: demoDate, shopName: channel === 'shop' ? sellerName : undefined, shopLogo: channel === 'shop' ? sellerAvatar : undefined, fulfillment: 'on_campus' }}
    sections={[{ subjectType: channel === 'shop' ? 'shop' : 'resale_seller', title: channel === 'shop' ? 'Shop review' : 'Seller review', eligibility }, { subjectType: channel === 'shop' ? 'shop_product' : 'resale_product', title: 'Product review', eligibility }]}
    localExample={{ sellerAvatarUrl: sellerAvatar }} onClose={() => setReviewOpen(false)} onSubmitted={() => setReviewFinished(true)} />
  return <WelcomeOrderExample {...example} onBack={() => go('exchange')} onAdvance={() => setReviewOpen(true)} onGoToReview={() => setReviewOpen(true)} actionLabel="Go to Review" statusNote="Illustrative completed order. No real payment or transaction has occurred." />
}

/** Explanatory UI only. Never loads or changes any real marketplace transaction. */
export function HomepageTransactionDemo({ shopDiscovery = 0 }: { shopDiscovery?: number } = {}) {
  const id = useId()
  const reducedMotion = useReducedMotion()
  const [activeStage, setActiveStage] = useState<Stage>('market')
  const [channel, setChannel] = useState<Channel>('resale')
  const [shopIndex, setShopIndex] = useState(2)
  const [resaleIndex, setResaleIndex] = useState(0)
  const buttons = useRef<Array<HTMLButtonElement | null>>([])
  useEffect(() => { if (shopDiscovery > 0) { setChannel('shop'); setShopIndex(2); setActiveStage('market') } }, [shopDiscovery])
  const active = stages.find(stage => stage.id === activeStage) || stages[0]
  const index = stages.indexOf(active)
  const navigate = (event: KeyboardEvent<HTMLButtonElement>, current: number) => {
    let next: number
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (current + 1) % stages.length
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (current + stages.length - 1) % stages.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = stages.length - 1
    else return
    event.preventDefault()
    setActiveStage(stages[next].id)
    buttons.current[next]?.focus()
  }
  return <motion.section id="welcome-transaction" className={layout.section} aria-labelledby={`${id}-heading`} data-home-section="transaction-demo" data-channel={channel}
    initial={reducedMotion ? false : { opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: .15 }} transition={{ duration: reducedMotion ? 0 : .55, ease: 'easeOut' }}>
    <header className={layout.heading}><span className={layout.storyKicker}>How UU works</span><h2 id={`${id}-heading`}>From a good find. <span className={layout.resaleAccent}>To a great exchange.</span></h2><p>Discover, make an offer, agree on the details, and complete your exchange — all in one place.</p></header>
    <div className={styles.walkthrough} data-channel={channel}>
      <div className={styles.toolbar}>
        <div className={styles.toolbarLabel}><strong>Explore a transaction</strong><span>Interactive example</span></div>
        <div className={styles.channels} role="group" aria-label="Choose demo marketplace">{(['resale', 'shop'] as const).map(value => <button key={value} type="button" aria-pressed={channel === value} onClick={() => { setChannel(value); setShopIndex(2); setResaleIndex(0); setActiveStage('market') }}>{value === 'resale' ? 'Resale' : 'Shop'}</button>)}</div>
      </div>
      <div className={styles.workspace}>
        <div className={styles.stages} role="tablist" aria-label="Explore the marketplace flow">{stages.map((stage, step) => <button key={stage.id} ref={el => { buttons.current[step] = el }} type="button" role="tab" id={`${id}-${stage.id}`} aria-selected={activeStage === stage.id} aria-controls={`${id}-panel`} tabIndex={activeStage === stage.id ? 0 : -1} onClick={() => setActiveStage(stage.id)} onKeyDown={event => navigate(event, step)}><span className={styles.number} aria-hidden="true"><stage.Icon size={19} /></span><span className={styles.stageLabel}>{stage.title}</span><span className={styles.stepIndex} aria-hidden="true">0{step + 1}</span></button>)}</div>
        <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${activeStage}`}
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Focusable ARIA tabpanel for keyboard reading.
          tabIndex={0} className={styles.panel}>
          <LocalTabContent tab={`${channel}-${activeStage}`}><div className={styles.flow} data-flow-preview={activeStage} data-channel={channel}>
            <div className={styles.explanation}><p className={styles.eyebrow}>0{index + 1} / 0{stages.length} · {active.path}</p><h3>{active.heading}</h3><p>{active.copy}</p></div>
            <div className={styles.preview}><FlowPreview key={`${channel}-${activeStage}`} stage={activeStage} channel={channel} go={setActiveStage} shopIndex={shopIndex} chooseShop={setShopIndex} resaleIndex={resaleIndex} chooseResale={setResaleIndex}/></div>
          </div></LocalTabContent>
          <div className={styles.flowNavigation}><button type="button" aria-label="Previous step" disabled={index === 0} onClick={() => setActiveStage(stages[index - 1].id)}><ArrowLeft size={16}/> Previous</button><button type="button" aria-label="Next step" disabled={index === stages.length - 1} onClick={() => setActiveStage(stages[index + 1].id)}>Next <ArrowRight size={16}/></button></div>
        </div>
      </div>
      <p className={styles.demoDisclaimer}>Illustrative example · not a live transaction. No orders, payments or reviews are submitted.</p>
    </div>
  </motion.section>
}
