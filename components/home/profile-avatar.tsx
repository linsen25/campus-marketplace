'use client'

import { useEffect, useRef, useState } from 'react'

import actionStyles from '@/components/animata/button/action-button-sizing.module.css'
import ShiningButton from '@/components/animata/button/shining-button'
import { DialogCloseButton } from '@/components/ui/dialog-close-button'
import { FadingDialog } from '@/components/ui/fading-dialog'
import { UserAvatar } from '@/components/ui/user-avatar'
import { FileDrop } from '@/components/velora/file-drop'
import { profileAvatarRules } from '@/lib/profile-avatar'

import styles from './profile.module.css'

export function ProfileAvatar({
  username,
  image,
  preview = false,
}: {
  username: string
  image?: string
  preview?: boolean
}) {
  return (
    <div className={preview ? styles.avatarPreview : styles.profileAvatar}>
      <UserAvatar username={username} image={image} tone="purple" />
    </div>
  )
}

export function AvatarDialog({
  username,
  image,
  onClose,
  onSave,
}: {
  username: string
  image?: string
  onClose: () => void
  onSave: (file: File) => Promise<void> | void
}) {
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string>()
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const mounted = useRef(true)
  const submitting = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    if (!file) {
      setPreview(undefined)
      setReady(false)
      return undefined
    }
    const url = URL.createObjectURL(file)
    const probe = new Image()
    probe.onload = () => setReady(true)
    probe.onerror = () => {
      setReady(false)
      setError('This image could not be opened. Select another image.')
    }
    probe.src = url
    setPreview(url)
    return () => {
      probe.onload = null
      probe.onerror = null
      URL.revokeObjectURL(url)
    }
  }, [file])

  return (
    <FadingDialog
      className={`${styles.dialog} ${actionStyles.contract} ${styles.identityDialog}`}
      aria-labelledby="profile-avatar-title"
      onRequestClose={() => { if (!submitting.current) onClose() }}
    >
      <div className={styles.identityDialogHeader}>
        <h3 id="profile-avatar-title">Edit Avatar</h3>
        <DialogCloseButton disabled={saving} onClick={onClose} />
      </div>
      <p className={styles.caption}>Choose how you appear to other users on UU.</p>
      <div className={styles.avatarEditorGrid}>
        <div className={styles.avatarEditorColumn}>
          <span className={styles.fieldLabel}>Upload photo</span>
          <FileDrop
            inputId="profile-avatar-file"
            inputLabel="Avatar image"
            accept="image/jpeg,image/png,image/webp"
            multiple={false}
            showFiles={false}
            disabled={saving}
            prompt="Drag & drop your image, or click to browse"
            files={file ? [file] : []}
            onFiles={(files) => {
              if (submitting.current) return
              if (
                files.length !== 1 ||
                !profileAvatarRules.mimeTypes.includes(files[0].type) ||
                files[0].size <= 0 ||
                files[0].size > profileAvatarRules.maxBytes
              ) {
                setFile(null)
                setPreview(undefined)
                setReady(false)
                setError('Choose a JPEG, PNG, or WebP image up to 3 MB.')
                return
              }
              setError('')
              setReady(false)
              setFile(files[0])
            }}
          />
        </div>
        <div className={styles.avatarEditorColumn}>
          <span className={styles.fieldLabel}>Avatar preview</span>
          <div className={styles.avatarEditorPreview}>
            <ProfileAvatar username={username} image={ready ? preview : image} preview={true} />
          </div>
          {file && <span className={styles.avatarFilename}>{file.name}</span>}
        </div>
      </div>
      <p className={styles.caption}>JPEG, PNG or WebP · Max. 3 MB</p>
      <p className={styles.notice}>Your avatar is used on your personal profile, listings and conversations.</p>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <div className={styles.identitySave}>
        <ShiningButton
          variant="purple"
          widthMode="full"
          disabled={!file || !ready || saving}
          loading={saving}
          onClick={() => {
            if (!file || !ready || submitting.current) return
            submitting.current = true
            setSaving(true)
            setError('')
            void Promise.resolve().then(() => onSave(file))
              .then(() => {
                if (mounted.current) onClose()
              })
              .catch((reason) => {
                if (mounted.current)
                  setError(reason instanceof Error ? reason.message : 'Unable to save your avatar. Please retry.')
              })
              .finally(() => {
                submitting.current = false
                if (mounted.current) setSaving(false)
              })
          }}
        >
          {saving ? 'Saving...' : 'Save Avatar'}
        </ShiningButton>
      </div>
    </FadingDialog>
  )
}
