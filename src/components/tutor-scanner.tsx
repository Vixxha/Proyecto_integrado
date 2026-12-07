import { useEffect, useRef, useState } from 'react'
import { Camera, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { extractTutorRun } from '@/lib/identity'

function CameraPreview({ onRead }: { onRead: (run: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [status, setStatus] = useState('Solicitando acceso a la cámara…')
  useEffect(() => {
    let active = true
    let stream: MediaStream | undefined
    let stop: (() => void) | undefined
    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('camera unavailable')
      const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
        import('@zxing/browser'), import('@zxing/library'),
      ])
      if (!active) return
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } })
      if (!active || !video.current) { stream.getTracks().forEach(track => track.stop()); return }
      const reader = new BrowserMultiFormatReader(new Map([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE, BarcodeFormat.PDF_417]]]))
      setStatus('Encuadra el código QR o PDF417 de la cédula.')
      const controls = await reader.decodeFromStream(stream, video.current, result => {
        if (!active || !result) return
        const run = extractTutorRun(result.getText())
        if (run) onRead(run)
        else setStatus('El código no contiene un RUN legible. Puedes ingresarlo manualmente.')
      })
      stop = () => controls.stop()
      if (!active) stop()
    }
    void start().catch(() => {
      stream?.getTracks().forEach(track => track.stop())
      if (active) setStatus('La cámara no está disponible. Puedes ingresar el RUN manualmente.')
    })
    return () => {
      active = false
      stop?.()
      stream?.getTracks().forEach(track => track.stop())
    }
  }, [onRead])

  return <div className="grid gap-2">
    <video ref={video} muted playsInline className="max-h-48 w-full rounded-md bg-slate-900 object-contain" aria-label="Vista previa de la cámara" />
    <p role="status" className="text-xs text-muted-foreground">{status}</p>
  </div>
}

export function TutorScanner({ onRead, startOpen = false }: { onRead: (run: string) => void; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen)
  const readRef = useRef(onRead)
  readRef.current = onRead
  const complete = useRef((run: string) => {
    readRef.current(run)
    setOpen(false)
  })
  return <div className="grid gap-2">
    <Button type="button" variant="outline" size="sm" onClick={() => setOpen(!open)}>
      {open ? <X /> : <Camera />}{open ? 'Cerrar cámara' : 'Escanear cédula del tutor'}
    </Button>
    {open && <CameraPreview onRead={complete.current} />}
  </div>
}

export function TutorScanDialog() {
  const [run, setRun] = useState('')
  return <Dialog onOpenChange={open => { if (!open) setRun('') }}>
    <DialogTrigger asChild>
      <Button variant="outline" className="export-button tutor-scan-trigger"><Camera />Escanear cédula</Button>
    </DialogTrigger>
    <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
      <DialogTitle className="text-lg font-semibold">Escanear cédula del tutor</DialogTitle>
      <DialogDescription>Apunta al QR o PDF417 del reverso. El RUN se muestra aquí para que puedas revisarlo.</DialogDescription>
      <div className="operation-form">
        <TutorScanner onRead={setRun} startOpen />
        <label>RUN leído<Input value={run} readOnly autoComplete="off" /></label>
      </div>
    </DialogContent>
  </Dialog>
}
