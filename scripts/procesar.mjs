// Convierte los archivos del mundo (logros de jugadores + datapacks) en datos para la web.
import AdmZip from 'adm-zip'

const UUID_RE = /([0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12})\.json$/i
const sinGuiones = (u) => u.replace(/-/g, '').toLowerCase()

// ---------- Texto de los componentes JSON de Minecraft ----------
export function textoDe (c, lang = {}) {
  if (c == null) return ''
  if (typeof c === 'string') return c
  if (typeof c === 'number' || typeof c === 'boolean') return String(c)
  if (Array.isArray(c)) return c.map((x) => textoDe(x, lang)).join('')
  let s = ''
  if (c.text != null) s += c.text
  else if (c.translate) {
    let t = lang[c.translate] ?? c.fallback ?? null
    if (t == null) t = /^[a-z0-9_.-]+$/.test(c.translate) ? (c.translate.split('.').slice(-2, -1)[0] || c.translate) : c.translate
    const args = (c.with || []).map((w) => textoDe(w, lang))
    let i = 0
    t = t.replace(/%(?:(\d+)\$)?s/g, (_, n) => (n ? args[Number(n) - 1] : args[i++]) ?? '')
    s += t
  } else if (c.keybind) s += c.keybind
  if (c.extra) s += textoDe(c.extra, lang)
  return s
}

const bonito = (id) => {
  const ultimo = id.split(/[:/]/).pop()
  return ultimo.replace(/_/g, ' ').replace(/^./, (m) => m.toUpperCase())
}

// ---------- Definiciones de logros ----------
// files: Map<ruta, Buffer>. Devuelve Map<id, def>
export function definicionesDesdeArchivos (files) {
  const defs = new Map()
  const re = /(?:^|\/)data\/([^/]+)\/advancements?\/(.+)\.json$/
  for (const [ruta, buf] of files) {
    if (/\.zip$/i.test(ruta)) {
      let zip
      try { zip = new AdmZip(buf) } catch { continue }
      for (const e of zip.getEntries()) {
        const m = e.entryName.match(re)
        if (m) meter(defs, `${m[1]}:${m[2]}`, e.getData())
      }
    } else {
      const m = ruta.match(re)
      if (m) meter(defs, `${m[1]}:${m[2]}`, buf)
    }
  }
  return defs
}

function meter (defs, id, buf) {
  try {
    defs.set(id, JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, '')))
  } catch { /* json roto: lo ignoramos */ }
}

// ---------- Progreso de los jugadores ----------
export function progresoDesdeArchivos (files) {
  const jugadores = new Map()
  for (const [ruta, buf] of files) {
    if (!/advancements\//.test(ruta)) continue
    if (/\/data\/[^/]+\/advancements?\//.test(ruta)) continue // es de un datapack
    const m = ruta.match(UUID_RE)
    if (!m) continue
    try {
      const json = JSON.parse(buf.toString('utf8'))
      jugadores.set(sinGuiones(m[1]), json)
    } catch { /* ignorar */ }
  }
  return jugadores
}

function fechaISO (s) {
  // "2026-12-21 19:00:00 +0100" -> ISO
  const m = String(s).match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-]\d{2})(\d{2})$/)
  if (!m) return null
  const d = new Date(`${m[1]}T${m[2]}${m[3]}:${m[4]}`)
  return isNaN(d) ? null : d.toISOString()
}

// ---------- Montaje final ----------
export function montarDatos ({ defs, lang, progreso, nombres, anterior, ahora = new Date() }) {
  // Logros visibles (con "display"), sin recetas
  const visibles = new Map()
  for (const [id, d] of defs) {
    if (!d || !d.display || id.includes(':recipes/')) continue
    visibles.set(id, d)
  }
  // Pestaña (raíz) de cada logro siguiendo los "parent"
  const raizDe = (id) => {
    let actual = id
    const vistos = new Set()
    while (true) {
      const p = defs.get(actual)?.parent
      if (!p || vistos.has(p) || !defs.has(p)) return actual
      vistos.add(actual)
      actual = p
    }
  }
  const categorias = new Map()
  const logros = {}
  for (const [id, d] of visibles) {
    const raiz = raizDe(id)
    if (!categorias.has(raiz)) {
      const rd = defs.get(raiz)
      categorias.set(raiz, {
        id: raiz,
        nombre: rd?.display ? textoDe(rd.display.title, lang) || bonito(raiz) : bonito(raiz),
        total: 0
      })
    }
    categorias.get(raiz).total++
    const disp = d.display
    const icono = (disp.icon?.id || disp.icon?.item || '').replace(/^minecraft:/, '')
    logros[id] = {
      ...(/^[a-z0-9_]+$/.test(icono) ? { i: icono } : {}),
      t: textoDe(disp.title, lang) || bonito(id),
      d: textoDe(disp.description, lang),
      c: raiz,
      f: disp.frame || 'task',
      ...(disp.hidden ? { h: 1 } : {})
    }
  }

  const jugadores = []
  for (const [uuid, adv] of progreso) {
    const hechos = {}
    for (const [id, p] of Object.entries(adv)) {
      if (!logros[id] || !p || !p.done) continue
      const fechas = Object.values(p.criteria || {}).map(fechaISO).filter(Boolean).sort()
      hechos[id] = fechas.at(-1) || null
    }
    jugadores.push({ uuid, nombre: nombres.get(uuid) || uuid.slice(0, 8), hechos })
  }
  jugadores.sort((a, b) => Object.keys(b.hechos).length - Object.keys(a.hechos).length)

  // Historial: una foto por día
  const hoy = ahora.toISOString().slice(0, 10)
  const historial = (anterior?.historial || []).filter((h) => h.fecha !== hoy)
  historial.push({
    fecha: hoy,
    valores: Object.fromEntries(jugadores.map((j) => [j.uuid, Object.keys(j.hechos).length]))
  })
  historial.sort((a, b) => a.fecha.localeCompare(b.fecha))

  return {
    generado: ahora.toISOString(),
    total: Object.keys(logros).length,
    categorias: [...categorias.values()].sort((a, b) => b.total - a.total),
    logros,
    jugadores,
    historial: historial.slice(-400)
  }
}

// ¿Ha cambiado algo de verdad? (ignora la hora de generación)
export function hayCambios (a, b) {
  if (!a) return true
  const limpiar = (x) => JSON.stringify({ ...x, generado: 0 })
  return limpiar(a) !== limpiar(b)
}
