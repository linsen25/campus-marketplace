import { ContentReadError } from '@/components/listings/content-state-error'
import { LoadingFields } from '@/components/ui/data-loading-skeletons'
import { useEffect, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import GlideSelect from '@/components/ui/GlideSelect'
import ShiningButton from '@/components/animata/button/shining-button'
import { MeetingLocationInput } from '@/components/listings/meeting-location-input'
import { useMarketplaceSession } from '@/components/listings/marketplace-session'
import { marketplaceRequest } from '@/lib/listings-api'
import { defaultResalePreferences, validateResalePreferences } from '@/lib/resale-listing-preferences'
import type { ResaleListingPreferences } from '@/lib/resale-listing-preferences'
import styles from './profile.module.css'

const api = (owner: string) => `/api/profile/resale-preferences?owner=${encodeURIComponent(owner)}`
const choices = { size: 'lg' as const, radius: 999, menuRadius: 20, optionRadius: 12, menuSurfaceColor: '#201a29', surfaceColor: '#2a2134', highlightColor: '#443451' }

export function ResalePreferences({ onManagePayment }: { onManagePayment?: () => void }) {
  const { seller, loading: sessionLoading } = useMarketplaceSession()
  const owner = seller?.id
  const [draft, setDraft] = useState<ResaleListingPreferences>(defaultResalePreferences)
  const [loadedOwner, setLoadedOwner] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    let active = true
    setLoadedOwner(null); setDraft(defaultResalePreferences); setError(''); setSaved(false); setSaving(false)
    if (owner) marketplaceRequest<ResaleListingPreferences>(api(owner), 'GET').then(value => {
      if (active) { setDraft(validateResalePreferences(value)); setLoadedOwner(owner) }
    }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Unable to load preferences.') })
    return () => { active = false }
  }, [owner, retry])
  const locked = !owner || loadedOwner !== owner || saving
  const reading = !error && Boolean(sessionLoading || (owner && loadedOwner !== owner))
  const update = (change: Partial<ResaleListingPreferences>) => { setDraft(current => ({ ...current, ...change })); setSaved(false) }
  const save = async () => {
    if (locked || !owner) return
    setSaving(true); setSaved(false); setError('')
    try {
      const value = validateResalePreferences(draft)
      if (value.meetingLocation?.placeId) {
        const result = await marketplaceRequest<{ valid?: boolean }>('/api/places/validate', 'POST', { placeId: value.meetingLocation.placeId, meetingArea: value.meetingArea, sessionToken: crypto.randomUUID() })
        if (result.valid !== true) throw new Error('Choose a Google Place matching your meeting area.')
      }
      const result = await marketplaceRequest<ResaleListingPreferences>(api(owner), 'PUT', value)
      setDraft(validateResalePreferences(result)); setSaved(true)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to save preferences.') }
    finally { setSaving(false) }
  }
  return (
    <div className={styles.resalePreferenceColumn}>
      <section className={`${styles.panel} ${styles.resalePreferencePanel}`} aria-label="Listing Preferences" aria-busy={Boolean(owner && !loadedOwner && !error)}>
        <header className={styles.panelHeader}><h3>Listing Preferences</h3></header>
        <p>Default settings for new resale listings. Existing listings and orders are not changed.</p>
        {reading ? <LoadingFields label="Loading listing preferences" count={4} /> : loadedOwner === owner && owner ? <>
        <div className={styles.resalePreferenceField}><span>Preferred fulfillment</span>
          <GlideSelect {...choices} ariaLabel="Preferred fulfillment" disabled={locked} value={draft.preferredFulfillment} options={[{value:'ON_CAMPUS',label:'Meeting'},{value:'DELIVERY',label:'Delivery'}]} onChange={(value: string) => update({ preferredFulfillment: value === 'DELIVERY' ? 'DELIVERY' : 'ON_CAMPUS', ...(value === 'DELIVERY' ? { preferredPaymentMode: 'uu_pay' as const } : {}) })} />
        </div>
        {draft.preferredFulfillment === 'ON_CAMPUS' ? <>
          <div className={styles.resalePreferenceField}><span>Meeting area</span>
            <GlideSelect {...choices} ariaLabel="Meeting area" disabled={locked} value={draft.meetingArea} options={[{value:'ON_CAMPUS',label:'On campus'},{value:'OTHER',label:'Other'}]} onChange={(value: string) => update({ meetingArea: value === 'OTHER' ? 'OTHER' : 'ON_CAMPUS', meetingLocation: null })} />
          </div>
          <MeetingLocationInput label="Meeting location" helper="Choose a Google Place from the suggestions (optional default)." searchPillClassName={styles.resalePlaceSearch} meetingArea={draft.meetingArea} disabled={locked} value={draft.meetingLocation?.label || ''} selected={draft.meetingLocation?.provider === 'google' && draft.meetingLocation.placeId ? {provider:'google',placeId:draft.meetingLocation.placeId} : null} onChange={value => update({ meetingLocation: value ? {label:value} : null })} onSelect={place => { if (place) update({ meetingLocation: {label:place.displayName || place.formattedAddress,provider:'google',placeId:place.placeId} }) }} />
          <label className={styles.resalePreferenceField}>Location detail (optional)<textarea disabled={locked} rows={2} maxLength={100} placeholder="Entrance, floor or meeting instructions" value={draft.meetingLocationDetail} onChange={e => update({meetingLocationDetail:e.target.value})} /></label>
        </> : <label className={styles.resalePreferenceField}>Estimated delivery fee (CA$)<input disabled={locked} inputMode="decimal" value={draft.estimatedDeliveryFee} onChange={e => update({estimatedDeliveryFee:e.target.value})} /></label>}
        </> : null}
      </section>
      <section className={`${styles.panel} ${styles.resalePreferencePanel}`} aria-label="Transaction Preferences">
        <header className={styles.panelHeader}><h3>Transaction Preferences</h3></header>
        {reading ? <LoadingFields label="Loading transaction preferences" count={1} action /> : loadedOwner === owner && owner ? <>
        <div className={styles.resalePreferenceField}><span>Preferred payment method</span>
          <GlideSelect {...choices} ariaLabel="Preferred payment method" disabled={locked} value={draft.preferredPaymentMode} options={[...(draft.preferredFulfillment === 'ON_CAMPUS' ? [{value:'in_person',label:'Cash / In-person'},{value:'interac_etransfer',label:'Interac e-Transfer'}] : []),{value:'uu_pay',label:'UU Pay'}]} onChange={(value: string) => update({preferredPaymentMode:value === 'in_person' ? 'in_person' : value === 'interac_etransfer' ? 'interac_etransfer' : 'uu_pay'})} />
        </div>
        <p>Buyers may propose another supported payment method.</p>
        </> : null}
        {onManagePayment && <button type="button" className={styles.resalePaymentLink} onClick={onManagePayment}>Manage payment setup <ArrowUpRight size={16} aria-hidden="true" /></button>}
        {error && (loadedOwner !== owner ? <ContentReadError compact title="Unable to load preferences" message={error} onRetry={() => setRetry(x => x + 1)} /> : <p role="alert">{error}</p>)}
        {!sessionLoading && !owner && <p role="alert">Sign in to manage your resale preferences.</p>}
        {saved && <p role="status">Preferences saved.</p>}
        {!reading && loadedOwner === owner && owner && <ShiningButton variant="purple" widthMode="full" disabled={locked} loading={saving} onClick={() => void save()}>{saving ? 'Saving...' : 'Save Changes'}</ShiningButton>}
      </section>
    </div>
  )
}
