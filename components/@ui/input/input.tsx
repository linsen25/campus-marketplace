import classNames from 'classnames'
import type { DetailedHTMLProps, InputHTMLAttributes } from 'react'
import light from './light-input.module.css'

export type InputProps = DetailedHTMLProps<
  InputHTMLAttributes<HTMLInputElement>,
  HTMLInputElement
> & { appearance?: 'default' | 'light' | 'dark' }

export function Input({ className, appearance = 'default', ...props }: InputProps) {
  return (
    <input
      className={classNames(appearance === 'light' ? light.control : appearance === 'dark' ? light.darkControl : 'input', className)}
      {...props}
    />
  )
}
