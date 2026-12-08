# Guardado del apoderado y duplicados · 8 de diciembre de 2026

## Problema y cambio

El formulario anterior enviaba la inscripción por `navidad_register_child`, que no tenía argumentos para el RUN del apoderado. Por eso el cliente bloqueaba cualquier intento que completara ese campo con el mensaje «falta activar la actualización de Supabase».

El flujo de sectores históricos ahora llama `navidad_register_child_with_guardian`, incluyendo `p_tutor_run` normalizado, `p_tutor_without_run` y, solo para identidades ficticias, `p_tutor_demo_code`. La función crea al niño y la inscripción en la misma transacción, sin asignar regalos. No reintenta la función antigua si falta la actualización: hacerlo perdería el dato del apoderado. La pantalla municipal conserva `navidad_register_beneficiary` y su tratamiento de registros observados.

Los hermanos pueden compartir apoderado y domicilio en el mismo sector. Un apoderado registrado en otro sector de la campaña requiere revisión municipal; no se crea automáticamente otra inscripción. La clave primaria `(campaign_id, child_id)` conserva la unicidad por niño y campaña. Un índice de identidad normalizada impide que un RUN del niño con diferentes separadores cree otra identidad. Si existen identidades antiguas equivalentes, la creación del índice se detiene para conciliarlas sin borrar ni fusionar personas.

## Aplicación en Supabase

**Pendiente de ejecutar remotamente.** En esta sesión no hay herramientas administrativas de Supabase ni credenciales de base de datos; el panel en Edge solicita inicio de sesión. El estado histórico de `supabase/project.json` no acredita que este cambio esté aplicado.

1. Recuperar la conexión administrativa al proyecto `Municipalidad-jugetes`, referencia `ovnvoodmxuygkxgczeka`. Comparar tablas, políticas y funciones antes de ejecutar SQL.
2. Validar en desarrollo `supabase/schemas/007_legacy_guardian_registration.sql`. Puede aplicarse sobre la instalación histórica 001 + 002 sin activar los roles y territorios municipales 003–006. No ejecutar de nuevo 001, 002 ni el seed completo sobre las tablas existentes.
3. El archivo 007 es un cambio declarativo y un script de actualización transaccional preparado; todavía no se ha generado ni aplicado una migración versionada con CLI/MCP. Generar y revisar esa migración contra la instalación seleccionada antes del despliegue controlado. La sentencia `NOTIFY` solicita recargar la caché de PostgREST.
4. Ejecutar `supabase/tests/guardian_registration.sql` sobre una base de desarrollo con 001 + 002 + 007. Usa cuentas temporales y revierte todos los cambios. Para la instalación municipal completa, conservar las pruebas `municipal.sql` y probar el RPC municipal.
5. Comprobar RLS y asesores, ejecutar la prueba de concurrencia real descrita abajo y publicar el frontend después de la actualización de la base.
6. Entrar con un operador, guardar una inscripción y consultar `tutor_run` en Supabase. Recargar la página y comprobar la persistencia. Repetir el identificador en la misma campaña y confirmar que sigue habiendo una inscripción y el mismo número de regalos.

La función nueva usa `SECURITY INVOKER`: exige un operador o administrador histórico autenticado y conserva las políticas de las tablas. No concede escritura adicional sobre tablas, no modifica usuarios y no admite usuarios anónimos. Con la instalación municipal completa, los permisos directos de inserción siguen revocados y este RPC histórico no sustituye al municipal.

La restricción nueva del RUN del apoderado se añade `NOT VALID`: se aplica a las escrituras nuevas sin suponer que todos los datos antiguos ya fueron conciliados. Revisar los registros históricos y validar la restricción después de esa conciliación.

## Códigos de demostración solicitados

El usuario confirmó que ambos códigos se usarán tanto para el niño como para el apoderado. No hay ejemplos ni pistas visibles en los componentes de la página. Ambos son inválidos como RUN: para el niño se conservan como códigos opacos y para el apoderado se guardan en `tutor_demo_code`, separado de `tutor_run`. El validador de RUN y el escáner siguen rechazándolos como identidades verificadas.

El cliente admite esos dos códigos en el campo del apoderado únicamente en el formulario histórico de demostración. El servidor restringe su guardado a campañas, sectores y niños con `is_demo = true`, incluso ante inserciones directas mediante la API. No se aceptan en el formulario municipal de territorios oficiales. La restricción no depende de una bandera que pueda cambiar el navegador.

| Escenario | Código ficticio | Preparación |
| --- | --- | --- |
| Nuevo niño y apoderado | `12345678-9` | Dejar al niño sin inscripción previa e ingresarlo manualmente en ambos campos. |
| Niño ya inscrito | `123456789-0` | Preparar una inscripción ficticia y volver a intentar el mismo código del niño, desde cualquier sector. |
| Apoderado en otro sector | `123456789-0` | Con el fixture en Centro, intentar inscribir otro niño desde Norte con ese código de apoderado. Debe pedir revisión y no crear la inscripción. |

`supabase/demo/guardian-fixtures.sql` prepara de forma opcional los escenarios de duplicado de niño y apoderado, únicamente en la campaña y sector marcados como demo. No se ha ejecutado en la base remota. No modifica inscripciones existentes ni añade regalos. Repetir al apoderado dentro de Centro con otro niño sigue permitido para poder inscribir hermanos. Los datos de prueba pueden aparecer como registros al consultarlos; no se muestran como ejemplos o instrucciones en la página.

## Evidencia y resultados

| Comprobación | Resultado esperado | Resultado obtenido |
| --- | --- | --- |
| Pruebas unitarias (`npm.cmd test`) | Normalización, guardado local, códigos ficticios separados, hermanos y duplicados correctos | 22 pruebas aprobadas. |
| Datos (`npm.cmd run test:data`) | Totales y flujo consistentes | 88 verificaciones de datos y 21 de flujo aprobadas. |
| Navegador en escritorio y móvil | RUN enviado al RPC, códigos ficticios en ambos campos, hermanos, persistencia al recargar, duplicados, error sin actualización y flujo municipal | 32 pruebas aprobadas con Edge y backend aislado. |
| Compilación (`npm.cmd run build`) | TypeScript y Vite correctos | Aprobada; advertencia de paquetes grandes. |
| SQL y RLS reales | Persistencia y permisos comprobados con rollback | Script preparado; ejecución pendiente de conexión administrativa. |
| Duplicados simultáneos reales | Una aceptación, otro rechazo, una inscripción y ningún regalo adicional | Pendiente: las pruebas de navegador simulan el backend y no certifican bloqueos de PostgreSQL. |

Evidencia reproducible: `src/lib/operations.test.ts`, `tests/e2e/guardian-registration.spec.ts`, `tests/e2e/operations.spec.ts`, `tests/e2e/municipal.spec.ts` y `supabase/tests/guardian_registration.sql`. Las pruebas de navegador ejecutadas usan sesiones y datos ficticios; la persistencia comprobada al recargar pertenece al backend aislado, no a Supabase remoto.

Para verificar concurrencia, enviar desde dos sesiones de operador al mismo tiempo el mismo código único de prueba, campaña y sector por el RPC nuevo. Esperar una respuesta correcta y un error de duplicado. Contar en SQL una sola inscripción y comparar los regalos antes y después. Repetir con dos niños diferentes del mismo apoderado y sector: deben aceptarse ambos. Repetir con el mismo apoderado en dos sectores distintos: solo la primera inscripción debe aceptarse. Los bloqueos transaccionales por apoderado y niño ordenan las llamadas, y las restricciones siguen siendo la última defensa.

## Discrepancias y mejoras

- El bloqueo estaba en el cliente y el RPC histórico no transportaba el RUN. Se corrigieron ambos contratos; no se afirma que el servidor remoto ya esté actualizado.
- Los códigos proporcionados no son RUN válidos. Tras la confirmación del usuario, se admiten en ambos campos del formulario demo y se almacenan separadamente del RUN del apoderado; no se relaja la validación del dígito verificador.
- No hay credenciales administrativas ni conexión Supabase activa para certificar SQL, RLS o concurrencia remotos. Subir el commit a GitHub no aplica el SQL a Supabase. Una integración existente de Netlify podría publicar el frontend automáticamente después de la subida; su estado debe comprobarse por separado.
- La normalización debe conciliar identidades antiguas antes de activar el índice si ya existen variantes equivalentes. Completar esa revisión y los ensayos con sesiones simultáneas antes de producción.
