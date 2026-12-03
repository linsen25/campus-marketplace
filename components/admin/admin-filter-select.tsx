import GlideSelect from '@/components/ui/GlideSelect'
import styles from './admin-console.module.css'

type FilterOption = { value: string; label: string }
type FilterProps = {
  label: string
  options: FilterOption[]
  value?: string
  defaultValue?: string
  onChange?: (value: string) => void
  disabled?: boolean
}

export default function AdminFilterSelect({ label, options, value, defaultValue, onChange, disabled = false }: FilterProps) {
  return <div className={styles.filterField}>
    <span>{label}</span>
    <GlideSelect
      ariaLabel={label}
      options={options}
      value={value}
      defaultValue={defaultValue}
      onChange={(next: string) => { if (!disabled) onChange?.(next) }}
      disabled={disabled}
      overlay
      size="lg"
      radius={999}
      menuRadius={20}
      optionRadius={12}
      menuSurfaceColor="#ffffff"
      surfaceColor="#ffffff"
      highlightColor="#ede9fe"
      accentColor="#7c3aed"
      showTags={false}
    />
  </div>
}
