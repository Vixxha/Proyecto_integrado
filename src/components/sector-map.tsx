import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { publicConfig } from '@/config/public'
import { importLibrary, setOptions } from '@googlemaps/js-api-loader'
import { Layers3, MapPin, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SECTORS, number, pendingColor } from '@/lib/data'
import { MAP_CENTER, toLatLng, type SectorMapProps } from './map-sectors'

const StreetMap = lazy(() => import('./street-map'))

function GoogleMap({ sectors, selected, onSelect, onError, municipal }: SectorMapProps & { onError: () => void }) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<google.maps.Map | null>(null)
  const polygons = useRef<google.maps.Polygon[]>([])
  const selectRef = useRef(onSelect)
  selectRef.current = onSelect
  useEffect(() => {
    let active = true
    const timeout = window.setTimeout(() => { if (active && !mapRef.current) onError() }, 12000)
    const previousAuthFailure = (window as Window & { gm_authFailure?: () => void }).gm_authFailure
    const authFailure = () => { if (active) onError() }
    ;(window as Window & { gm_authFailure?: () => void }).gm_authFailure = authFailure
    setOptions({ key: publicConfig.googleMapsApiKey, v: 'weekly', language: 'es', region: 'CL' })
    importLibrary('maps').then(library => {
      if (!active || !container.current) return
      const { Map, Polygon } = library as google.maps.MapsLibrary
      const map = new Map(container.current, { center: MAP_CENTER, zoom: 12, mapTypeControl: false, streetViewControl: false, fullscreenControl: false, gestureHandling: 'cooperative', styles: [{ featureType: 'poi', stylers: [{ visibility: 'off' }] }] })
      mapRef.current = map
      const bounds = new google.maps.LatLngBounds()
      polygons.current = (municipal ? [] : SECTORS).map(sector => {
        sector.points.forEach(p => bounds.extend(toLatLng(p)))
        const polygon = new Polygon({ map, paths: sector.points.map(toLatLng), strokeColor: '#ffffff', strokeWeight: 2, fillOpacity: 0.64, fillColor: '#e7bc66' })
        polygon.addListener('click', () => selectRef.current(sector.id))
        return polygon
      })
      if (!bounds.isEmpty()) map.fitBounds(bounds, 24)
      window.clearTimeout(timeout)
      // Trigger styling from the most recent props after asynchronous loading.
      setReady(true)
    }).catch(() => { if (active) onError() })
    return () => {
      active = false
      window.clearTimeout(timeout)
      polygons.current.forEach(p => { google.maps.event.clearInstanceListeners(p); p.setMap(null) })
      polygons.current = []
      mapRef.current = null
      if ((window as Window & { gm_authFailure?: () => void }).gm_authFailure === authFailure) (window as Window & { gm_authFailure?: () => void }).gm_authFailure = previousAuthFailure
    }
  }, [onError, municipal])
  const [ready, setReady] = useState(false)
  useEffect(() => {
    polygons.current.forEach((polygon, index) => {
      const sector = sectors.find(s => s.id === SECTORS[index].id)!
      polygon.setOptions({ fillColor: pendingColor(sector.pending), fillOpacity: selected === 'todos' || selected === sector.id ? 0.7 : 0.18, strokeColor: selected === sector.id ? '#125b68' : '#ffffff', strokeWeight: selected === sector.id ? 4 : 2 })
    })
  }, [sectors, selected, ready])
  return <div ref={container} className="map-surface" role="region" aria-label={municipal ? 'Mapa de Google de San Joaquín' : 'Mapa de Google de San Joaquín con sectores ilustrativos'} />
}

export function SectorMap(props: SectorMapProps) {
  const [googleFailed, setGoogleFailed] = useState(false)
  const errorRef = useRef(() => setGoogleFailed(true))
  const useGoogle = Boolean(publicConfig.googleMapsApiKey) && !googleFailed
  const selected = props.sectors.find(s => s.id === props.selected)
  return <>
    <div className="map-space">
      {useGoogle ? <GoogleMap {...props} onError={errorRef.current} /> : (
        <Suspense fallback={<p className="map-status" role="status">Cargando mapa…</p>}>
          <StreetMap {...props} />
        </Suspense>
      )}
    </div>
    {props.municipal && <div className="flex flex-wrap gap-2 px-4 pt-3" role="group" aria-label="Territorios municipales">
      {props.sectors.map(item => <Button key={item.id} size="sm" variant={props.selected === item.id ? 'default' : 'outline'} aria-pressed={props.selected === item.id} onClick={() => props.onSelect(item.id)}>{item.name}</Button>)}
    </div>}
    {selected && <div className="map-detail" data-testid="map-detail">
      <div className="flex items-center justify-between gap-6">
        <span className="flex items-center gap-1.5 text-xs font-semibold"><MapPin size={13} />{props.municipal ? selected.name : `Sector ${selected.name}`}</span>
        <Button variant="ghost" size="icon" className="size-6" aria-label="Quitar filtro de sector" onClick={() => props.onSelect('todos')}><X /></Button>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-5">
        {([['Asignados', selected.assigned], ['Entregados', selected.delivered], ['Pendientes', selected.pending]] as const).map(([label, value]) => (
          <div key={label}><span className="block text-[10px] text-muted-foreground">{label}</span><strong className="text-sm">{number(value)}</strong></div>
        ))}
      </div>
    </div>}
    <div className="map-legend"><span className="legend-title">Regalos pendientes</span><div className="flex flex-wrap items-center gap-x-4 gap-y-2">{[['#f7e6bc', '0–399'], ['#e7bc66', '400–599'], ['#c28528', '600 o más']].map(([color, label]) => <span key={label} className="flex items-center gap-1.5"><i style={{ background: color }} />{label}</span>)}</div></div>
    <div className="map-note"><Layers3 size={13} aria-hidden="true" /><span>{props.municipal ? 'Selecciona un territorio para consultar sus indicadores.' : 'Límites de sectores y datos ilustrativos.'}</span></div>
    {useGoogle && !props.municipal && <div className="sr-only focus-within:not-sr-only" role="group" aria-label="Sectores del mapa">
      {props.sectors.map(sector => <Button key={sector.id} variant="outline" size="sm" aria-pressed={props.selected === sector.id} onClick={() => props.onSelect(sector.id)}>{sector.name}</Button>)}
    </div>}
    {googleFailed && <p role="status" className="px-6 pb-3 text-xs text-muted-foreground">Google Maps no está disponible. Mostrando OpenStreetMap.</p>}
  </>
}
