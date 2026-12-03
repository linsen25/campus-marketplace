import { ContentReadError } from '@/components/listings/content-state-error'
import { LoadingFields, LoadingLine } from '@/components/ui/data-loading-skeletons'
import { AnimatePresence } from 'framer-motion'
import { useEffect, useRef, useState } from 'react'
import ShiningButton from '@/components/animata/button/shining-button'
import actionStyles from '@/components/animata/button/action-button-sizing.module.css'
import { useMarketplaceSession } from '@/components/listings/marketplace-session'
import { DialogCloseButton } from '@/components/ui/dialog-close-button'
import { FadingDialog } from '@/components/ui/fading-dialog'
import { invalidatePublicShopRead } from '@/hooks/use-public-shop-read'
import { marketplaceRequest } from '@/lib/listings-api'
import { parseResaleSellerText, resaleSellerTextLimits, validateResaleSellerText } from '@/lib/resale-seller-details'
import type { ResaleSellerField, ResaleSellerText } from '@/lib/resale-seller-details'
import styles from './profile.module.css'

const api = (owner: string) => `/api/profile/resale-seller-details?owner=${encodeURIComponent(owner)}`
const fields = [{ field: 'about', label: 'About the Seller', description: 'Short public introduction' }, { field: 'story', label: 'Seller Story', description: 'Optional, longer introduction' }] as const

export function ResalePublicIdentity() {
  const { seller, loading } = useMarketplaceSession()
  if (loading) return <LoadingFields label="Loading seller introduction" count={2} />
  if (!seller?.id) return <p role="alert">Sign in to edit your public seller introduction.</p>
  // A changed owner remounts the entire editor and cannot inherit an earlier draft.
  return <SellerIdentityEditor key={seller.id} owner={seller.id} />
}

function SellerIdentityEditor({ owner }: { owner: string }) {
  const [value, setValue] = useState<ResaleSellerText | null>(null)
  const [retry, setRetry] = useState(0)
  const [field, setField] = useState<ResaleSellerField | null>(null)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const active = useRef(false)
  const busy = useRef(false)
  useEffect(() => {
    active.current = true
    setError(''); setValue(null)
    let current = true
    marketplaceRequest<ResaleSellerText>(api(owner), 'GET').then(result => {
      if (current) setValue(parseResaleSellerText(result))
    }).catch(reason => {
      if (current) setError(reason instanceof Error ? reason.message : 'Unable to load seller introduction.')
    })
    const ended = () => { active.current = false; current = false; setValue(null); setField(null); setSaved(false); setError('Sign in again to edit your seller introduction.') }
    window.addEventListener('marketplace-session-ended', ended)
    return () => { current = false; active.current = false; window.removeEventListener('marketplace-session-ended', ended) }
  }, [owner, retry])
  const close = () => { if (!busy.current) setField(null) }
  const save = async () => {
    if (!field || !value || busy.current || !active.current) return
    busy.current = true; setSaving(true); setSaveError(''); setSaved(false)
    try {
      const text = validateResaleSellerText(field, draft)
      const result = await marketplaceRequest<ResaleSellerText>(api(owner), 'PUT', { field, value: text })
      const next = parseResaleSellerText(result)
      if (!active.current) return
      setValue(next); setField(null); setSaved(true)
      invalidatePublicShopRead(`resale:${owner}`)
    } catch (reason) {
      if (active.current) setSaveError(reason instanceof Error ? reason.message : 'Unable to save seller introduction.')
    } finally { busy.current = false; if (active.current) setSaving(false) }
  }
  const selected = fields.find(item => item.field === field)
  return <>
    {fields.map(item => <div className={styles.accountRow} key={item.field}>
      <div className={styles.sellerPublicCopy}>
        <span className={styles.fieldLabel}>{item.label}</span>
        <p>{value ? value[item.field] || item.description : error ? 'Unavailable' : <LoadingLine label={`Loading ${item.label}`} width="12rem" />}</p>
      </div>
      <span className={styles.accountAction}>
        <ShiningButton variant="outline" size="compact" showArrow={false} disabled={!value || saving} onClick={() => {
          if (!value) return
          setField(item.field); setDraft(value[item.field]); setSaveError(''); setSaved(false)
        }}>Edit</ShiningButton>
      </span>
    </div>)}
    {error && <ContentReadError compact title="Unable to load seller introduction" message={error} onRetry={() => setRetry(x => x + 1)} />}
    {saved && <p role="status" className={styles.sellerPublicSaved}>Public introduction saved.</p>}
    <AnimatePresence>
      {selected && <FadingDialog className={`${styles.dialog} ${actionStyles.contract} ${styles.identityDialog}`} aria-labelledby="resale-seller-edit-title" onRequestClose={close}>
        <div className={styles.identityDialogHeader}><h3 id="resale-seller-edit-title">Edit {selected.label}</h3><DialogCloseButton disabled={saving} onClick={close} /></div>
        <p className={styles.caption}>This information is public. Do not include private contact or payment information.</p>
        <label className={styles.sellerPublicField}>{selected.label}
          {selected.field === 'about' ? <input type="text" disabled={saving} maxLength={resaleSellerTextLimits.about} value={draft} onChange={e => { setDraft(e.target.value); setSaveError('') }} /> :
          <textarea rows={8} disabled={saving} maxLength={resaleSellerTextLimits.story} value={draft} onChange={e => { setDraft(e.target.value); setSaveError('') }} />}
        </label>
        <p className={styles.sellerPublicCount}>{Array.from(draft).length}/{resaleSellerTextLimits[selected.field]}</p>
        {saveError && <p role="alert">{saveError}</p>}
        <ShiningButton variant="purple" widthMode="full" disabled={saving || draft === value?.[selected.field]} loading={saving} onClick={() => void save()}>{saving ? 'Saving...' : 'Save Changes'}</ShiningButton>
      </FadingDialog>}
    </AnimatePresence>
  </>
}
