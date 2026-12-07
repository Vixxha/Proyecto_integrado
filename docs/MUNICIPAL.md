# Operación municipal de San Joaquín

El flujo municipal usa los siete territorios numerados del Plan Regulador Comunal. El mapa permite seleccionar esos territorios mediante botones y conserva una base de calles. Los polígonos oficiales requieren una capa georreferenciada aprobada por el municipio. [División territorial, ilustración 7](https://eae.mma.gob.cl/storage/documents/02_IA_PRC_San_Joaquin-ZAPP_%281%29.pdf.pdf#page=15)

## Activación en Supabase

1. Comparar el esquema publicado y el inventario de migraciones con `supabase/schemas`. Revisar las tablas municipales previas y determinar qué datos identificados deben vincularse a cada territorio. Conservar sus identificadores y la procedencia de los registros.
2. Validar en una rama de desarrollo las migraciones 003 a 006, en ese orden. El cambio aprovecha el esquema `navidad_*` y agrega columnas, catálogos y políticas. Aplicar las migraciones antes de publicar el cliente municipal. El archivo `seed.sql` se usa exclusivamente para pruebas locales.
3. Confirmar el titular del perfil inicial `SUPER_ADMIN` y aprovisionarlo desde una sesión administrativa autorizada. El cambio conserva los permisos históricos de `admin`, `operator` y `viewer`, sin concederles facultades de alta de cuentas.
4. Desplegar la Edge Function `municipal-accounts` en el mismo proyecto. Usa el JWT de Supabase Auth para comprobar al solicitante. Las credenciales administrativas residen en la función.
5. Desactivar **Allow new users to sign up** en Auth del proyecto hospedado. La configuración CLI incluye esa opción para el entorno local. Verificar después que se rechace el alta pública y que un usuario autorizado y previamente vinculado pueda usar el inicio de sesión configurado. [Configuración de Supabase Auth](https://supabase.com/docs/guides/auth/general-configuration)
6. Verificar desde dos navegadores Realtime, el cambio de contraseña y el aislamiento por territorio. El cliente también reconcilia los indicadores cada minuto mientras la pestaña está visible.

## Comportamiento

- **Administración**. `SUPER_ADMIN` puede crear los perfiles municipales. `SUPERVISOR_MUNI` puede crear representantes. `REPRESENTANTE_JJVV` tiene alcance de un territorio y puede registrar inscripciones y entregas. Los permisos se mantienen en un catálogo SQL. El servidor vincula los permisos al usuario autenticado en cada operación.
- **Contraseña temporal**. Las cuentas nuevas quedan bloqueadas para datos municipales hasta activar una contraseña propia. La activación revoca las sesiones previas y exige ingresar otra vez.
- **Identidad**. La cámara lee el QR o PDF417 de la cédula del apoderado y completa su RUT. El documento del niño se ingresa por separado como RUT o RUN, IPE o número de documento provisorio. Las coincidencias entre un identificador provisorio y un RUN posterior requieren conciliación de identidad. La app valida el dígito verificador del RUN y ofrece ingreso manual para códigos opacos. [Información del IPE](https://www.chileatiende.gob.cl/fichas/49443/)
- **Observaciones**. Si el RUT del apoderado o el documento del niño ya figura en otro territorio de la misma campaña, se pide una justificación y el registro queda `OBSERVADO`, incluso si se trata de otro niño del mismo apoderado. En un mismo territorio, el apoderado puede inscribir a distintos niños. La inscripción principal mantiene la condición de única asignable y las observaciones quedan fuera del conteo de inscritos.
- **Retiro subsidiario**. Requiere que la inscripción declare tutor sin RUN, que el representante pertenezca al territorio y que quede una justificación. La entrega y su auditoría se registran juntas.
- **Reportes**. El Excel para Contraloría incluye resumen, semanas, tramos de edad, compras y auditoría paginada. El reporte registra el UUID del usuario y fecha y hora UTC, con alcance según el rol. El formato institucional debe confirmarse antes de su uso externo.
- **Estadísticas**. La edad se calcula al 31 de diciembre de cada campaña. Se muestran los tramos 0–3, 4–7 y 8–10, con un total separado para otras edades. La proyección usa el promedio redondeado hacia arriba de hasta tres campañas cerradas con inscripciones, y requiere al menos dos. El histórico anterior requiere conciliación territorial antes de incorporarse a la serie municipal.

## Verificación

- `supabase/tests/access.sql` comprueba la instalación anterior a 003. Sobre la versión 006, ejecutar `supabase/tests/queries.sql` y `supabase/tests/municipal.sql` en una base de desarrollo. Las cuentas y transacciones de prueba se revierten.
- Playwright cubre acceso, cambio de contraseña, observaciones, retiro subsidiario, territorios y descarga del Excel con servicios aislados. Probar adicionalmente con credenciales y cédulas autorizadas en una rama de desarrollo.
- En PostgreSQL local con 14.000 inscripciones y 10.000 asignaciones de prueba, las medianas de cinco consultas después del calentamiento fueron 86 ms para el resumen municipal y 6 ms para una página de 15 registros. Se midió la ejecución local, incluida la lectura del resultado. El rendimiento en Supabase requiere una medición propia.
- Este repositorio conecta el dashboard con PostgreSQL. Para verificar persistencia NoSQL hace falta identificar la integración que utiliza el proyecto.
