import { useEffect, useRef, useState } from 'react'
import { divIcon, DomEvent, featureGroup, map, marker, polygon, tileLayer } from 'leaflet'
import type { Map as LeafletMap, Polygon } from 'leaflet'
import { LocateFixed, Minus, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SECTORS, number, pendingColor } from '@/lib/data'
import { MAP_CENTER, toLatLng, type SectorMapProps } from './map-sectors'
import 'leaflet/dist/leaflet.css'

export default function StreetMap({ sectors, selected, onSelect, municipal }: SectorMapProps) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<LeafletMap | null>(null)
  const fitSectors = useRef<(() => void) | null>(null)
  const layers = useRef<{ shape: Polygon; label: HTMLButtonElement }[]>([])
  const [tileError, setTileError] = useState(false)

  useEffect(() => {
    if (!container.current) return
    const view = map(container.current, {
      zoomControl: false,
      scrollWheelZoom: false,
      minZoom: 11,
      maxZoom: 19,
      zoomSnap: 0.25,
    })
    mapRef.current = view
    const tiles = tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
    })
    let loadedTile = false
    tiles.on('loading', () => { loadedTile = false })
    tiles.on('tileload', () => { loadedTile = true })
    tiles.on('load', () => setTileError(!loadedTile))
    tiles.addTo(view)
    view.attributionControl.setPrefix(false)

    const shapes = featureGroup().addTo(view)
    layers.current = (municipal ? [] : SECTORS).map(sector => {
      const shape = polygon(sector.points.map(toLatLng), { className: 'street-sector' }).addTo(shapes)
      shape.on('click', () => onSelect(sector.id))

      const location = toLatLng(sector.label)
      const label = document.createElement('button')
      label.type = 'button'
      label.className = 'street-sector-label'
      label.textContent = sector.name
      label.addEventListener('click', () => onSelect(sector.id))
      label.addEventListener('focus', () => view.panInside(location, { padding: [40, 28] }))
      DomEvent.disableClickPropagation(label)
      marker(location, {
        icon: divIcon({ html: label, className: 'street-sector-marker', iconSize: [0, 0] }),
        interactive: false,
        keyboard: false,
      }).addTo(view)
      return { shape, label }
    })

    const bounds = shapes.getBounds()
    fitSectors.current = () => {
      if (bounds.isValid()) view.fitBounds(bounds, { padding: [36, 27], maxZoom: 15, animate: false })
      else view.setView(MAP_CENTER, 13.5, { animate: false })
    }
    fitSectors.current()

    const resize = new ResizeObserver(() => view.invalidateSize({ debounceMoveend: true }))
    resize.observe(container.current)
    return () => {
      resize.disconnect()
      tiles.off()
      view.remove()
      layers.current = []
      mapRef.current = null
      fitSectors.current = null
    }
  }, [onSelect, municipal])

  useEffect(() => {
    layers.current.forEach(({ shape, label }, index) => {
      const sector = sectors.find(summary => summary.id === SECTORS[index].id)!
      const isSelected = selected === sector.id
      const fillColor = pendingColor(sector.pending)
      shape.setStyle({
        fillColor,
        fillOpacity: isSelected ? 0.64 : selected === 'todos' ? 0.48 : 0.16,
        color: isSelected ? '#125b68' : '#816d49',
        weight: isSelected ? 3 : 1.5,
      })
      if (isSelected) shape.bringToFront()
      label.style.setProperty('--sector-color', fillColor)
      label.setAttribute('aria-label', `Seleccionar sector ${sector.name}, ${number(sector.pending)} pendientes`)
      label.setAttribute('aria-pressed', String(isSelected))
    })
  }, [sectors, selected, onSelect, municipal])

  return <>
    <div ref={container} className="map-surface" role="region" aria-label={municipal ? 'Mapa de calles de San Joaquín' : 'Mapa de calles de San Joaquín con sectores ilustrativos'} />
    <div className="map-controls" role="group" aria-label="Controles del mapa">
      <Button variant="outline" size="icon" aria-label="Acercar mapa" onClick={() => mapRef.current?.zoomIn()}><Plus /></Button>
      <Button variant="outline" size="icon" aria-label="Alejar mapa" onClick={() => mapRef.current?.zoomOut()}><Minus /></Button>
      <Button variant="outline" size="icon" aria-label="Centrar mapa" onClick={() => fitSectors.current?.()}><LocateFixed /></Button>
    </div>
    {tileError && <p role="status" className="map-status">No se pudieron cargar las calles. Aún puedes usar los filtros.</p>}
  </>
}
