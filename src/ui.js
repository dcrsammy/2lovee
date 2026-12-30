// in-page dialogs (browser popups are blocked in some embeds)
function box(message, { input, cancel } = {}) {
  return new Promise(done => {
    const d = document.createElement('dialog'), p = document.createElement('p'), row = document.createElement('div')
    const field = input ? document.createElement('input') : null
    p.textContent = message; row.className = 'row'
    const add = (label, value, cls) => { const b = document.createElement('button'); b.textContent = label; b.className = cls || ''; b.onclick = () => { d.close(); d.remove(); done(value()) }; row.append(b) }
    if (cancel) add('Cancel', () => null)
    add('OK', () => field ? field.value.trim() : true, 'go')
    d.append(p, ...(field ? [field] : []), row); d.oncancel = () => { d.remove(); done(null) }
    document.body.append(d); d.showModal()
  })
}
export const tell = m => box(m)
export const ask = m => box(m, { input: true, cancel: true })
export const sure = m => box(m, { cancel: true })

// a list of choices; resolves to the one picked, or null
export function choose(message, options) {
  return new Promise(done => {
    const d = document.createElement('dialog'), p = document.createElement('p'), list = document.createElement('div')
    p.textContent = message; list.className = 'choices'
    const end = v => { d.close(); d.remove(); done(v) }
    for (const o of options) { const b = document.createElement('button'); b.textContent = o; b.onclick = () => end(o); list.append(b) }
    const row = document.createElement('div'), c = document.createElement('button')
    row.className = 'row'; c.textContent = 'Cancel'; c.onclick = () => end(null); row.append(c)
    d.append(p, list, row); d.oncancel = () => { d.remove(); done(null) }
    document.body.append(d); d.showModal()
  })
}

export function celebrate(name) {
  return new Promise(done => {
    const d = document.createElement('dialog')
    d.className = 'match adire'
    d.innerHTML = '<h2>It\'s a match</h2><p></p><div class="row"><button class="go">OK</button></div>'
    d.querySelector('p').textContent = `You and ${name} liked each other. Say hello in Messages.`
    const close = () => { d.remove(); done() }
    d.querySelector('button').onclick = close; d.oncancel = close
    document.body.append(d); d.showModal()
  })
}
