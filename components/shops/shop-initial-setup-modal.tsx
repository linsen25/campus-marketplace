import { Check, Star } from 'lucide-react'
import { ShopCardPresentation } from '@/components/shops/shop-card-presentation'
import Image from 'next/legacy/image'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'

import ShiningButton from '@/components/animata/button/shining-button'
import listingWorkspace from '@/components/listings/listing-workspace.module.css'
import GlideSelect from '@/components/ui/GlideSelect'
import { FadingDialog } from '@/components/ui/fading-dialog'
import { FileDrop } from '@/components/velora/file-drop'
import { shopCategories } from '@/lib/shop-presentation'
import {
  normalizeShopTag,
  recommendedShopTags,
  SHOP_TAG_MAX_COUNT,
  SHOP_TAG_MAX_LENGTH,
  shopTagKey,
} from '@/lib/shop-tags'
import {
  provisionInitialPaidShop,
  ShopProfileError,
} from '@/lib/shop-profile-api'

import { DialogCloseButton } from '@/components/ui/dialog-close-button'

import { ShopStorefrontPreview } from './shop-storefront-preview'
import styles from './shop-initial-setup-modal.module.css'

export function ShopInitialSetupModal({
  onClose,
  onCreated,
  emailVerified,
  uwoVerified,
  membershipTier,
  mode = 'create',
  showTags = true,
  initial,
  onSave,
}: {
  onClose: () => void
  onCreated: () => void
  mode?: 'create' | 'edit'
  initial?: {
    name: string
    category: string
    description: string
    about: string | null
    tags?: string[]
    imageUrl?: string
  }
  onSave?: (values: {
    name: string
    category: string
    description: string
    about: string | null
    tags: string[]
    logo: File | null
  }) => Promise<void>
  /** Tags are edited only on an existing Shop profile. */
  showTags?: boolean
  /** Read-only server-derived presentation state; never a provisioning input. */
  emailVerified: boolean
  /** UWO verification comes from the current server Session projection. */
  uwoVerified: boolean
  membershipTier: 'plus' | 'pro' | null
}) {
  const editing = mode === 'edit'
  const [name, setName] = useState(initial?.name ?? '')
  const [category, setCategory] = useState(initial?.category ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [about, setAbout] = useState(initial?.about ?? '')
  const [tags, setTags] = useState(initial?.tags ?? [])
  const [customTag, setCustomTag] = useState('')
  const [tagError, setTagError] = useState('')
  const [step, setStep] = useState<'details' | 'about' | 'preview'>('details')
  const [direction, setDirection] = useState(1)
  const [transitioning, setTransitioning] = useState(false)
  const reducedMotion = useReducedMotion()
  const stepTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [logo, setLogo] = useState<File | null>(null)
  const [logoPreview, setLogoPreview] = useState<string | null>(
    initial?.imageUrl ?? null
  )
  const [bodyScrolling, setBodyScrolling] = useState(false)
  const scrollIdle = useRef<ReturnType<typeof setTimeout> | null>(null)
  const disabled =
    saving ||
    !name.trim() ||
    !category ||
    !description.trim() ||
    (!editing && !logo)
  const categoryOptions = useMemo(
    () => shopCategories.map((value) => ({ value, label: value })),
    []
  )
  useEffect(
    () => () => {
      if (scrollIdle.current) clearTimeout(scrollIdle.current)
      if (logoPreview?.startsWith('blob:')) URL.revokeObjectURL(logoPreview)
    },
    [logoPreview]
  )
  useEffect(
    () => () => {
      if (stepTimer.current) clearTimeout(stepTimer.current)
    },
    []
  )
  const goToStep = (next: 'details' | 'about' | 'preview') => {
    if (saving || transitioning || step === next) return
    const stepOrder = ['details', 'about', 'preview'] as const
    setDirection(stepOrder.indexOf(next) > stepOrder.indexOf(step) ? 1 : -1)
    setTransitioning(true)
    stepTimer.current = setTimeout(
      () => {
        setStep(next)
        setTransitioning(false)
      },
      reducedMotion ? 0 : 160
    )
  }
  const stepVariants = {
    initial: (travel: number) => ({
      x: reducedMotion ? '0%' : `${110 * travel}%`,
      opacity: reducedMotion ? 1 : 0,
    }),
    animate: { x: '0%', opacity: 1 },
    exit: (travel: number) => ({
      x: reducedMotion ? '0%' : `${-110 * travel}%`,
      opacity: reducedMotion ? 1 : 0,
    }),
  }
  const noteBodyScroll = () => {
    setBodyScrolling(true)
    if (scrollIdle.current) clearTimeout(scrollIdle.current)
    scrollIdle.current = setTimeout(() => setBodyScrolling(false), 600)
  }
  const create = async () => {
    if (disabled || step !== 'preview') return
    setSaving(true)
    setError('')
    try {
      const values = {
        name: name.trim(),
        category,
        description: description.trim(),
        about: about.trim() || null,
        tags,
      }
      if (editing) {
        if (!onSave) throw new Error('Shop editor is not configured.')
        await onSave({ ...values, logo })
        onCreated()
        return
      }
      await provisionInitialPaidShop(values, crypto.randomUUID())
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
  const addTag = (raw: string) => {
    const tag = normalizeShopTag(raw)
    if (!tag) return setTagError('Enter a tag before adding it.')
    if (Array.from(tag).length > SHOP_TAG_MAX_LENGTH)
      return setTagError(`Tags can be at most ${SHOP_TAG_MAX_LENGTH} characters.`)
    if (tags.some((value) => shopTagKey(value) === shopTagKey(tag)))
      return setTagError('That tag is already selected.')
    if (tags.length >= SHOP_TAG_MAX_COUNT)
      return setTagError(`Choose up to ${SHOP_TAG_MAX_COUNT} tags.`)
    setTags((current) => [...current, tag])
    setCustomTag('')
    setTagError('')
  }
  const toggleRecommendedTag = (tag: string) => {
    if (tags.some((value) => shopTagKey(value) === shopTagKey(tag))) {
      setTags((current) => current.filter((value) => shopTagKey(value) !== shopTagKey(tag)))
      setTagError('')
      return
    }
    addTag(tag)
  }
  return (
    <FadingDialog
      className={styles.dialog}
      data-step={step}
      onRequestClose={undefined}
      dismissOnBackdrop={false}
      focusAtTop
    >
      <div className={styles.header}>
        <div>
          <p>My Shop</p>
          <h2>{editing ? 'Edit Your Shop' : 'Set Up Your Shop'}</h2>
        </div>
        <DialogCloseButton
          aria-label="Close Shop setup"
          disabled={saving}
          onClick={onClose}
        />
      </div>
      <div
        className={styles.body}
        data-step={step}
        data-scrolling={bodyScrolling || undefined}
        onScroll={noteBodyScroll}
      >
        <AnimatePresence mode="wait" initial={false} custom={direction}>
          {step === 'details' && (
            <motion.section
              key="details"
              className={styles.detailsStep}
              variants={stepVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              custom={direction}
              transition={{
                duration: reducedMotion ? 0 : 0.42,
                type: 'spring',
                bounce: 0,
              }}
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
                  <li className={styles.current}>
                    {editing ? 'Update shop profile' : 'Set up shop profile'}
                  </li>
                  <li>Start listing products</li>
                </ol>
              </aside>
              <section className={styles.form}>
                <p className={styles.copy}>
                  {editing
                    ? 'Review and update your existing shop profile.'
                    : 'Your membership is active! Now, set up your shop profile to start listing products.'}
                </p>
                <label className={`${styles.field} ${listingWorkspace.field}`}>
                  Shop Name{' '}
                  <span className={styles.counter}>{name.length}/40</span>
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
                  <span className={styles.counter}>
                    {description.length}/200
                  </span>
                  <textarea
                    value={description}
                    maxLength={200}
                    onChange={(event) => setDescription(event.target.value)}
                    disabled={saving}
                  />
                </label>
                <div className={styles.logoField}>
                  <span className={styles.logoLabel}>Shop Image</span>
                  <FileDrop
                    className={styles.logoDrop}
                    inputId="shop-logo-file"
                    inputLabel={editing ? 'Replace Shop Image' : 'Shop Image (required)'}
                    prompt={logo ? 'Re-upload Shop Image' : editing ? 'Replace Shop Image' : undefined}
                    accept="image/jpeg,image/png,image/webp"
                    multiple={false}
                    showFiles={false}
                    files={logo ? [logo] : []}
                    onFiles={(files) => {
                      const file = files[0]
                      if (
                        !file ||
                        files.length !== 1 ||
                        !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
                        file.size < 1 ||
                        file.size > 3145728
                      ) {
                        setError('Choose one JPEG, PNG, or WebP logo up to 3 MB.')
                        return
                      }
                      setLogo(file)
                      setLogoPreview(URL.createObjectURL(file))
                      setError('')
                    }}
                  />
                  {logoPreview ? (
                    <div className={styles.logoSelection}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- Controlled API image or local object URL. */}
                      <img
                        className={styles.logoPreview}
                        src={logoPreview}
                        alt="Shop Image preview"
                      />
                      {logo && <span>{logo.name}</span>}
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
              </section>
            </motion.section>
          )}
          {step === 'about' && (
            <motion.section
              key="about"
              className={styles.aboutStep}
              aria-label="About Your Shop"
              variants={stepVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              custom={direction}
              transition={{
                duration: reducedMotion ? 0 : 0.42,
                type: 'spring',
                bounce: 0,
              }}
            >
              <p className={styles.aboutEyebrow}>SHOP PROFILE · OPTIONAL</p>
              {editing && showTags && (
                <section
                  className={styles.tagsSection}
                  aria-labelledby="shop-tags-title"
                >
                  <div className={styles.tagsHeading}>
                    <h3 id="shop-tags-title">Shop Tags</h3>
                    <span>
                      {tags.length}/{SHOP_TAG_MAX_COUNT}
                    </span>
                  </div>
                  <p className={styles.aboutHelp}>
                    Choose recommended tags or create your own.
                  </p>
                  <div
                    className={styles.recommendedTags}
                    aria-label="Recommended tags"
                  >
                    {recommendedShopTags.map((tag) => {
                      const selected = tags.some(
                        (value) => shopTagKey(value) === shopTagKey(tag)
                      )
                      return (
                        <button
                          key={tag}
                          type="button"
                          className={styles.tagOption}
                          data-selected={selected || undefined}
                          disabled={
                            saving ||
                            transitioning ||
                            (!selected && tags.length >= SHOP_TAG_MAX_COUNT)
                          }
                          onClick={() => toggleRecommendedTag(tag)}
                        >
                          {selected && <Check size={14} aria-hidden="true" />}
                          {tag}
                        </button>
                      )
                    })}
                  </div>
                  <label className={styles.customTagInput}>
                    <span>
                      Custom Tag{' '}
                      <small>
                        {Array.from(customTag).length}/{SHOP_TAG_MAX_LENGTH}
                      </small>
                    </span>
                    <div>
                      <input
                        value={customTag}
                        maxLength={SHOP_TAG_MAX_LENGTH}
                        disabled={
                          saving ||
                          transitioning ||
                          tags.length >= SHOP_TAG_MAX_COUNT
                        }
                        onChange={(event) => {
                          setCustomTag(event.target.value)
                          setTagError('')
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            addTag(customTag)
                          }
                        }}
                      />
                      <ShiningButton
                        type="button"
                        variant="purple"
                        size="compact"
                        showArrow={false}
                        disabled={
                          saving ||
                          transitioning ||
                          tags.length >= SHOP_TAG_MAX_COUNT ||
                          !normalizeShopTag(customTag)
                        }
                        onClick={() => addTag(customTag)}
                      >
                        Add
                      </ShiningButton>
                    </div>
                  </label>
                  <div className={styles.selectedTags} aria-live="polite">
                    <span>Selected Tags</span>
                    {tags.length ? (
                      <div>
                        {tags.map((tag) => (
                          <button
                            type="button"
                            key={tag}
                            disabled={saving || transitioning}
                            onClick={() => {
                              setTags((current) =>
                                current.filter(
                                  (value) =>
                                    shopTagKey(value) !== shopTagKey(tag)
                                )
                              )
                              setTagError('')
                            }}
                          >
                            {tag}
                            <span aria-hidden="true">×</span>
                            <span className="sr-only">Remove {tag}</span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p>No tags selected.</p>
                    )}
                  </div>
                  {tagError && (
                    <p className={styles.tagError} role="alert">
                      {tagError}
                    </p>
                  )}
                </section>
              )}
              <h3>About Your Shop</h3>
              <p className={styles.aboutHelp}>
                Tell buyers more about your shop, its story, and what makes it
                unique. You can skip this step and edit it later in Shop
                Settings.
              </p>
              <label className={styles.aboutInput}>
                <span>
                  Our Story <em>(Optional)</em>
                </span>
                <textarea
                  rows={8}
                  maxLength={400}
                  value={about}
                  disabled={saving || transitioning}
                  onChange={(event) => setAbout(event.target.value)}
                  placeholder="Share the story behind your shop, the products you offer, and what makes your shop special..."
                />
                <small>{about.length}/400 characters</small>
              </label>
              <p className={styles.aboutHelp}>
                Your Shop Description and basic information will still appear in
                the About tab even if this is left blank.
              </p>
              {error && (
                <p className={styles.error} role="alert">
                  {error}
                </p>
              )}
            </motion.section>
          )}
          {step === 'preview' && (logoPreview || editing) && (
            <motion.section
              key="preview"
              className={styles.previewStep}
              aria-label="Preview your Shop"
              variants={stepVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              custom={direction}
              transition={{
                duration: reducedMotion ? 0 : 0.42,
                type: 'spring',
                bounce: 0,
              }}
            >
              <div className={styles.previewIntro}>
                <p className={styles.previewEyebrow}>Final preview</p>
                <h3>Preview your Shop</h3>
                <p>
                  {editing
                    ? 'Review your updated shop details before saving.'
                    : 'Review how your image and details will appear before creating your shop.'}
                </p>
              </div>
              <div className={styles.previewColumns}>
                <div className={styles.previewColumn}>
                  <h4>Market Shop Card</h4>
                  <div className={styles.marketPreview}>
                    <ShopCardPresentation
                      shop={{
                        name: name.trim(),
                        tagline: category,
                        image: logoPreview || '',
                        imageAlt: `${name.trim()} shop image`,
                        emailVerified,
                        uwoVerified,
                        membershipTier,
                        ratingDisplay: 'preview-five',
                      }}
                      action={
                        <div className={styles.previewCardAction}>
                          <ShiningButton
                            variant="green"
                            arrowDirection="right"
                            onClick={() => undefined}
                          >
                            Go to shop
                          </ShiningButton>
                        </div>
                      }
                    />
                  </div>
                </div>
                <div className={styles.previewColumn}>
                  <h4>Shop Page Appearance</h4>
                  <ShopStorefrontPreview
                    shop={{
                      name: name.trim(),
                      category,
                      description: description.trim(),
                      about: about.trim() || null,
                      imageUrl: logoPreview || '',
                      emailVerified,
                      uwoVerified,
                      membershipTier,
                    }}
                  />
                </div>
              </div>
            </motion.section>
          )}
        </AnimatePresence>
      </div>
      <footer>
        <ShiningButton
          variant="purple"
          showArrow={false}
          disabled={saving || transitioning}
          loading={transitioning && direction === -1}
          onClick={
            step === 'details'
              ? onClose
              : () => goToStep(step === 'preview' ? 'about' : 'details')
          }
        >
          {step === 'details'
            ? editing
              ? 'Cancel'
              : 'Skip for now'
            : 'Back to Edit'}
        </ShiningButton>
        <ShiningButton
          variant={step === 'preview' ? 'green' : 'purple'}
          loading={saving || transitioning}
          disabled={disabled || transitioning}
          arrowDirection="right"
          onClick={
            step === 'details'
              ? () => goToStep('about')
              : step === 'about'
              ? () => goToStep('preview')
              : create
          }
        >
          {step === 'details'
            ? 'Go to About'
            : step === 'about'
            ? 'Go to Preview'
            : editing
            ? 'Save changes'
            : 'Create Shop'}
        </ShiningButton>
      </footer>
    </FadingDialog>
  )
}
