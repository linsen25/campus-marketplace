import { Check } from 'lucide-react'
import Image from 'next/image'
import { useEffect, useMemo, useRef, useState } from 'react'

import ShiningButton from '@/components/animata/button/shining-button'
import listingWorkspace from '@/components/listings/listing-workspace.module.css'
import GlideSelect from '@/components/ui/GlideSelect'
import { FadingDialog } from '@/components/ui/fading-dialog'
import { FileDrop } from '@/components/velora/file-drop'
import { shopCategories } from '@/lib/shop-presentation'
import {
  provisionInitialPaidShop,
  ShopProfileError,
} from '@/lib/shop-profile-api'

import { DialogCloseButton } from '@/components/ui/dialog-close-button'

import styles from './shop-initial-setup-modal.module.css'

export function ShopInitialSetupModal({
  onClose,
  onCreated,
  previewOnly = false,
}: {
  onClose: () => void
  onCreated: () => void
  previewOnly?: boolean
}) {
  const [name, setName] = useState('')
  const [category, setCategory] = useState('')
  const [description, setDescription] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [logo, setLogo] = useState<File | null>(null)
  const [logoPreview, setLogoPreview] = useState<string | null>(null)
  const [bodyScrolling, setBodyScrolling] = useState(false)
  const scrollIdle = useRef<ReturnType<typeof setTimeout> | null>(null)
  const disabled = saving || !name.trim() || !category
  const categoryOptions = useMemo(
    () => shopCategories.map((value) => ({ value, label: value })),
    []
  )
  useEffect(
    () => () => {
      if (scrollIdle.current) clearTimeout(scrollIdle.current)
      if (logoPreview) URL.revokeObjectURL(logoPreview)
    },
    [logoPreview]
  )
  const noteBodyScroll = () => {
    setBodyScrolling(true)
    if (scrollIdle.current) clearTimeout(scrollIdle.current)
    scrollIdle.current = setTimeout(() => setBodyScrolling(false), 600)
  }
  const create = async () => {
    if (previewOnly) return
    if (disabled) return
    setSaving(true)
    setError('')
    try {
      await provisionInitialPaidShop(
        { name: name.trim(), category, description: description.trim() },
        crypto.randomUUID()
      )
      if (logo) {
        const response = await fetch('/api/shop/logo', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': logo.type,
            'X-Marketplace-Request': '1',
            'X-Shop-Logo-Action': crypto.randomUUID(),
            'X-Shop-Logo-Version': 'none',
          },
          body: logo,
        })
        const body = await response.json().catch(() => null)
        if (!response.ok)
          throw new Error(
            body?.error ||
              'Shop created, but its logo could not be saved. Retry it from Shop Settings.'
          )
      }
      onCreated()
    } catch (reason) {
      setError(
        reason instanceof ShopProfileError || reason instanceof Error
          ? reason.message
          : 'Shop setup unavailable. Please retry.'
      )
    } finally {
      setSaving(false)
    }
  }
  return (
    <FadingDialog
      className={styles.dialog}
      onRequestClose={undefined}
      dismissOnBackdrop={false}
      focusAtTop
    >
      <div className={styles.header}>
        <div>
          <p>My Shop</p>
          <h2>Set Up Your Shop</h2>
        </div>
        <DialogCloseButton
          aria-label="Close Shop setup"
          disabled={saving}
          onClick={onClose}
        />
      </div>
      <div
        className={styles.body}
        data-scrolling={bodyScrolling || undefined}
        onScroll={noteBodyScroll}
      >
        <aside className={styles.progress}>
          <Image
            src="/static/images/shop-plans/shop-initiate.png"
            alt="Shop setup illustration"
            width={640}
            height={640}
            priority
          />
          <ol>
            <li className={styles.done}>
              <Check size={16} />
              Membership activated
            </li>
            <li className={styles.current}>Set up shop profile</li>
            <li>Start listing products</li>
          </ol>
        </aside>
        <section className={styles.form}>
          <p className={styles.copy}>
            Your membership is active! Now, set up your shop profile to start
            listing products.
          </p>
          <label className={`${styles.field} ${listingWorkspace.field}`}>
            Shop Name <span className={styles.counter}>{name.length}/40</span>
            <input
              value={name}
              maxLength={40}
              onChange={(event) => setName(event.target.value)}
              disabled={saving}
              autoComplete="organization"
            />
          </label>
          <div className={`${styles.field} ${listingWorkspace.field}`}>
            <span>Shop Category</span>
            <GlideSelect
              options={categoryOptions}
              value={category}
              onChange={setCategory}
              placeholder="Select a category"
              ariaLabel="Shop category"
              disabled={saving}
              showTags={false}
              size="lg"
              radius={999}
              menuRadius={20}
              optionRadius={12}
              menuSurfaceColor="#201a29"
              surfaceColor="#2a2134"
              highlightColor="#443451"
            />
          </div>
          <label className={`${styles.field} ${listingWorkspace.field}`}>
            Shop Description{' '}
            <span className={styles.counter}>{description.length}/200</span>
            <textarea
              value={description}
              maxLength={200}
              onChange={(event) => setDescription(event.target.value)}
              disabled={saving}
            />
          </label>
          <div className={styles.logoField}>
            <span className={styles.logoLabel}>
              Shop Avatar / Logo (optional)
            </span>
            <FileDrop
              className={styles.logoDrop}
              inputId="shop-logo-file"
              inputLabel="Shop Avatar / Logo (optional)"
              accept="image/jpeg,image/png,image/webp"
              multiple={false}
              showFiles={false}
              files={logo ? [logo] : []}
              onFiles={(files) => {
                const file = files[0]
                if (
                  !file ||
                  files.length !== 1 ||
                  !['image/jpeg', 'image/png', 'image/webp'].includes(
                    file.type
                  ) ||
                  file.size < 1 ||
                  file.size > 3145728
                ) {
                  setError('Choose one JPEG, PNG, or WebP logo up to 3 MB.')
                  return
                }
                if (logoPreview) URL.revokeObjectURL(logoPreview)
                setLogo(file)
                setLogoPreview(URL.createObjectURL(file))
                setError('')
              }}
            />
            {logoPreview ? (
              <div className={styles.logoSelection}>
                {/* eslint-disable-next-line @next/next/no-img-element -- A local object URL cannot use Next image optimization. */}
                <img
                  className={styles.logoPreview}
                  src={logoPreview}
                  alt="Selected Shop Logo"
                />
                <span>{logo?.name}</span>
              </div>
            ) : (
              <p className={styles.logoNote}>JPEG, PNG, or WebP up to 3 MB.</p>
            )}
          </div>
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          {previewOnly && (
            <p className={styles.logoNote}>
              Development preview only. This cannot create a Shop or grant
              membership access.
            </p>
          )}
        </section>
      </div>
      <footer>
        <ShiningButton
          variant="outline"
          showArrow={false}
          disabled={saving}
          onClick={onClose}
        >
          Skip for now
        </ShiningButton>
        <ShiningButton
          variant="green"
          loading={saving}
          disabled={disabled || previewOnly}
          arrowDirection="right"
          onClick={create}
        >
          {previewOnly ? 'Preview only' : 'Create Shop'}
        </ShiningButton>
      </footer>
    </FadingDialog>
  )
}
