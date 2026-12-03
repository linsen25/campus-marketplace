import { useEffect, useId, useRef, useState } from 'react'
import { useReducedMotion } from 'motion/react'
import { Search } from 'lucide-react'

import {
  dropdownMotion,
  dropdownMotionVars,
} from '@/components/ui/dropdown-motion'
import type {
  MeetingArea,
  MeetingPlaceReference,
  PlaceDetails,
  PlaceSuggestion,
} from '@/types/meeting-location'

import workspace from './listing-workspace.module.css'
import styles from './meeting-location-input.module.css'
import light from '@/components/@ui/input/light-input.module.css'

type Panel = HTMLDivElement & {
  showPopover?: () => void
  hidePopover?: () => void
}
async function places<T>(
  action: string,
  body: unknown,
  signal: AbortSignal
): Promise<T> {
  const response = await fetch(`/api/places/${action}`, {
    method: 'POST',
    cache: 'no-store',
    credentials: 'same-origin',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'X-Marketplace-Request': '1',
    },
    body: JSON.stringify(body),
  })
  if (!response.ok)
    throw new Error(
      action === 'delivery-details' && response.status === 422
        ? 'Choose a street address with a complete Canadian postal code.'
        : 'Location search unavailable. Retry to choose a Google Place.'
    )
  return response.json()
}
/** Controlled free text with optional place suggestions; submitted text owns transaction wording. */
export function MeetingLocationInput({
  value,
  meetingArea,
  selected,
  onChange,
  onSelect,
  disabled = false,
  error,
  label = 'Meeting location',
  helper,
  required = false,
  inputAppearance = 'default',
  searchPillClassName,
  purpose = 'meeting',
}: {
  value: string
  meetingArea?: MeetingArea | null
  selected?: MeetingPlaceReference | null
  onChange: (value: string) => void
  onSelect: (place: PlaceDetails | null) => void
  disabled?: boolean
  error?: string
  label?: string
  helper?: string
  required?: boolean
  inputAppearance?: 'default' | 'light'
  searchPillClassName?: string
  purpose?: 'meeting' | 'delivery'
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const panel = useRef<Panel>(null)
  const token = useRef<string>()
  const generation = useRef(0)
  const request = useRef<AbortController>()
  const [query, setQuery] = useState<string | null>(null)
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([])
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [active, setActive] = useState(-1)
  const reduced = Boolean(useReducedMotion())
  const [panelPresent, setPanelPresent] = useState(false)
  const [panelStage, setPanelStage] = useState<
    'closed' | 'panel' | 'content' | 'closing'
  >('closed')
  useEffect(() => {
    if (open && !disabled) {
      setPanelPresent(true)
      return undefined
    }
    if (!panelPresent) return undefined
    const timer = setTimeout(
      () => setPanelPresent(false),
      reduced ? 0 : dropdownMotion.panelExit * 1000
    )
    return () => clearTimeout(timer)
  }, [disabled, open, panelPresent, reduced])
  useEffect(() => {
    if (!panelPresent) {
      setPanelStage('closed')
      return undefined
    }
    if (!open || disabled) {
      setPanelStage('closing')
      return undefined
    }
    setPanelStage('panel')
    let timer: ReturnType<typeof setTimeout> | undefined
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(
        () => setPanelStage('content'),
        reduced ? 0 : dropdownMotion.contentDelay * 1000
      )
    })
    return () => {
      cancelAnimationFrame(frame)
      if (timer) clearTimeout(timer)
    }
  }, [disabled, open, panelPresent, reduced])
  const dismiss = () => {
    generation.current++
    request.current?.abort()
    token.current = undefined
    setQuery(null)
    setOpen(false)
    setLoading(false)
  }
  useEffect(() => {
    if (query === null || query !== value || disabled) return undefined
    const version = ++generation.current
    request.current?.abort()
    setSuggestions([])
    setFeedback('')
    setActive(-1)
    if (query.trim().length < 2) {
      token.current = undefined
      setLoading(false)
      setOpen(false)
      return undefined
    }
    setLoading(true)
    setOpen(true)
    const timer = setTimeout(async () => {
      const controller = new AbortController()
      request.current = controller
      if (!token.current) token.current = crypto.randomUUID()
      try {
        const data = await places<{ suggestions: PlaceSuggestion[] }>(
          'autocomplete',
          {
            input: query.trim(),
            sessionToken: token.current,
            meetingArea: meetingArea ?? 'OTHER',
          },
          controller.signal
        )
        if (version !== generation.current) return
        setSuggestions(data.suggestions)
        setFeedback(
          data.suggestions.length
            ? ''
            : 'No suggestions. Refine your search and choose a Google Place.'
        )
      } catch {
        if (version === generation.current)
          setFeedback(
            'Location search unavailable. Retry to choose a Google Place.'
          )
      } finally {
        if (version === generation.current) setLoading(false)
      }
    }, 275)
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- Invalidate async generations, not a DOM ref.
      generation.current++
      clearTimeout(timer)
      request.current?.abort()
    }
  }, [query, value, disabled, meetingArea])
  useEffect(
    () => () => {
      generation.current++
      request.current?.abort()
    },
    []
  )
  useEffect(() => {
    if (!panelPresent || disabled) return undefined
    const node = panel.current
    const position = () => {
      if (!node || !input.current) return
      const r = input.current.getBoundingClientRect()
      const viewport = window.visualViewport
      const top = viewport?.offsetTop || 0
      const height = viewport?.height || innerHeight
      const below = top + height - r.bottom - 12
      const above = r.top - top - 12
      const flip = below < 160 && above > below
      const available = Math.max(44, Math.min(280, flip ? above : below))
      node.style.width = `${Math.min(r.width, innerWidth - 32)}px`
      node.style.left = `${Math.max(
        16,
        Math.min(r.left, innerWidth - node.offsetWidth - 16)
      )}px`
      node.style.maxHeight = `${available}px`
      node.style.top = `${
        flip ? Math.max(top + 8, r.top - node.offsetHeight - 4) : r.bottom + 4
      }px`
    }
    node?.showPopover?.()
    position()
    window.addEventListener('resize', position)
    document.addEventListener('scroll', position, true)
    window.visualViewport?.addEventListener('resize', position)
    return () => {
      node?.hidePopover?.()
      window.removeEventListener('resize', position)
      document.removeEventListener('scroll', position, true)
      window.visualViewport?.removeEventListener('resize', position)
    }
  }, [panelPresent, disabled, suggestions, feedback, loading])
  useEffect(() => {
    if (!open || disabled) return undefined
    const outside = (event: PointerEvent) => {
      if (
        !panel.current?.contains(event.target as Node) &&
        event.target !== input.current
      )
        dismiss()
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [disabled, open])
  useEffect(() => {
    const node = panel.current
    const option = node?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!node || !option) return
    const bounds = node.getBoundingClientRect()
    const row = option.getBoundingClientRect()
    if (row.bottom > bounds.bottom) node.scrollTop += row.bottom - bounds.bottom
    if (row.top < bounds.top) node.scrollTop -= bounds.top - row.top
  }, [active])
  const choose = async (suggestion: PlaceSuggestion) => {
    const sessionToken = token.current
    if (!sessionToken || disabled) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const version = ++generation.current
    setLoading(true)
    setSuggestions([])
    setActive(-1)
    try {
      const place = await places<PlaceDetails>(
        purpose === 'delivery' ? 'delivery-details' : 'details',
        { placeId: suggestion.placeId, sessionToken },
        controller.signal
      )
      if (version !== generation.current) return
      if (place.placeId !== suggestion.placeId || (purpose === 'delivery' && !place.deliveryAddress))
        throw new Error('Choose a complete street address from Google Places.')
      token.current = undefined
      setQuery(null)
      setOpen(false)
      setFeedback('')
      onChange(
        purpose === 'delivery' && place.deliveryAddress
          ? place.deliveryAddress.street
          : suggestion.primaryText || place.displayName || suggestion.displayText
      )
      onSelect(place)
    } catch (error) {
      if (version === generation.current)
        setFeedback(error instanceof Error ? error.message : 'Location search unavailable. Retry to choose a Google Place.')
    } finally {
      if (version === generation.current) {
        setLoading(false)
        token.current = undefined
      }
    }
  }
  const hint = error || feedback || helper
  const inputControl = (
    <input
        ref={input}
        className={inputAppearance === 'light' ? light.control : undefined}
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open && !disabled}
        aria-controls={open ? `${id}-list` : undefined}
        aria-activedescendant={
          open && active >= 0 ? `${id}-${active}` : undefined
        }
        aria-describedby={hint ? `${id}-feedback` : undefined}
        aria-invalid={Boolean(error)}
        aria-busy={loading || undefined}
        placeholder={purpose === 'delivery' ? 'Search street address...' : searchPillClassName ? "Search a place..." : undefined}
        autoComplete="off"
        maxLength={120}
        required={required}
        disabled={disabled}
        value={value}
        onBlur={dismiss}
        onChange={(e) => {
          generation.current++
          request.current?.abort()
          onChange(e.target.value)
          if (selected) onSelect(null)
          setQuery(e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || e.key === 'Tab') {
            if (e.key === 'Escape' && open) {
              e.preventDefault()
              e.stopPropagation()
            }
            dismiss()
            return
          }
          if (
            open &&
            suggestions.length &&
            ['ArrowDown', 'ArrowUp'].includes(e.key)
          ) {
            e.preventDefault()
            setActive((i) => {
              if (e.key === 'ArrowDown') return (i + 1) % suggestions.length
              return i <= 0 ? suggestions.length - 1 : i - 1
            })
          }
          if (e.key === 'Enter' && open && active >= 0 && suggestions[active]) {
            e.preventDefault()
            choose(suggestions[active])
          }
        }}
      />
  )
  return (
    <div className={`${workspace.field} ${styles.root}${inputAppearance === 'light' ? ` ${light.field}` : ''}`}>
      <label htmlFor={id}>{label}</label>
      {searchPillClassName ? (
        <div className={searchPillClassName}>
          <Search size={18} aria-hidden="true" />
          {inputControl}
        </div>
      ) : inputControl}
      {hint && (
        <p
          id={`${id}-feedback`}
          className={styles.feedback}
          role={error ? 'alert' : 'status'}
        >
          {hint}
        </p>
      )}
      {panelPresent && !disabled && (
        <div
          ref={panel}
          {...{ popover: 'manual' }}
          className={styles.panel}
          data-state={panelStage}
          style={dropdownMotionVars(reduced)}
        >
          {loading && (
            <p className={styles.feedback} role="status">
              Searching locations…
            </p>
          )}
          <div
            role="listbox"
            id={`${id}-list`}
            aria-label={purpose === 'delivery' ? 'Delivery address suggestions' : 'Meeting location suggestions'}
            aria-busy={loading}
          >
            {suggestions.map((s, i) => (
              <button
                type="button"
                role="option"
                id={`${id}-${i}`}
                key={s.placeId}
                aria-selected={active === i}
                data-active={active === i}
                className={styles.option}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => choose(s)}
              >
                <span>{s.primaryText}</span>
                {s.secondaryText && <small>{s.secondaryText}</small>}
              </button>
            ))}
          </div>
          {suggestions.length > 0 && (
            <p className={styles.attribution} translate="no">
              Google Maps
            </p>
          )}
        </div>
      )}
    </div>
  )
}
