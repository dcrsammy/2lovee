// Illustrated placeholder people for the demo. Real users upload their own photos.
const uri = s => 'data:image/svg+xml,' + encodeURIComponent(s)
const rings = (c, a) => [[60, 90], [350, 420], [360, 60]].map(([x, y]) => [30, 55, 80, 105].map(r => `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${a}" stroke-opacity=".28" stroke-width="6"/>`).join('')).join('')
export function portrait({ bg, ring, skin, hair, top, style }) {
  const hairs = {
    afro: `<circle cx="200" cy="190" r="108" fill="${hair}"/>`,
    braids: `<path d="M108 215q-4-118 92-118t92 118v150h-34V220H142v145h-34Z" fill="${hair}"/>`,
    wrap: `<path d="M118 195q-30-130 82-132t82 132Z" fill="${top}"/><path d="M150 80q50-70 118-20l-40 55Z" fill="${ring}"/>`,
    short: `<path d="M126 215q-14-108 74-108t74 108Z" fill="${hair}"/>`,
    bun: `<circle cx="200" cy="100" r="44" fill="${hair}"/><path d="M122 225q-10-118 78-118t78 118Z" fill="${hair}"/>`,
  }
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 520" preserveAspectRatio="xMidYMid slice"><rect width="400" height="520" fill="${bg}"/>${rings(bg, ring)}${hairs[style]}
<path d="M172 270h56v75h-56Z" fill="${skin}"/><path d="M50 520q8-190 150-190t150 190Z" fill="${top}"/><path d="M160 334q40 46 80 0l-12-6h-56Z" fill="${skin}"/>
<ellipse cx="200" cy="220" rx="70" ry="84" fill="${skin}"/>${style === 'wrap' ? '' : `<path d="M129 205q0-78 71-78t71 78q-30-42-71-42t-71 42Z" fill="${hair}"/>`}
<g fill="#241510"><circle cx="173" cy="222" r="6"/><circle cx="227" cy="222" r="6"/></g><g fill="none" stroke="#241510" stroke-width="4" stroke-linecap="round"><path d="M160 204q13-8 26 0M214 204q13-8 26 0"/><path d="M200 232v22q0 6-9 6"/><path d="M178 278q22 18 44 0"/></g></svg>`)
}
export const art = (bg, a, b) => uri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="${bg}"/>${[0, 1, 2, 3, 4, 5].map(i => `<circle cx="${70 + (i % 3) * 130}" cy="${80 + Math.floor(i / 3) * 140}" r="58" fill="none" stroke="${i % 2 ? a : b}" stroke-width="14" stroke-dasharray="${i % 2 ? '4 10' : '30 8'}"/><circle cx="${70 + (i % 3) * 130}" cy="${80 + Math.floor(i / 3) * 140}" r="22" fill="${i % 2 ? b : a}"/>`).join('')}</svg>`)
