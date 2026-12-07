import type { SectorFilter, SectorSummary } from '@/lib/data'

export interface SectorMapProps {
  sectors: SectorSummary[]
  selected: SectorFilter
  onSelect: (id: SectorFilter) => void
  municipal?: boolean
}

export const MAP_CENTER = { lat: -33.491, lng: -70.628 }

export const toLatLng = ([x, y]: number[]) => ({
  lat: MAP_CENTER.lat - (y - 235) * 0.0001,
  lng: MAP_CENTER.lng + (x - 450) * 0.00005,
})
