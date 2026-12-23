import { useEffect, useRef, useState } from 'react'
import { db, run, upload } from './lib'
import { tell } from './ui'

// a live camera picture only, in a pose the server picks, so a saved photo cannot be used
export default function Selfie({ me, priv, reload }) {
  const [pose, setPose] = useState(null), [stream, setStream] = useState(null), [agreed, setAgreed] = useState(false), [busy, setBusy] = useState(false)
  const video = useRef(null)
  useEffect(() => {
    if (video.current) video.current.srcObject = stream
    return () => stream?.getTracks().forEach(t => t.stop())
  }, [stream])
  if (priv.status === 'pending') return <div className="box"><b>Selfie sent</b><p className="soft">We are checking it. You will be verified once we approve it.</p></div>
  if (!me.photo_url) return <div className="box"><b>Verify your profile</b><p className="soft">Add a photo above first. Your selfie is compared with it.</p></div>
  const open = async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1080 } }, audio: false })
      try { setPose(await run(db.rpc('start_selfie'))); setStream(s) } catch { s.getTracks().forEach(t => t.stop()) }
    } catch { tell('We could not open your camera. Allow camera access for this site. If you opened this link inside another app, open it in Chrome or Safari.') }
  }
  const take = async () => {
    const v = video.current
    if (!v?.videoWidth) return
    setBusy(true)
    try {
      const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0)
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9))
      const path = await upload('ids', me.id, new File([blob], 'selfie.jpg', { type: 'image/jpeg' }))
      await run(db.rpc('submit_selfie', { p_path: path }))
      setStream(null); reload()
    } finally { setBusy(false) }
  }
  return <div className="box"><b>Verify your profile</b>
    {priv.status === 'rejected' && <p className="note">Not approved: {priv.reason || 'try again in better light'}</p>}
    {!stream ? <><p className="soft">Take one selfie copying a pose we show you. We compare it with your photos, then delete it.</p>
      <label><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} />I agree to my selfie being checked, as the privacy policy describes</label>
      <button className="go" disabled={!agreed} onClick={open}>Open camera</button></>
      : <><p><b>{pose}</b></p><video ref={video} className="cam" autoPlay playsInline muted />
        <div className="row"><button onClick={() => setStream(null)}>Cancel</button><button className="go" disabled={busy} onClick={take}>{busy ? 'Sending…' : 'Take selfie'}</button></div></>}
  </div>
}
