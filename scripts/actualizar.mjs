// Descarga el mundo del Realm, saca los logros y genera docs/datos.js
// Variables de entorno opcionales:
//   REALM_NOMBRE  nombre del Realm (si tienes más de uno)
//   MC_VERSION    versión de Minecraft para los títulos vanilla (por defecto, la última)
//   AUTH_DIR      carpeta donde se guarda la sesión de Microsoft (por defecto .auth)
//   MUNDO_LOCAL   ruta a un .tar.gz ya descargado (para pruebas, sin Realms)
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import * as tar from 'tar'
import AdmZip from 'adm-zip'
import authPkg from 'prismarine-auth'
import realmsPkg from 'prismarine-realms'
import { definicionesDesdeArchivos, progresoDesdeArchivos, montarDatos, hayCambios } from './procesar.mjs'

const { Authflow } = authPkg
const { RealmAPI } = realmsPkg
const RAIZ = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
const DOCS = path.join(RAIZ, 'docs')
const CACHE = path.join(RAIZ, '.cache')
const AUTH_DIR = path.resolve(RAIZ, process.env.AUTH_DIR || '.auth')
fs.mkdirSync(CACHE, { recursive: true })
fs.mkdirSync(AUTH_DIR, { recursive: true })

const log = (...a) => console.log('›', ...a)

async function getJSON (url) {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${r.status} al pedir ${url}`)
  return r.json()
}
async function getBuf (url) {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${r.status} al pedir ${url}`)
  return Buffer.from(await r.arrayBuffer())
}

// ---------- Logros vanilla (del .jar oficial) + traducción al español ----------
async function vanilla (versionPedida) {
  const enCache = (id) => path.join(CACHE, `vanilla2-${id}.json`)
  if (versionPedida && fs.existsSync(enCache(versionPedida))) {
    return { id: versionPedida, ...JSON.parse(fs.readFileSync(enCache(versionPedida), 'utf8')) }
  }
  const manifest = await getJSON('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json')
  const id = versionPedida || manifest.latest.release
  const fichero = enCache(id)
  if (fs.existsSync(fichero)) return { id, ...JSON.parse(fs.readFileSync(fichero, 'utf8')) }
  const v = manifest.versions.find((x) => x.id === id)
  if (!v) throw new Error(`No encuentro la versión ${id} en Mojang`)
  log(`Bajando datos vanilla de Minecraft ${id}…`)
  const vj = await getJSON(v.url)
  const jar = new AdmZip(await getBuf(vj.downloads.client.url))
  const archivos = {}
  const texturas = {}
  let lang = {}
  for (const e of jar.getEntries()) {
    if (/^data\/minecraft\/advancements?\/.+\.json$/.test(e.entryName)) archivos[e.entryName] = e.getData().toString('utf8')
    const tx = e.entryName.match(/^assets\/minecraft\/textures\/(item|block)\/([a-z0-9_]+)\.png$/)
    if (tx) texturas[`${tx[1]}/${tx[2]}`] = e.getData().toString('base64')
    if (e.entryName === 'assets/minecraft/lang/en_us.json') lang = JSON.parse(e.getData().toString('utf8'))
  }
  try {
    const idx = await getJSON(vj.assetIndex.url)
    const es = idx.objects['minecraft/lang/es_es.json']
    if (es) Object.assign(lang, await getJSON(`https://resources.download.minecraft.net/${es.hash.slice(0, 2)}/${es.hash}`))
  } catch (e) { log('Sin traducción al español:', e.message) }
  // Solo guardamos las claves que usan los logros, para que la caché pese poco
  const langMin = Object.fromEntries(Object.entries(lang).filter(([k]) => k.startsWith('advancements.')))
  const datos = { archivos, lang: langMin, texturas }
  fs.writeFileSync(fichero, JSON.stringify(datos))
  return { id, ...datos }
}

// ---------- Descargar el mundo del Realm ----------
async function descargarMundo () {
  if (process.env.MUNDO_LOCAL) return { archivo: process.env.MUNDO_LOCAL, nombres: new Map() }

  const flow = new Authflow('realm-logros', AUTH_DIR, undefined, (r) => {
    if (process.env.PERMITIR_LOGIN === 'false') {
      console.error('\n✖ La sesión de Microsoft ha caducado o no existe.')
      console.error('  Ve a Actions → "Actualizar logros" → Run workflow, abre el registro y sigue las instrucciones para iniciar sesión.\n')
      process.exit(1)
    }
    console.log('\n==================================================================')
    console.log(`  INICIA SESIÓN: entra en ${r.verification_uri} y escribe el código ${r.user_code}`)
    console.log('==================================================================\n')
  })
  let version = process.env.MC_VERSION
  if (!version) {
    try { version = (await getJSON('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json')).latest.release } catch {}
  }
  const api = RealmAPI.from(flow, 'java', { minecraftVersion: version, maxRetries: 0 })
  const realms = await api.getRealms()
  if (!realms.length) throw new Error('Esta cuenta no tiene ningún Realm')
  const deseado = process.env.REALM_NOMBRE
  const realm = deseado
    ? realms.find((r) => r.name?.toLowerCase() === deseado.toLowerCase())
    : (realms.find((r) => !r.expired && r.member === false) || realms[0])
  if (!realm) throw new Error(`No encuentro el Realm "${deseado}". Tienes: ${realms.map((r) => r.name).join(', ')}`)
  log(`Realm: ${realm.name} (slot ${realm.activeSlot})`)

  const nombres = new Map()
  if (realm.ownerUUID) nombres.set(realm.ownerUUID.replace(/-/g, '').toLowerCase(), realm.owner)
  for (const p of realm.players || []) if (p.uuid) nombres.set(p.uuid.replace(/-/g, '').toLowerCase(), p.name)

  // Realms responde 503 "Retry again later" mientras prepara la copia: esperamos como hace el juego
  let dl
  for (let intento = 1; ; intento++) {
    try {
      dl = await api.getRealmWorldDownload(realm.id, realm.activeSlot)
      break
    } catch (e) {
      if (!/\b(503|429|502|504)\b/.test(e.message) || intento >= 60) throw e
      if (intento === 1) log('Realms está preparando la copia, esperando…')
      await new Promise((r) => setTimeout(r, 10000))
    }
  }
  // La descarga es grande y a veces se corta: la guardamos en disco y reintentamos desde cero
  const archivo = path.join(CACHE, 'descarga.tar.gz')
  for (let intento = 1; ; intento++) {
    try {
      log(intento === 1 ? 'Descargando mundo…' : `Descargando mundo (intento ${intento})…`)
      const r = await fetch(dl.downloadUrl)
      if (!r.ok) throw new Error(`No se pudo descargar el mundo: ${r.status}`)
      await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(archivo))
      const esperado = r.headers.get('content-encoding') ? 0 : Number(r.headers.get('content-length')) || 0
      const real = fs.statSync(archivo).size
      if (esperado && real !== esperado) throw new Error(`Descarga incompleta: ${real} de ${esperado} bytes`)
      log(`Mundo descargado: ${Math.round(real / 1048576)} MB`)
      break
    } catch (e) {
      if (intento >= 4) throw e
      log(`Descarga cortada (${e.cause?.message || e.message}), reintento en 10 s`)
      await new Promise((resolve) => setTimeout(resolve, 10000))
      // Enlace nuevo por si el anterior ha caducado; si Realms no lo da, seguimos con el que hay
      try { dl = await api.getRealmWorldDownload(realm.id, realm.activeSlot) } catch {}
    }
  }
  return { archivo, nombres }
}

// ---------- Sacar solo lo que hace falta del .tar.gz ----------
async function extraer (archivo) {
  const files = new Map()
  const interesa = (p) => /(^|\/)advancements\/[^/]+\.json$/i.test(p) || /(^|\/)datapacks\//.test(p)
  await tar.t({
    file: archivo,
    filter: (p) => interesa(p),
    onReadEntry: (entry) => {
      if (entry.type !== 'File') return entry.resume()
      const trozos = []
      entry.on('data', (c) => trozos.push(c))
      entry.on('end', () => files.set(entry.path, Buffer.concat(trozos)))
    }
  })
  if (!process.env.MUNDO_LOCAL) fs.rmSync(archivo, { force: true }) // que no acabe en la caché
  return files
}

async function nombreMojang (uuid) {
  try {
    const j = await getJSON(`https://sessionserver.mojang.com/session/minecraft/profile/${uuid}`)
    return j.name
  } catch { return null }
}

// ---------- Principal ----------
const { archivo, nombres } = await descargarMundo()
const files = await extraer(archivo)
const progreso = progresoDesdeArchivos(files)
log(`Jugadores con logros: ${progreso.size}`)
if (!progreso.size) throw new Error('No he encontrado archivos de logros en el mundo')

const van = await vanilla(process.env.MC_VERSION)
const defs = definicionesDesdeArchivos(new Map(Object.entries(van.archivos).map(([k, v]) => [k, Buffer.from(v)])))
const delDatapack = definicionesDesdeArchivos(files)
for (const [k, v] of delDatapack) defs.set(k, v) // el datapack manda
log(`Logros definidos: ${defs.size} (${delDatapack.size} de datapacks)`)

for (const uuid of progreso.keys()) {
  if (!nombres.has(uuid)) { const n = await nombreMojang(uuid); if (n) nombres.set(uuid, n) }
}

const rutaJSON = path.join(DOCS, 'datos.json')
const anterior = fs.existsSync(rutaJSON) ? JSON.parse(fs.readFileSync(rutaJSON, 'utf8')) : null
// Traducciones extra (p. ej. el Language Pack de BACAP): traducciones/*.json
const lang = { ...van.lang }
const dirTrad = path.join(RAIZ, 'traducciones')
if (fs.existsSync(dirTrad)) {
  for (const f of fs.readdirSync(dirTrad).filter((x) => x.endsWith('.json')).sort()) {
    Object.assign(lang, JSON.parse(fs.readFileSync(path.join(dirTrad, f), 'utf8')))
    log(`Traducción cargada: ${f}`)
  }
}
const datos = montarDatos({ defs, lang, progreso, nombres, anterior })
log(`Logros visibles: ${datos.total}`)
for (const j of datos.jugadores) log(`  ${j.nombre}: ${Object.keys(j.hechos).length}`)

// Iconos de los logros a partir de las texturas del juego
const dirIconos = path.join(DOCS, 'iconos')
fs.mkdirSync(dirIconos, { recursive: true })
const tex = van.texturas || {}
const candidatos = (n) => {
  const base = n.replace(/^minecraft:/, '')
  const sinSufijo = base.replace(/_(block|wall|slab|stairs)$/, '')
  return [
    `item/${base}`, `block/${base}`, `item/${base}_00`, `block/${base}_front`, `block/${base}_side`,
    `block/${base}_top`, `block/${sinSufijo}`, `block/${base}s`, `block/${base}_planks`,
    base.endsWith('_spawn_egg') ? 'item/egg' : '', base.includes('potion') ? 'item/potion' : ''
  ].filter(Boolean)
}
let nuevosIconos = 0
for (const l of Object.values(datos.logros)) {
  if (!l.i) continue
  const destino = path.join(dirIconos, `${l.i}.png`)
  if (fs.existsSync(destino)) continue
  const t = candidatos(l.i).find((c) => tex[c])
  if (!t) { delete l.i; continue }
  fs.writeFileSync(destino, Buffer.from(tex[t], 'base64'))
  nuevosIconos++
}
for (const l of Object.values(datos.logros)) if (l.i && !fs.existsSync(path.join(dirIconos, `${l.i}.png`))) delete l.i
if (nuevosIconos) log(`Iconos nuevos: ${nuevosIconos}`)

const cambia = hayCambios(anterior, datos) || nuevosIconos > 0
if (cambia) {
  fs.mkdirSync(DOCS, { recursive: true })
  fs.writeFileSync(rutaJSON, JSON.stringify(datos))
  fs.writeFileSync(path.join(DOCS, 'datos.js'), `window.DATOS = ${JSON.stringify(datos)};\n`)
  log('Datos actualizados.')
} else log('Sin cambios.')
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `cambios=${cambia}\n`)
