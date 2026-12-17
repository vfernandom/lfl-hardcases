# LFL Hardcase · Sistema de presupuestos con factura electrónica

Guía de instalación (≈ 30 min). Los nombres de los menús de Supabase y Yo-Facturo pueden variar un poco; si algo no coincide, buscá la opción más parecida.

> **Modo de facturación.** La app tiene dos modos (Catálogo → Parámetros → *Cómo se emite la factura*):
> - **Manual en e-Kuatia'i** (por defecto, el que usa LFL hoy): la app arma los datos para copiar, la factura se emite en la web de la DNIT y después se registra el número en la app. **No necesita la Parte A5 ni la Parte B.**
> - **Automática (e-Kuatia vía Yo-Facturo)**: la app emite sola. Requiere estar habilitado en **e-Kuatia** con certificado de un prestador cualificado (el CCFE gratuito de e-Kuatia'i no sirve). Ahí sí hacen falta A5 y B.

**Qué se usa**
- `sistema.html` → la app (se publica sola en GitHub Pages).
- `supabase/01_base.sql` → base de datos, usuarios y permisos.
- `supabase/functions/sifen/index.ts` → función de servidor que habla con Yo-Facturo.

> 🔒 **Nunca** pegues en la app, en GitHub ni en un chat: la clave de Yo-Facturo, la `service_role` de Supabase, el certificado ni el CSC. Solo van en los paneles de Supabase y Yo-Facturo.

---

## Parte A · Supabase (base de datos y servidor)

1. **Crear el proyecto**
   - Entrá a supabase.com → *Start your project* (podés ingresar con GitHub).
   - *New project*: nombre `lfl-presupuestos`, una contraseña de base de datos (guardala), región **South America (São Paulo)**, plan gratuito.
   - Esperá 1–2 min a que termine de crearse.

2. **Crear las tablas**
   - Menú izquierdo → **SQL Editor** → *New query*.
   - Abrí [01_base.sql](https://raw.githubusercontent.com/vfernandom/lfl-hardcases/main/supabase/01_base.sql), copiá **todo** y pegalo.
   - Tocá **Run**. Tiene que decir *Success*. Se puede volver a correr sin problema.

3. **Cerrar el registro público**
   - **Authentication** → *Sign In / Providers* (o *Settings*) → desactivá **Allow new users to sign up**.
   - **Authentication** → *URL Configuration* → **Site URL**: `https://vfernandom.github.io/lfl-hardcases/sistema.html` (sirve para “Olvidé mi contraseña”).

4. **Crear los usuarios**
   - **Authentication** → **Users** → *Add user* → *Create new user*.
   - Primero **vos** (email + contraseña, marcá *Auto Confirm User*). El primer usuario queda como **socio**.
   - Después los demás. Entran como **comercial**; los pasás a socio desde la app (*Catálogo → Usuarios*).

5. **Crear la función de facturación** *(solo modo automático)*
   - **Edge Functions** → *Deploy a new function* → *Via Editor*.
   - Nombre: **`sifen`** (exacto, en minúscula).
   - Borrá el ejemplo, abrí [index.ts](https://raw.githubusercontent.com/vfernandom/lfl-hardcases/main/supabase/functions/sifen/index.ts), copiá todo y pegalo → **Deploy**.
   - Dejá activado *Verify JWT* (viene así por defecto).

6. **Pasarme los datos públicos**
   - **Project Settings** → **API** (o *Data API*): copiá **Project URL** y la clave **anon / public**.
   - Mandámelas: son públicas por diseño. Las cargo en `sistema.html`.

### Actualización: módulo de Clientes (si ya instalaste antes del 04/11/2026)
- Supabase → **SQL Editor** → *New query* → pegá [02_clientes.sql](https://raw.githubusercontent.com/vfernandom/lfl-hardcases/main/supabase/02_clientes.sql) → **Run** (si aparece el aviso de "destructive operations", es normal: tocá *Run query*).
- En la app: **Clientes → Agendarlos** para sumar los clientes de presupuestos anteriores.
- Instalaciones nuevas no necesitan este paso: ya está incluido en `01_base.sql`.

### Actualización: módulos Caja y Contabilidad (04/11/2026)
1. Supabase → **SQL Editor** → *New query* → pegá [03_finanzas.sql](https://raw.githubusercontent.com/vfernandom/lfl-hardcases/main/supabase/03_finanzas.sql) → **Run** (el aviso de "destructive operations" es normal). Si no corriste antes `02_clientes.sql`, corrélo primero.
2. En la app: **Caja → Cuentas** → editá *Caja* y *Banco* (nombre real, saldo inicial y fecha). Sumá otras cuentas bancarias si hace falta. El saldo inicial cuenta como capital aportado.
3. Revisá con el contador el **Plan de cuentas** (Contabilidad → Plan de cuentas) y ajustalo si hace falta.

**Reglas que aplica la base de datos (no se pueden saltear desde la pantalla):**
- Todo egreso de dinero necesita una **orden de pago aprobada por un socio**, y por el mismo monto.
- Cualquier usuario crea órdenes de pago; solo un socio las aprueba, rechaza o anula una vez aprobadas.
- Al registrar el pago, la orden pasa sola a *pagada* y no se puede pagar dos veces.
- Los movimientos de dinero no se editan ni se borran: un socio los anula (si era un pago, la orden vuelve a *aprobada*).
- Solo socios: cuentas de dinero, plan de cuentas y asientos manuales.

**Cómo se arma la contabilidad (automática):**
| Hecho | Asiento |
|---|---|
| Saldo inicial de una cuenta | Caja/Banco a Capital aportado |
| Factura registrada | Clientes a Ventas + IVA débito |
| Entrega de materiales a una OT | Producción en proceso a Inventario de materiales |
| Control de calidad aprobado | Productos terminados a Producción en proceso |
| Entrega al cliente | Costo de ventas a Productos terminados |
| Inventario inicial | Inventario a Capital aportado |
| Baja (rotura, pérdida) | Pérdidas por bajas a Inventario |
| Compra | Inventario / Gasto / Activo fijo + IVA crédito a Proveedores |
| Cobro | Caja/Banco a Clientes |
| Pago de orden | Proveedores (o la cuenta elegida) a Caja/Banco |
| Aporte / préstamo / otro ingreso | Caja/Banco a Capital / Préstamos / Otros ingresos |
| Transferencia | Cuenta destino a cuenta origen |
| Ajuste o conteo físico | Inventario ↔ Diferencias de inventario |
| Sueldos devengados, depreciaciones, impuesto a la renta | Asiento manual |

> Es contabilidad de gestión. Los libros y declaraciones oficiales siguen a cargo del contador.

### Actualización: permisos de administrador y de aprobación de OP (05/11/2026)
1. Supabase → **SQL Editor** → pegá [04_permisos.sql](https://raw.githubusercontent.com/vfernandom/lfl-hardcases/main/supabase/04_permisos.sql) → **Run**.
   El primer socio creado (Fer) queda como **Administrador** y con **Aprueba OP**.
2. En la app: **Configuración → Usuarios** → tildá **Aprueba OP** a Limber. Leo queda socio sin ese permiso.

| Permiso | Qué permite | Quién lo cambia |
|---|---|---|
| **Aprueba OP** (solo socios) | Aprobar, rechazar y anular órdenes de pago aprobadas | Un administrador |
| **Administrador** | Eliminar cualquier registro (presupuestos, facturas, clientes, compras, órdenes, movimientos, asientos, ajustes, cuentas) y cambiar permisos | Un administrador (siempre queda al menos uno) |

Al eliminar, la app muestra todo lo relacionado que se borra junto (por ejemplo, una compra con su orden de pago y su pago) para que la contabilidad siga cuadrando. Eliminar en el sistema **no anula** facturas en e-Kuatia: eso se hace en la DNIT.

## Parte B · Yo-Facturo (solo modo automático, requiere e-Kuatia)

1. Creá la cuenta en yo-facturo.com (tiene prueba de 15 días).
2. Cargá los **datos fiscales de LFL**: RUC y DV, timbrado electrónico con sus fechas, establecimiento, punto de expedición, dirección y ciudad. Dejá el ambiente en **prueba (test)**.
3. Subí el **certificado digital (.p12/.pfx)** y el **CSC** del ambiente de prueba. Si no tenés el CSC de prueba, consultalo con Yo-Facturo o el contador.
4. Creá una **clave de API** que empiece con `yf_live_` con permisos de facturas (lectura y escritura).
   - Ojo: las claves `yf_test_` son un sandbox que **no** envía nada a SIFEN. Para probar contra SIFEN de verdad (sin valor fiscal) se usa `yf_live_` con el contribuyente en ambiente *test*.
5. Volvé a Supabase → **Edge Functions** → **Secrets** (o *Project Settings → Edge Functions → Secrets*) → *Add new secret*:
   - Name: `YOFACTURO_API_KEY`
   - Value: la clave `yf_live_…`

## Parte C · Primera prueba

1. Entrá a **https://vfernandom.github.io/lfl-hardcases/sistema.html** con tu usuario.
2. **Catálogo → Parámetros**: completá **establecimiento** y **punto de expedición** (los mismos del timbrado), el IVA general y los costos reales → *Guardar*.
3. Creá un presupuesto con el **RUC** del cliente (sección “Datos para la factura”) → aprobalo → *Marcar como enviado* → *Venta confirmada*.
4. **Modo manual (e-Kuatia'i):** en el presupuesto tocá **Preparar factura** → revisá renglones e IVA → **Copiar datos** → **Abrir e-Kuatia'i** y emití la factura ahí → volvé y tocá **Ya la emití: registrar N°** con el número (001-001-0000123), la fecha y, si querés, el CDC.
5. **Modo automático:** tocá **Facturar** → **Emitir factura**. Tiene que aparecer **“Prueba · sin valor fiscal”** y, en unos segundos, **Aprobada por SIFEN**.
6. Las ventas sin factura aparecen en el **Tablero → Casos que necesitan seguimiento**.

## Pasar a producción

Cuando el contador valide las facturas de prueba (IVA, datos, numeración): en Yo-Facturo cambiá el ambiente a **producción** y cargá el CSC de producción. En la app no hay que cambiar nada.

## Antes de producción, confirmar con el contador
- Si los precios de los presupuestos se expresan **con o sin IVA** (hoy, si el IVA está en 0 en Parámetros, la app factura el precio como **IVA incluido**).
- La tasa de IVA de cada producto y de transporte/instalación.
- Establecimiento y punto de expedición correctos.

## Quién puede hacer qué
| Acción | Socio | Comercial |
|---|---|---|
| Crear presupuestos, seguimiento | ✅ | ✅ |
| Aprobar presupuestos | ✅ | — |
| Editar costos, materiales, productos | ✅ | — |
| Facturar y anular | ✅ | — |
| Cambiar roles | ✅ | — |

### Actualización: órdenes de trabajo, stock por movimientos y cierre de mes
1. Supabase → **SQL Editor** → pegá [05_erp.sql](https://raw.githubusercontent.com/vfernandom/lfl-hardcases/main/supabase/05_erp.sql) → **Run**. Se puede correr más de una vez.
2. Recargá la app. El menú queda agrupado: **Ventas** · **Producción** (Órdenes de trabajo, Stock y compras) · **Finanzas** (Caja, Contabilidad) · **Configuración**.
3. **Stock y compras → Inventario inicial**: lo que hay hoy en la fábrica, con su costo sin IVA. Se puede cargar en pantalla o por Excel: **⬇ Planilla Excel** (ya trae los materiales y productos del catálogo), completar *Cantidad contada* y *Costo unitario*, y **⬆ Subir Excel** (muestra un resumen antes de registrar).
4. **Configuración → Materiales**: asigná rol *Perfil de cierre* y *Rueda* si los usan. **Configuración → Reglas a medida**: revisá espesores, herrajes, horas y etapas con el taller (vienen con valores de ejemplo).

**Circuito:**
Presupuesto → *Aprobado por el cliente* (cómo aprobó, N° de OC, link a la evidencia, fecha prometida) → se crea **una OT por renglón** → (a medida: plano aprobado) → *Liberar al taller* → *Entregar materiales* → etapas y horas reales → *Control de calidad* (checklist; si se rechaza, vuelve a producción) → ingresa a stock como producto terminado → *Entregar al cliente* → *Cerrar OT* (costo real vs. presupuestado y margen real).

**Reglas nuevas:**
- El stock solo cambia por documentos: compras, entregas a OT, devoluciones, producción, entregas, ajustes, conteo físico y bajas. Kardex por material con costo promedio ponderado.
- Compras en dólares: se carga el tipo de cambio de la factura y se registra en guaraníes. La orden de pago se aprueba en USD y al pagar se carga el tipo de cambio del día (hasta ±10% del estimado); la diferencia de cambio se contabiliza sola (requiere `06_usd.sql`).
- Anticipo: en *Configuración → Parámetros* se puede exigir el anticipo cobrado para liberar una OT (un socio autoriza excepciones).
- **Cierre de mes** (*Configuración → Cierre de mes*): un mes cerrado no acepta cargas, cambios ni borrados de caja, compras, stock ni asientos, ni siquiera del administrador. Cierra cualquier socio; reabre solo un administrador. Lo controla la base de datos, no solo la app.
- Presupuestos aprobados **antes** de esta actualización siguen descontando materiales como antes. Si querés seguirlos por OT, abrilos y tocá *Generar órdenes de trabajo*.
- La dirección vieja `presupuestos.html` ahora redirige a `sistema.html`.

### Actualización: documentos PDF, anticipos, avisos, pagos en dólares y respaldo
1. Supabase → **SQL Editor** → pegá [06_usd.sql](https://raw.githubusercontent.com/vfernandom/lfl-hardcases/main/supabase/06_usd.sql) → **Run** (habilita pagar órdenes en dólares con el tipo de cambio del día).
2. **Configuración → Parámetros → Datos de la empresa para los PDF**: RUC, dirección, teléfono, email y condiciones al pie del presupuesto.

**Qué hay nuevo:**
- **Presupuesto en PDF** con la marca LFL (botón ⬇ PDF en la ficha; en el celular *Compartir PDF* abre WhatsApp u otra app). Sin aprobar sale con marca de agua "BORRADOR".
- **Recibo de cobro en PDF** (numerado REC-00001…) al registrar un cobro, desde la ficha del presupuesto o desde Caja → Movimientos. Monto en letras y saldo pendiente.
- **Constancia de entrega en PDF** al entregar una OT, para que firme el cliente. Es interna: no reemplaza la nota de remisión cuando sea obligatoria.
- **Anticipos**: lo cobrado antes de facturar queda en *Anticipos de clientes* (pasivo) y se aplica solo a la factura cuando se emite.
- **Avisos**: el Tablero muestra "Para hacer" según el usuario (OP por aprobar, presupuestos por aprobar, ventas sin facturar, OT atrasadas, faltantes, seguimiento). Número en rojo en el menú y notificaciones del navegador mientras la app está abierta.
- **Respaldo**: Configuración → Parámetros → *Respaldo de datos* (JSON completo y Excel con libro diario para el contador). El plan gratuito de Supabase no guarda respaldos descargables: hacelo una vez por semana.

### WhatsApp (conexión directa con Meta)
La app envía presupuestos, recibos y constancias en PDF al WhatsApp del cliente y recibe sus mensajes en **Ventas → WhatsApp** (con botón *+ Presupuesto* que carga el cliente y su pedido).

**A. En Meta** (business.facebook.com y developers.facebook.com)
1. Portafolio comercial de LFL → App tipo *Empresa* → producto **WhatsApp** → agregar el **número nuevo** (sin usar en la app de WhatsApp) → nombre visible "LFL Hardcase".
2. WhatsApp Manager → **Facturación**: método de pago.
3. Configuración del negocio → **Usuarios del sistema** → crear uno → asignar la app y la cuenta de WhatsApp → **Generar token** permanente con `whatsapp_business_messaging` y `whatsapp_business_management`. **No compartirlo con nadie.**
4. App → Configuración → Básica → copiar la **Clave secreta de la app**.
5. WhatsApp Manager → **Plantillas** → crear:
   - Nombre: `documento_lfl` · Categoría: **Utilidad** · Idioma: **Español**
   - Encabezado: **Documento**
   - Cuerpo: `Hola {{1}}, te enviamos {{2}} de LFL Hardcase. Ante cualquier consulta respondé este mensaje.`
   - Pie: `LFL Hardcase`
   - Meta la revisa; puede tardar. Si cambia la categoría, avisar.

**B. En Supabase**
1. SQL Editor → pegar [07_whatsapp.sql](https://raw.githubusercontent.com/vfernandom/lfl-hardcases/main/supabase/07_whatsapp.sql) → **Run**.
2. **Edge Functions → Deploy a new function → Via editor** → nombre `whatsapp` → pegar [index.ts](https://raw.githubusercontent.com/vfernandom/lfl-hardcases/main/supabase/functions/whatsapp/index.ts) → en la configuración de la función **desactivar "Verify JWT"** (Meta no manda sesión; la función valida la firma de Meta y la sesión de la app por su cuenta) → **Deploy**.
3. **Edge Functions → Secrets** → agregar (los pega Fer, nadie más los ve):
   - `WA_TOKEN` = token permanente (paso A3)
   - `WA_PHONE_ID` = Phone Number ID (pantalla *Configuración de la API*)
   - `WA_APP_SECRET` = clave secreta de la app (paso A4)
   - `WA_VERIFY_TOKEN` = una palabra inventada, por ejemplo `lfl-webhook-2026`

**C. Webhook en Meta**: App → WhatsApp → **Configuración** → Webhook:
- URL de devolución de llamada: `https://kkpaylrcbhdvlsykhjel.supabase.co/functions/v1/whatsapp`
- Token de verificación: la misma palabra de `WA_VERIFY_TOKEN` → **Verificar y guardar** → suscribirse al campo **messages**.

**Aviso al celular por Telegram (opcional, recomendado)**: cada mensaje que entra al WhatsApp de LFL llega también como aviso a Telegram, con link para responder desde la app.
1. En Telegram, hablar con **@BotFather** → `/newbot` → nombre "Avisos LFL" → copiar el **token** que entrega. No compartirlo.
2. Escribirle cualquier cosa al bot nuevo. Después, en Telegram, hablar con **@userinfobot** y copiar el número **Id** (es tu chat).
3. Supabase → **Edge Functions → Secrets** → agregar `TG_TOKEN` = el token del paso 1 y `TG_CHAT_ID` = el Id del paso 2 (para avisar a varios socios, separar con coma; cada uno tiene que escribirle antes al bot).

**Sumar a otro socio a los avisos de Telegram** (no hace falta tocar código):
1. El socio abre Telegram, busca el bot "Avisos LFL" y le escribe cualquier cosa (sin esto el bot no le puede escribir).
2. El socio habla con **@userinfobot** y le pasa a Fer el número **Id**.
3. Supabase → **Edge Functions → Secrets** → editar `TG_CHAT_ID` y agregar el Id nuevo separado por coma, por ejemplo `111111111,222222222,333333333` → guardar. Desde el próximo mensaje le llegan los avisos.

**Transcripción de audios (opcional, recomendado)**: los audios que mandan los clientes aparecen escritos en el chat (🎤 …) y en el aviso de Telegram. El audio no se guarda: el servidor lo baja de Meta, lo pasa a texto y guarda solo el texto.
1. Crear cuenta en **console.groq.com** → **API Keys** → *Create API Key* → copiarla. No compartirla.
2. Supabase → **Edge Functions → Secrets** → agregar `STT_KEY` = esa clave.
3. Volver a desplegar la función `whatsapp` con el [index.ts](https://raw.githubusercontent.com/vfernandom/lfl-hardcases/main/supabase/functions/whatsapp/index.ts) actualizado.
4. Prueba: mandar una nota de voz al número de LFL → primero se ve "[Audio] · transcribiendo…" y a los segundos el texto. Si dice "no se pudo transcribir", revisar en Supabase → Edge Functions → whatsapp → **Logs**.
- Costo: Groq publica aprox. US$ 0,04 por hora de audio y cobra mínimo 10 segundos por audio; tiene plan gratuito con límites. Verificar en console.groq.com antes de activar.
- La transcripción puede tener errores (nombres, medidas, números): ante la duda, confirmar con el cliente.

**Fotos y PDF de clientes (comprobantes)**: las fotos (JPG, PNG, WEBP) y los PDF que mandan los clientes se guardan en un espacio privado de Supabase (Storage → `whatsapp`) y se ven en el chat; tocándolos se abren en grande. El botón **💳 Usar como comprobante de cobro** abre *Registrar cobro* con el archivo adjunto, y en Caja el movimiento muestra **📎 ver comprobante**. Instalación: SQL Editor → pegar [08_whatsapp_archivos.sql](https://raw.githubusercontent.com/vfernandom/lfl-hardcases/main/supabase/08_whatsapp_archivos.sql) → **Run**, y volver a desplegar la función `whatsapp`. Solo aplica a lo que llegue después de instalarlo.

**Responder citando un mensaje**: en el chat, cada mensaje tiene **↩ Responder**; lo que escribas le llega al cliente como respuesta a ese mensaje (igual que en WhatsApp). Requiere la función `whatsapp` actualizada.

**D. En la app**: Configuración → Parámetros → **WhatsApp** → tildar *Activar WhatsApp*, revisar el nombre de la plantilla y (opcional) la respuesta automática → Guardar.

**Prueba**: escribir desde un celular al número de LFL → tiene que aparecer en Ventas → WhatsApp (y la respuesta automática, si está cargada). Después enviar un presupuesto con *Enviar PDF por WhatsApp*.

**Costos**: Meta cobra por mensaje según tipo y país; desde el 1/10/2026 también las respuestas dentro de las 24 h. Ver la tabla oficial de precios de Meta antes de activar. Dentro de las 24 h del último mensaje del cliente se puede responder texto libre; fuera de ese plazo solo se envía la plantilla con el PDF.

### Leer facturas de compra / gasto con IA (17/12/2026)
En **Registrar compra** (o desde *Nueva orden de pago* → "¿Tenés la factura?", *Libro de compras* → **📎 Leer factura**, o en WhatsApp → **🧾 Registrar como factura de compra**) se adjunta una foto, PDF o XML de la factura. La IA completa proveedor (busca por RUC; si no existe lo agenda al registrar), timbrado, número, fecha, condición, renglones con su tasa de IVA y total, y sugiere la cuenta (primero la última usada con ese proveedor). Siempre se revisa antes de registrar. El archivo queda guardado en Storage → `compras` y se ve con **📎 ver factura** en Compras y en el Libro de compras.

Instalación (ya aplicada en el proyecto lfl-presupuestos):
1. SQL Editor → pegar [09_facturas_compra.sql](https://raw.githubusercontent.com/vfernandom/lfl-hardcases/main/supabase/09_facturas_compra.sql) → **Run**.
2. Desplegar la función `leer-factura` (con verificación de JWT).
3. Supabase → Edge Functions → **Secrets** → agregar `ANTHROPIC_API_KEY` con la clave de la API de Anthropic. Opcional: `LECTOR_MODEL` (por defecto `claude-sonnet-5-5`).
