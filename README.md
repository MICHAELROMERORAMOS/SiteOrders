# SiteOrders — versión modular completa

## Contenido

- `index.html`: estructura de la aplicación y modales.
- `css/styles.css`: todos los estilos.
- `js/config.js`: URL y clave pública anon de Supabase.
- `js/state.js`: estado compartido y constantes.
- `js/core.js`: inicialización y carga del perfil.
- `js/settings.js`: unidades, categorías y control administrativo de consecutivos.
- `js/projects-data.js`: carga y selectores de proyectos.
- `js/auth.js`: autenticación y aprobación pendiente.
- `js/navigation.js`: navegación y metadatos de páginas.
- `js/orders.js`: dashboard, pedidos y creación de solicitudes.
- `js/materials.js`: catálogo, inventario e imágenes.
- `js/users.js`: administración de usuarios.
- `js/projects-admin.js`: administración de proyectos.
- `js/documents.js`: generación de PDF y Excel.
- `js/ui.js`: modales y menú móvil.
- `js/material-returns.js`: devoluciones de materiales, borradores y PDF.
- `database/material-returns.sql`: tablas, permisos y almacenamiento privado para devoluciones.
- `database/document-sequence-settings.sql`: RPCs administrativos para consultar y definir el próximo consecutivo de Material Requests y Material Returns.
- `database/company-branding-shared-documents.sql`: permite reutilizar de forma segura el branding corporativo en los PDFs de Material Request y Material Return.
- `assets/templates/material-request-template.xlsx`: plantilla Excel original.

## Cómo ejecutarla

No abras `index.html` directamente con `file://`, porque el navegador puede bloquear la carga de la plantilla Excel. Utiliza un servidor local.

### Opción con VS Code

1. Instala la extensión **Live Server**.
2. Abre esta carpeta.
3. Haz clic derecho en `index.html`.
4. Selecciona **Open with Live Server**.

### Opción con Python

Desde esta carpeta ejecuta:

```bash
python -m http.server 5500
```

Luego abre:

```text
http://localhost:5500
```

## Supabase

La aplicación conserva la URL y la clave pública `anon` que estaban en el archivo original. La protección real debe implementarse mediante políticas RLS en Supabase.

### Devoluciones de materiales

Las migraciones `database/material-returns.sql`, `database/material-returns-project-sequence.sql`, `database/material-returns-counter-hardening.sql`, `database/material-return-review-workflow.sql` y `database/material-return-draft-delete.sql` se aplican en ese orden. La última reinicia los números existentes sin eliminar devoluciones ni materiales. El menú **Material Returns** está disponible para administrador, supervisor y trabajador (`encargado`). La vista principal agrupa las devoluciones por proyecto; dentro de cada proyecto separa borradores y Returns numerados, y el editor se abre en una ventana amplia independiente. Se pueden guardar borradores con proyecto, fecha, SKU (`materiales.id_material`), descripción, cantidad y unidad; los cambios se guardan en Supabase y se respaldan localmente mientras se sincronizan. Los trabajadores acceden a sus propias listas; administradores y supervisores acceden a todas. Cada proyecto comienza en 001: seleccionar un proyecto y guardar borradores no consume números; el número se asigna al enviar la devolución a revisión.

Una devolución enviada a revisión queda bloqueada. Solo un administrador puede permitir su edición de nuevo; conserva el mismo número al volver a enviarla. Los borradores que nunca se han enviado a revisión pueden eliminarse con confirmación. Una devolución que ya recibió consecutivo no puede borrarse, incluso si un administrador la reabre para edición. Los materiales de un borrador también pueden quitarse individualmente con confirmación. Los tres roles pueden generar el PDF de una devolución enviada, que incluye el número, quien lo generó y una casilla de recepción por línea. Un administrador configura el nombre de la empresa y sube el logo desde **Company Branding**. La imagen PNG se conserva en la ruta fija `company-logo.png` de un bucket privado y se reutiliza tanto en el PDF de Material Return como en el PDF de Material Request. Solo administradores y supervisores pueden eliminar Material Requests; los supervisores se limitan a sus proyectos.


### Consecutivos de documentos

En **Settings → Document Sequences**, únicamente el administrador puede consultar el último número emitido y definir el próximo número. Material Returns mantiene un consecutivo por proyecto. Material Requests mantiene el consecutivo del documento por proyecto y solicitante, ya que el nombre incluye las iniciales del solicitante. Un número ya emitido no puede reutilizarse; sí es posible bajar un contador que había avanzado por pruebas siempre que ese número no exista todavía.

## Excel

Al abrir un pedido aparece el botón **Excel**. El archivo se genera localmente a partir de la plantilla incluida. No se guarda en Supabase Storage y no consume almacenamiento adicional del proyecto.

La plantilla admite 21 materiales originalmente. El código agrega filas adicionales y copia el formato cuando el pedido supera esa cantidad.

## Compatibilidad

Esta versión conserva los `onclick` del HTML y usa scripts tradicionales, no módulos ES. Esto permite dividir el proyecto sin reescribir simultáneamente toda la capa de eventos.

## Document Controls (development branch)

**Do not deploy the frontend independently of the schema.** Apply `database/document-controls-01-access.sql`, `database/document-controls-02-numbering.sql`, then `database/document-controls-03-dashboard.sql` as a coordinated release. Do not rerun historical counter-reset migrations. The administrator can set the next personal or project number in Settings → Document Sequences. External document references do not have to be imported; the administrator is responsible for advancing each counter as needed before issuing documents. Database high-water marks are only a lower bound. Keep historical issued identifiers unchanged. Only administrators can advance a counter, never decrease it.

This supersedes the older numbering and access descriptions above. Admins and assigned supervisors may issue documents; active workers require explicit authorization; storekeepers do not issue. Profile identifiers are reserved to the individual; themes persist across devices. The unified project register and request lists load at most 26 summary records (25 displayed) per page. Dashboard totals are computed server-side with six recent rows. Material Allocation records the assignment but does not automatically alter stock quantities. Revisions retain their original reference. PDF/XLSX are generated in the browser, not stored in Supabase. Exact template and branding fidelity require browser acceptance tests.

## Project teams and appearance
Use Sites & Projects → Team or Users → Projects to assign administrators, supervisors and installers. Administrators retain global access; supervisors and authorized installers need project membership for new documents. Existing documents remain accessible according to the original workflow. Assign teams before issuing new documents. My Profile includes seven themes and four font sizes. Apply database/project-teams-appearance.sql before deploying the frontend.

## Protected owner
The owner has permanent membership of every current and future project. Owner profile and membership are hidden from staff lists; project team updates preserve owner links, even when all other staff are removed. Only the owner can adjust their private personal sequence. Historical document attribution is retained. Apply database/protected-owner.sql before frontend release.

## Revision exports and quick material creation
PDF/XLSX exports append _R01, _R02, etc. only after a persisted content edit. Material Returns now also export Excel. Document issuers can create a new catalogue material directly from a selected project, with normalized unique SKU and zero stock. This does not create inventory stock movements. Apply database/document-revisions-quick-material.sql before frontend release.

## Bulk material imports
Administrators can import physical stock snapshots and historical Sage or template transactions in batches of 250. Project source accounts are mapped manually, unknown historical SKUs are retained without creating stock, and negative accounting quantities are preserved. History is separate from document issuance and physical stock. Exact repeated history rows are identified by content plus occurrence; Sage lacks immutable transaction-line IDs, so corrected exports must be reviewed. Stock file retries are idempotent by file hash and batch. Apply database/bulk-material-import.sql before release.

## Corporate document Excel import
New Order, Material Allocation and editable Material Return can download a corporate template or import a same-type exported Excel into the current draft. The original printed C:J layout is retained; K carries the material SKU outside the print area. Legacy documents without SKU require an unambiguous exact catalogue description and compatible unit. Import requires review, supports merge/replace, and does not issue a document, reuse its number or copy fulfilment status. Current import cap is 300 document lines; split larger operational documents. Historical Sage imports remain separate and support up to 20,000 rows. The three large operational views use a full-window workspace; historical search matches SKU and description.

## Automatic catalogue creation and modal sizing
Confirmed corporate document imports create unknown SKUs in one permission-checked RPC. Legacy unknown items without SKU are assigned a stable IMP- internal code if description and unit are available. Confirm the category (Materials is the default); existing catalogue records and physical stock are not overwritten. Sage/history imports create missing catalogue entries in the same transaction as each historical batch, defaulting missing units to Unspecified unless the administrator selects a known unit. New catalogue stock is zero. Apply database/import-catalog-materials.sql before release. Project Documents, Historical Transactions and Allocation are centered large dialogs matching Material Return's maximum 1180px width and 94vh height, not full-screen overlays.

The common corporate template uses the same columns C:J and supplementary SKU K for all three operational document types. Titles and quantity headings identify the type; any single corporate worksheet can supply lines to a selected destination document, with a review of its source reference. The older Return F-column SKU is still recognized. Project Transactions (including Sage) remain a separate format and import workflow.

## Integrated Project Documents and sidebar
Project Documents and its Historical Transactions view are normal pages in the main content area. Document editors/details and import confirmation retain their existing dialogs. The header sidebar button collapses desktop navigation and remembers its state locally; mobile keeps its existing temporary overlay. No database changes or additional requests.

Corporate document imports recognize equivalent count units (Nos., pcs, unit, each, etc.) without changing quantities or existing catalogue units. Newly imported count-based items use unit. Other units and pack sizes remain distinct. Validation errors are displayed before the preview table.

## Simplified Inventory template
The downloadable inventory Excel contains four columns: Material Name, Description, Category, Unit. Description may be empty; the other fields are required. Optional legacy SKU, Stock Quantity, Minimum Stock, Alternative SKUs and Remarks columns are supported. Missing SKU matches a unique normalized existing material name or generates a stable internal IMP code. Existing metadata is preserved, blank stock/minimum never overwrites existing balances, and new items default to zero. Explicit quantities still update stock. Ambiguous names, duplicate rows and incompatible units are rejected. Apply database/simple-inventory-import.sql before releasing the frontend.

## Material Allocation overview
Material Allocation is an integrated page matching Material Returns. It groups issued allocations by project, filters by project and loads 25 summaries per page (plus one for pagination). Line items are fetched only on opening a document. New Allocation opens the existing editor; issued documents remain editable according to existing permissions, and the list refreshes after saving. No schema changes.

## Optional SKU on document export
All six MR/MA/Return Excel/PDF export buttons open a per-export checkbox, unchecked by default. When checked, SKU is printed in PDF and Excel column K (included in the print area); otherwise no SKU column or values are exported. The import templates still include optional K for matching. No data or document revision changes.

## Material Catalogue (no live balances)

SiteOrders records quantities on material documents, not physical stock movements. The catalogue shows product data and optional notes/images; catalogue Excel imports ignore any legacy balance fields and preserve existing balances. This is a frontend-only release.

## Programación del personal (rama de prueba)

El botón **Schedule** de la barra superior abre `manpower.html` en otra pestaña. Reutiliza la sesión de SiteOrders en el mismo sitio. La cuenta propietaria prepara asignaciones por rango y publica los cambios; el personal con una cuenta activa ve solo sus propias asignaciones publicadas y el enlace de Maps cuando la obra tiene dirección. Guardar o retirar una asignación en borrador no cambia lo que ve el personal hasta publicar el período. No notifica ni invita a empleados automáticamente.

`database/manpower-planner.sql` es un cambio aditivo, no aplicado a producción por esta rama. Antes de activar la ventana, probar la migración en una base no productiva con el esquema actual de SiteOrders, comprobar perfiles y permisos con dos cuentas de prueba y verificar en un teléfono. Crear o aprobar cuentas de empleados solo al autorizar el lanzamiento. No incorporar el HTML de trabajo original al repositorio: contiene el calendario y nombres reales. Las direcciones se toman de Sites al publicar; los pedidos, stock y datos históricos no se modifican.

Pruebas: `node tests/manpower-planner.js`; para verificar aislamiento en una base efímera, instalar `@electric-sql/pglite@0.3.15` fuera del repositorio y ejecutar `PGLITE_PATH=/ruta/al/modulo node tests/manpower-rls.js`.

### Acceso del personal

Después de probar `manpower-planner.sql`, aplicar `manpower-access.sql` únicamente en el entorno de pruebas. **Acceso de empleados** en la ventana Schedule permite al propietario elegir **Solo programación** o **Programación y materiales** para cuentas de trabajador activas; las cuentas no configuradas conservan su acceso. El modo de materiales solo permite consultar el catálogo y enviar solicitudes para revisión. Aplicar después `workforce-material-proposals.sql`. El número oficial solo se asigna si el supervisor autorizado aprueba y emite, dentro de una única transacción. Esta fase no habilita devoluciones, asignaciones ni administración del catálogo. La redirección se hace al iniciar sesión y los límites se comprueban en el servidor en cada petición. La migración no cambia la visibilidad de archivos que ya tengan URL pública. Antes de activar en producción, probar el inicio de sesión móvil y los flujos completos de pedido, devolución y PDF con cuentas de prueba en una réplica del esquema real, incluida la configuración de su API.
