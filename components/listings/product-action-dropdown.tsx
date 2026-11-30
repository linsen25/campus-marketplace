import { ChevronDown, FileUp, PlusCircle } from 'lucide-react'
import { useReducedMotion } from 'motion/react'
import { useEffect, useId, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent } from 'react'

import ShiningButton from '@/components/animata/button/shining-button'
import { dropdownMotionVars } from '@/components/ui/dropdown-motion'

import styles from './product-action-dropdown.module.css'

type ActionId = 'create' | 'import'

const actions: Array<{
  id: ActionId
  title: string
  description: string
  icon: typeof PlusCircle
}> = [
  {
    id: 'create',
    title: 'Create Product',
    description: 'Add a single product',
    icon: PlusCircle,
  },
  {
    id: 'import',
    title: 'Import Data',
    description: 'Bulk import products from CSV',
    icon: FileUp,
  },
]

export function ProductActionDropdown({
  channel,
  onCreate,
  onImport,
}: {
  channel: 'resale' | 'shop'
  onCreate: () => void
  onImport: () => void
  onDownloadTemplate: () => void
}) {
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [closing, setClosing] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])
  const closeTimer = useRef<ReturnType<typeof setTimeout>>()
  const reduced = useReducedMotion()
  const menuId = useId()
  const createLabel = channel === 'shop' ? 'Add Shop Product' : 'Create Resale'

  const close = () => {
    if (!mounted || closing) return
    if (reduced) {
      setOpen(false)
      setMounted(false)
      return
    }
    setOpen(false)
    setClosing(true)
    clearTimeout(closeTimer.current)
    closeTimer.current = setTimeout(() => {
      setClosing(false)
      setMounted(false)
    }, 180)
  }

  const openMenu = (focusFirst = false) => {
    clearTimeout(closeTimer.current)
    setClosing(false)
    setMounted(true)
    requestAnimationFrame(() => setOpen(true))
    if (focusFirst) requestAnimationFrame(() => itemRefs.current[0]?.focus())
  }

  const toggle = () => {
    if (closing) openMenu()
    else if (open) close()
    else openMenu()
  }

  useEffect(() => () => clearTimeout(closeTimer.current), [])

  useEffect(() => {
    if (!mounted) return undefined
    const outside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) close()
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  })

  const moveFocus = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    const length = actions.length
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
      rootRef.current?.querySelector<HTMLButtonElement>('button')?.focus()
      return
    }
    let target: number | null = null
    if (event.key === 'ArrowDown') target = (index + 1) % length
    if (event.key === 'ArrowUp') target = (index - 1 + length) % length
    if (event.key === 'Home') target = 0
    if (event.key === 'End') target = length - 1
    if (target !== null) {
      event.preventDefault()
      itemRefs.current[target]?.focus()
    }
  }

  const choose = (id: ActionId) => {
    close()
    if (id === 'create') {
      onCreate()
      return
    }
    onImport()
  }

  return (
    <div
      ref={rootRef}
      className={styles.root}
      style={dropdownMotionVars(Boolean(reduced))}
      data-product-action-dropdown={channel}
    >
      <ShiningButton
        size="compact"
        variant={channel === 'shop' ? 'green' : 'purple'}
        showArrow={false}
        onClick={toggle}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            openMenu(true)
          }
          if (event.key === 'Escape') close()
        }}
        ariaExpanded={open}
        ariaControls={menuId}
        ariaHasPopup="menu"
      >
        <span className={styles.triggerContent}>
          <PlusCircle size={16} aria-hidden="true" />
          <span className={styles.fullLabel}>{createLabel}</span>
          <span className={styles.compactLabel}>
            {channel === 'shop' ? 'Add Product' : 'Create'}
          </span>
          <ChevronDown
            className={styles.chevron}
            data-open={open || undefined}
            size={16}
            aria-hidden="true"
          />
        </span>
      </ShiningButton>
      {mounted && (
        <div
          id={menuId}
          role="menu"
          aria-label={`${createLabel} actions`}
          className={styles.menu}
          data-state={closing ? 'closing' : open ? 'content' : 'panel'}
        >
          {actions.map(({ id, title, description, icon: Icon }, index) => (
            <button
              key={id}
              ref={(node) => {
                itemRefs.current[index] = node
              }}
              type="button"
              role="menuitem"
              className={styles.item}
              style={{ '--action-index': index } as CSSProperties}
              onKeyDown={(event) => moveFocus(event, index)}
              onClick={() => choose(id)}
            >
              <span className={styles.icon} aria-hidden="true">
                <Icon size={20} />
              </span>
              <span className={styles.copy}>
                <strong>{title}</strong>
                <small>{description}</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
