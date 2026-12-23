import { db, run, upload, useLoad } from './lib'
import { sure } from './ui'

export async function removePhoto(id) {
  const path = await run(db.rpc('remove_photo', { p_id: id }))
  if (path) await db.storage.from('photos').remove([path])
}

export default function Photos({ me, changed }) {
  const [list, reload] = useLoad(() => run(db.from('photos').select().eq('user_id', me.id).order('id')))
  const done = () => { reload(); changed() }
  const add = async e => {
    const file = e.target.files[0]; e.target.value = ''
    if (!file) return
    const path = await upload('photos', me.id, file)
    await run(db.rpc('add_photo', { p_path: path, p_url: db.storage.from('photos').getPublicUrl(path).data.publicUrl }))
    done()
  }
  const main = async id => { await run(db.rpc('main_photo', { p_id: id })); done() }
  const remove = async id => { if (await sure('Remove this photo?')) { await removePhoto(id); done() } }
  return <div className="box"><b>Your photos</b><p className="soft">Add at least one clear photo of your face. Up to 6.</p>
    <div className="grid">{list?.map(x => <figure key={x.id}><img src={x.url} alt="Your photo" />
      <figcaption>{x.url === me.photo_url ? <span>Main</span> : <button onClick={() => main(x.id)}>Make main</button>}<button className="danger" onClick={() => remove(x.id)}>Remove</button></figcaption></figure>)}
      {(list?.length ?? 0) < 6 && <label className="add">+ Add photo<input type="file" accept="image/*" onChange={add} /></label>}</div></div>
}
