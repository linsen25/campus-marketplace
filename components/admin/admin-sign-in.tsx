import { useRef, useState } from 'react'
import { Eye, EyeOff, ShieldCheck } from 'lucide-react'
import ShiningButton from '@/components/animata/button/shining-button'
import light from '@/components/@ui/input/light-input.module.css'
import { marketplaceRequest } from '@/lib/listings-api'
import styles from './admin-console.module.css'

export default function AdminSignIn({ gate }: { gate: string }) {
  const [username,setUsername] = useState('')
  const [password,setPassword] = useState('')
  const [visible,setVisible] = useState(false)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const submitting = useRef(false)
  return <main className={styles.previewLogin}>
    <section className={styles.previewCard} aria-labelledby="admin-login-title">
      <div className={styles.brand}><span className={styles.logo}>UU</span><span>Admin Console<small>Usual &amp; Unusual</small></span></div>
      <div><h1 id="admin-login-title">Administrator sign in</h1><p className={styles.intro}>Enter your administrator credentials.</p></div>
      <form className={styles.previewForm} method="post" onSubmit={async e=>{
        e.preventDefault()
        if (submitting.current) return
        submitting.current=true; setBusy(true); setError('')
        try {
          const receipt=await marketplaceRequest<{actor:string;username:string}>('/api/admin/session','POST',{username,password})
          if (!receipt?.actor || receipt.username!==username.trim().toLowerCase()) throw new Error('Unable to confirm administrator sign-in.')
          setPassword(''); try { localStorage.setItem('uu-admin-session-ended',String(Date.now())) } catch {} window.location.replace('/admin')
        } catch (cause) { setPassword(''); setError(cause instanceof Error ? cause.message : 'Unable to sign in. Please retry.'); submitting.current=false; setBusy(false) }
      }}>
        <label>Username<input className={light.control} value={username} onChange={e=>{setUsername(e.target.value);setError('')}} autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={32} placeholder="Administrator username" disabled={busy} required/></label>
        <label>Password<span className={styles.passwordField}><input className={light.control} type={visible?'text':'password'} value={password} onChange={e=>{setPassword(e.target.value);setError('')}} autoComplete="current-password" maxLength={256} disabled={busy} placeholder="Password" required/><button type="button" className={styles.passwordToggle} aria-label={visible?'Hide password':'Show password'} onClick={()=>setVisible(v=>!v)}>{visible?<EyeOff size={18}/>:<Eye size={18}/>}</button></span></label>
        {(error || gate==='denied' || gate==='unavailable') && <p className={styles.error} role="alert">{error || (gate==='denied'?'Administrator permission is required.':'Admin service unavailable. You can retry signing in.')}</p>}
        <ShiningButton type="submit" onClick={()=>undefined} variant="purple" widthMode="full" loading={busy} disabled={busy||!username.trim()||!password}>Sign in</ShiningButton>
      </form>
      <p className={styles.loginFootnote}><ShieldCheck size={16}/> Restricted to authorized administrators.</p>
    </section>
  </main>
}
