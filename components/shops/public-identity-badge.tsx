import { useEffect, useState } from 'react'
import { MailCheck } from 'lucide-react'
import { publicSellerIdentifierPattern, readResaleStorefront } from '@/lib/public-seller'
import styles from './public-identity-badge.module.css'

type Verification = { emailVerified?: boolean; uwoVerified?: boolean }

/** Only canonical public verification booleans; never infer from domain or viewer. */
export function PublicIdentityBadge({ emailVerified, uwoVerified }: Verification) {
  if (uwoVerified === true) return <span className={styles.badge} data-public-identity-badge="uwo"><MailCheck size={13} aria-hidden="true"/>UWO Verified</span>
  if (emailVerified === true) return <span className={styles.badge} data-public-identity-badge="email"><MailCheck size={13} aria-hidden="true"/>Email Verified</span>
  return null
}

/** The existing public seller reader exposes verification for a canonical profile UUID,
 * including a Shop owner. Read on detail mount only; never add requests to collapsed cards. */
export function PublicOwnerVerificationBadge({ ownerId, emailVerified, uwoVerified }: Verification & { ownerId: string }) {
  const [verified, setVerified] = useState<{ ownerId: string; flags: Verification } | null>(null)
  useEffect(() => {
    let active = true
    const abort = new AbortController()
    if (publicSellerIdentifierPattern.test(ownerId)) {
      void readResaleStorefront(ownerId, 1, abort.signal).then(result => {
        if (!active || result.state !== 'available' || result.shop.sellerProfileId.toLowerCase() !== ownerId.toLowerCase() || result.shop.sellerDetailsUnavailable || typeof result.shop.emailVerified !== 'boolean' || typeof result.shop.uwoVerified !== 'boolean') return
        setVerified({ ownerId, flags: { emailVerified: result.shop.emailVerified, uwoVerified: result.shop.uwoVerified } })
      }).catch(() => { /* Keep only already-known public verification; never invent a badge. */ })
    }
    return () => { active = false; abort.abort() }
  }, [ownerId])
  const flags = verified?.ownerId === ownerId ? verified.flags : { emailVerified, uwoVerified }
  return <PublicIdentityBadge {...flags}/>
}
