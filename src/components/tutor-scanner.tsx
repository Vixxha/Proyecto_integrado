import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Camera, ImagePlus, SwitchCamera, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { extractTutorRun } from '@/lib/identity'

type CameraFacing = 'environment' | 'user'
const framing = 'Coloca el código dentro del recuadro y mantén el carnet quieto, sin reflejos.'
const noRun = 'Leí el código, pero el RUN no está en un formato que pueda reconocer.'

async function createReader() {
  const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
    import('@zxing/browser'), import('@zxing/library'),
  ])
  const hints = new Map<number, unknown>([
    [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE, BarcodeFormat.PDF_417]],
    [DecodeHintType.TRY_HARDER, true],
  ])
  return new BrowserMultiFormatReader(hints)
}

function cameraError(error: unknown) {
  const name = error instanceof Error ? error.name : ''
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'La cámara está bloqueada. Permite su acceso en este sitio o elige una foto.'
    case 'NotFoundError':
      return 'No encontré una cámara disponible. Puedes elegir una foto del código.'
    case 'NotReadableError':
    case 'AbortError':
      return 'No pude iniciar la cámara. Cierra otras apps que la usen o elige una foto.'
    default:
      return 'No pude mostrar la cámara. Cambia de cámara o elige una foto.'
  }
}

function CameraPreview({ facing, onRead }: { facing: CameraFacing; onRead: (run: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [status, setStatus] = useState('Solicitando acceso a la cámara…')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    let stream: MediaStream | undefined
    let stop: (() => void) | undefined
    async function start() {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setFailed(true)
        setStatus('Este enlace no permite abrir la cámara. Usa el sitio con HTTPS o elige una foto.')
        return
      }
      const reader = await createReader()
      if (!active) return
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
      })
      if (!active || !video.current) { stream.getTracks().forEach(track => track.stop()); return }
      const controls = await reader.decodeFromStream(stream, video.current, (result, _error, currentControls) => {
        if (!active || !result) return
        const run = extractTutorRun(result.getText())
        if (run) {
          currentControls.stop()
          onRead(run)
        } else {
          setStatus(noRun)
        }
      })
      stop = () => controls.stop()
      if (!active) {
        stop()
        return
      }
      setStatus(current => current === noRun ? current : framing)
    }
    void start().catch(error => {
      stream?.getTracks().forEach(track => track.stop())
      if (active) {
        setFailed(true)
        setStatus(cameraError(error))
      }
    })
    return () => {
      active = false
      stop?.()
      stream?.getTracks().forEach(track => track.stop())
    }
  }, [facing, onRead])

  return <div className="grid gap-2">
    {!failed && <div className="tutor-camera-frame">
      <video ref={video} autoPlay muted playsInline className="h-full w-full object-contain" aria-label="Vista previa de la cámara" />
      <span className="tutor-camera-guide" aria-hidden="true" />
    </div>}
    <p role="status" className="text-sm text-muted-foreground">{status}</p>
  </div>
}

export function TutorScanner({ onRead, startOpen = false }: { onRead: (run: string) => void; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen)
  const [facing, setFacing] = useState<CameraFacing>('environment')
  const [photoStatus, setPhotoStatus] = useState('')
  const [readingPhoto, setReadingPhoto] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const photoVersion = useRef(0)
  const readRef = useRef(onRead)
  readRef.current = onRead
  const complete = useRef((run: string) => {
    readRef.current(run)
    setOpen(false)
  })
  useEffect(() => () => { ++photoVersion.current }, [])

  async function readPhoto(event: ChangeEvent<HTMLInputElement>) {
    const photo = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!photo) return
    const version = ++photoVersion.current
    const image = URL.createObjectURL(photo)
    setOpen(false)
    setReadingPhoto(true)
    setPhotoStatus('Leyendo la foto…')
    try {
      const reader = await createReader()
      const result = await reader.decodeFromImageUrl(image)
      if (version !== photoVersion.current) return
      const run = extractTutorRun(result.getText())
      setPhotoStatus(run ? '' : noRun)
      if (run) complete.current(run)
    } catch {
      if (version === photoVersion.current) setPhotoStatus('No pude leer el código en la foto. Prueba con una imagen nítida y bien iluminada.')
    } finally {
      URL.revokeObjectURL(image)
      if (version === photoVersion.current) setReadingPhoto(false)
    }
  }

  return <div className="grid gap-3">
    {open && <CameraPreview key={facing} facing={facing} onRead={complete.current} />}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" onClick={() => { setPhotoStatus(''); setOpen(!open) }} disabled={readingPhoto}>
        {open ? <X /> : <Camera />}{open ? 'Cerrar cámara' : 'Escanear cédula del tutor'}
      </Button>
      {open && <Button type="button" variant="outline" onClick={() => setFacing(facing === 'environment' ? 'user' : 'environment')}>
        <SwitchCamera />Cambiar cámara
      </Button>}
      <Button type="button" variant="outline" onClick={() => fileInput.current?.click()} disabled={readingPhoto}>
        <ImagePlus />Elegir foto
      </Button>
      <input ref={fileInput} type="file" accept="image/*" className="hidden" aria-label="Foto del código de la cédula" onChange={readPhoto} />
    </div>
    {photoStatus && <p role="status" className="text-sm text-muted-foreground">{photoStatus}</p>}
  </div>
}

export function IdentityScanDialog({ person = 'tutor', onRead }: {
  person?: 'beneficiary' | 'tutor'
  onRead?: (run: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [run, setRun] = useState('')
  const title = person === 'beneficiary' ? 'Escanear cédula del beneficiario' : 'Escanear cédula del tutor'
  return <Dialog open={open} onOpenChange={value => { setOpen(value); if (!value) setRun('') }}>
    <DialogTrigger asChild>
      <Button type="button" variant="outline" className={onRead ? 'h-11' : 'export-button tutor-scan-trigger'}>
        <Camera />{onRead ? title : 'Escanear cédula'}
      </Button>
    </DialogTrigger>
    <DialogContent className="w-[calc(100%_-_1rem)] max-w-4xl max-h-[calc(100dvh_-_1rem)] overflow-y-auto p-4 sm:p-6">
      <DialogTitle className="text-lg font-semibold">{title}</DialogTitle>
      <DialogDescription>{onRead
        ? 'Apunta al QR o PDF417 del reverso para completar el RUN en el formulario.'
        : 'Apunta al QR o PDF417 del reverso. El RUN se muestra aquí para que puedas revisarlo.'}</DialogDescription>
      <div className="operation-form !mt-4">
        <TutorScanner onRead={value => {
          if (onRead) {
            onRead(value)
            setOpen(false)
          } else {
            setRun(value)
          }
        }} startOpen />
        {!onRead && <label>RUN leído<Input value={run} readOnly autoComplete="off" /></label>}
      </div>
    </DialogContent>
  </Dialog>
}
