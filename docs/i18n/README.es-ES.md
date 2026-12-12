# DocWen Assistant

[English](../../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja-JP.md) · [한국어](README.ko-KR.md) · [Deutsch](README.de-DE.md) · [Français](README.fr-FR.md) · [Español](README.es-ES.md) · [Português (Brasil)](README.pt-BR.md) · [Русский](README.ru-RU.md) · [Tiếng Việt](README.vi-VN.md) · [العربية](README.ar.md)

DocWen Assistant conecta Obsidian con una instalación local de [DocWen](https://github.com/ZHYX91/docwen/blob/main/docs/i18n/README.es-ES.md). Requiere Windows o Linux, Obsidian 1.12.7 o posterior y una versión estable de DocWen 0.23.0 (Windows) / 0.17.0 (Linux) o posterior.

> **DocWen es obligatorio.** Instala una versión compatible desde [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97) o extrae por completo el ZIP portátil de [DocWen Releases](https://github.com/ZHYX91/docwen/releases).

## Requisitos y compatibilidad

Usa Obsidian de escritorio 1.12.7 o posterior en Windows o Linux. En Linux, toda exportación requiere x64 y un sistema de archivos que permita crear el resultado de forma segura, incluso para un único archivo de Word o Excel.

En Windows, la instalación de la Store se detecta con el alias `docwen.exe`. En modo manual, selecciona la carpeta extraída o un ejecutable (`DocWen.exe` / `DocWenCLI.exe` en Windows, `DocWen` / `DocWenCLI` en Linux). Si la comprobación de conexión pide una actualización, actualiza DocWen y vuelve a probar. Puedes abrir la aplicación de escritorio de DocWen por separado.

**La exportación de Markdown a Word requiere Machine 2.1.** Aunque la conexión funcione, puede que necesites actualizar DocWen. Si aparece el aviso, actualízalo y vuelve a intentarlo.

## Instalación

### Instalar DocWen y el complemento

1. En Windows, instala una versión compatible de DocWen 0.23.0 o posterior desde [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97), o extrae el paquete Windows de [DocWen Releases](https://github.com/ZHYX91/docwen/releases). En Linux x64, extrae por completo el paquete Linux de la misma página.
2. En los ajustes de Obsidian, abre **Complementos comunitarios → Buscar**, busca DocWen Assistant y elige **Instalar**. Para instalarlo manualmente, descarga `docwen-assistant-x.y.z.zip` desde las [versiones del complemento](https://github.com/ZHYX91/obsidian-docwen-assistant/releases) y copia `main.js`, `manifest.json` y `styles.css` en `<Vault>/.obsidian/plugins/docwen-assistant/`.
3. Tras una instalación manual, reinicia Obsidian. Activa DocWen Assistant en **Complementos comunitarios**.
4. La versión Windows de Store puede detectarse automáticamente. En Windows portátil o Linux, abre **Configuración → DocWen Assistant → General**, elige **Elegir instalación manualmente** y selecciona la carpeta extraída o el ejecutable.

**Exportar una primera nota a Word.** Abre una nota Markdown y el panel lateral del asistente. Elige **Exportar a Word**, selecciona una carpeta y confirma la exportación. Abre el DOCX desde esa carpeta. La nota original se conserva.

### Conservar los ajustes al actualizar

Al actualizar manualmente, sustituye solo `main.js`, `manifest.json` y `styles.css`. Conserva `data.json` para mantener los ajustes; bórralo solo si quieres restablecerlos. Mantén el nombre de carpeta `docwen-assistant`.

El inicio no modifica los ajustes. Antes de guardar por primera vez los cambios en los ajustes antiguos, Assistant verifica una copia de recuperación de esta bóveda en el dispositivo. Si no puedes guardar los cambios, conserva el archivo actual y sigue los [pasos de recuperación](../architecture.md#settings-upgrades-and-recovery).

## Funciones

El complemento abre archivos en DocWen, exporta Word/Excel/Markdown a una salida elegida, gestiona la numeración de encabezados Markdown, revisa Markdown y ofrece **Comprobar conexión con DocWen**.

## Uso

**Los comandos dependen del archivo abierto.** La conversión solo está disponible si el DocWen conectado admite esa operación para el contenido. Exportar guarda una salida independiente y revisar el texto no modifica la nota. **Añadir o quitar números de encabezado sí modifica el Markdown.** Antes de escribir se comprueba el contenido del editor, incluidos los cambios sin guardar, o el archivo almacenado; si hay varios editores ambiguos para la misma ruta, se detiene.

Pulsa el icono o ejecuta **Abrir la barra lateral de DocWen Assistant** para abrir o enfocar la barra. Se abre aunque no haya ningún archivo abierto o DocWen no esté configurado.

La barra muestra las acciones encima de la corrección en una sola página:

- **Acciones** ofrece los formatos de exportación compatibles con el archivo y DocWen, además de **Abrir DocWen** y **Abrir en DocWen**. Los botones se colocan en dos columnas cuando hay espacio y en una cuando la barra es estrecha. Sin archivo local, las acciones de archivo se desactivan; DocWen se puede seguir abriendo.
- **Corrección** sigue la nota Markdown actual. Pulsa **Revisar** o **Revisar de nuevo** para iniciar una revisión; durante su ejecución, el mismo lugar permite cancelarla. El control de ordenación está al lado. Los demás tipos de archivo no se pueden revisar.

Cambiar de nota actualiza la vista sin iniciar otra revisión. Un resultado anterior solo se reutiliza si el texto actual, incluidos los cambios sin guardar, y las opciones de revisión conocidas siguen coincidiendo. En caso contrario, la barra indica que la nota aún no se ha revisado o necesita otra revisión. Un resultado tardío de otra nota no sustituye la vista actual.

Los resultados recientes se guardan en una caché de memoria limitada para esta bóveda. Pueden recuperarse al cerrar y volver a abrir la barra; recargar el plugin o reiniciar Obsidian los elimina. No se guardan en las notas ni en `data.json`. Cerrar la barra cancela la revisión que tiene en curso. Si cambias los diccionarios o la configuración de DocWen fuera de Assistant, pulsa **Revisar de nuevo**; esos cambios no siempre se detectan automáticamente.

Haz clic con el botón derecho en un archivo y abre **DocWen** para ver las opciones disponibles de exportación, revisión y numeración de títulos. En la paleta de comandos, elige **Comprobar conexión con DocWen**. También puedes iniciar DocWen desde allí sin abrir un archivo.

Elige una plantilla o un preajuste de conversión si se ofrece y, después, una carpeta de salida. Revisa el origen, formato, destino y opciones y pulsa **Exportar**. La ventana usa los ajustes capturados para esa tarea; al cancelar no comienza la conversión. Un DOCX o XLSX único se guarda directamente en la carpeta elegida cuando DocWen devuelve un archivo. Markdown y las salidas agrupadas conservan su propia carpeta con imágenes y adjuntos. Al terminar, pulsa **Abrir carpeta del resultado** en la notificación. Esta acción abre la carpeta que contiene la salida. No se sustituyen archivos ni carpetas existentes.

Selecciona varias notas Markdown en el explorador de archivos, haz clic con el botón derecho y elige **Combinar las notas seleccionadas en un documento de Word**. Selecciona una plantilla y una carpeta de destino. Tanto para una nota como para varias, DocWen identifica primero las imágenes y los enlaces que necesita la plantilla. Assistant comprueba las referencias. Revisa el orden de las notas, el número de imágenes externas y las advertencias. Al confirmar, DocWen crea un único archivo DOCX.

Obsidian determina el orden. Para cambiarlo, cancela y vuelve a seleccionar las notas. Solo la primera nota rellena los campos de la plantilla. Exporta las notas por separado para conservar los campos de cada una.

## Capturas de pantalla

Ejemplos de la interfaz de escritorio. La revisión utiliza una nota de prueba.

### Barra lateral de revisión

Revisa problemas por línea o regla y vuelve al intervalo de origen correspondiente sin reescribir la nota.

![Barra lateral de revisión de DocWen](../assets/docwen-assistant-proofread-en.png)

### Ajustes de corrección

Elige las comprobaciones en la pestaña **Corrección** que se muestra aquí. La selección de la instalación de DocWen y la comprobación de la conexión están en la pestaña independiente **General**.

![Ajustes de corrección](../assets/docwen-assistant-settings-en.png)

### Exportar archivos

Elige el formato de salida, revisa las opciones e indica dónde guardar el resultado.

![Exportación de DocWen Assistant según capacidades](../assets/docwen-assistant-export-en.png)

## Configuración

Antes de exportar a Word, activa las **extensiones de entrada** necesarias en **DocWen → Configuración → Analizar Markdown**. Están desactivadas en una instalación nueva; también puedes usar el preajuste de entrada de Obsidian.

| Contenido o tarea | Ajuste en DocWen |
| --- | --- |
| Celdas combinadas de Structural Tables | Extensión de entrada Structural Tables |
| Leyendas y referencias de Number Suite | Extensión de entrada de leyendas y referencias |
| Títulos H7–H9 / notas finales tipadas | Extensiones de entrada correspondientes |
| Word a Markdown extendido | **Configuración → Generar Markdown**: Extensiones de salida correspondientes |

La exportación a Word lee la sintaxis de Number Suite aunque ese complemento no esté instalado. Los números exportados siguen los ajustes de DocWen, no los números que Number Suite solo muestra en pantalla. Los comandos de añadir o quitar números de encabezado sí modifican la nota original; exportar no la modifica.

La configuración se divide en cuatro pestañas: General, Exportar a Markdown, Exportar a Word y Corrección. Las explicaciones aparecen junto a las opciones correspondientes. El idioma sigue a Obsidian de forma predeterminada y puede elegirse en la configuración general. Usa las flechas o las teclas Inicio/Fin para cambiar de pestaña.

El idioma de la interfaz solo cambia los textos y el diseño de Assistant. El idioma de conversión, las plantillas y el OCR se controlan mediante las opciones de la tarea y los ajustes de DocWen.

Si falta un formato después de actualizar DocWen, ejecuta **Comprobar conexión con DocWen** en la paleta de comandos. En la zona **Acciones** de la barra lateral, pulsa **Actualizar formatos de exportación disponibles** para volver a cargar los formatos del archivo actual.

## Limitaciones

- Para exportar Markdown a Word, usa imágenes PNG, JPEG, GIF, BMP o WebP. Una imagen SVG o ICO incrustada impide la exportación. En total se admiten hasta 6 MB (6 000 000 de bytes). Una imagen que se usa varias veces se cuenta una sola vez.
- Si el archivo cambia durante el proceso, revísalo antes de volver a empezar. Si el aviso indica que no se pudo confirmar la escritura, comprueba si el archivo ya existe en la carpeta de salida seleccionada antes de reintentar la exportación.

Convertir a Word y volver a Markdown no sustituye una copia del original. El contenido visible compatible se puede recuperar, pero algunas sintaxis, las notas incrustadas y ciertos detalles de formato pueden perderse. Conserva la nota original y revisa el documento convertido.

## Privacidad y seguridad

Tus documentos permanecen en tu equipo. Para exportar, revisar o numerar encabezados, el complemento envía a DocWen local una copia temporal del archivo elegido. Si la nota está abierta en un solo editor, la copia incluye los cambios sin guardar. Añade las imágenes referenciadas expresamente; no busca archivos ajenos por todo el Vault ni sube documentos a Internet.

Para detectar los formatos de exportación disponibles, el complemento examina una copia temporal del archivo guardado. Al elegir **Abrir en DocWen**, el complemento pasa la ruta local del archivo original a la aplicación de escritorio de DocWen.

La exportación escribe en la carpeta que elijas y la revisión no modifica la nota. Los números de encabezado solo se guardan si la nota original sigue en la misma ruta y su texto no ha cambiado. Si renombras o sustituyes la nota durante el proceso, vuelve a ejecutar la acción sobre la nota actual. La ruta de instalación de Store no se guarda en los ajustes del complemento. Consulta la [especificación de integración](../cli-integration.md) para los detalles técnicos.

## Uso con otros complementos

<details>
<summary>¿Qué acciones de estos complementos modifican mis notas?</summary>

| Proyecto y guía | Visualización, origen y salida |
| --- | --- |
| [DocWen (Core)](https://github.com/ZHYX91/docwen/blob/main/docs/i18n/README.es-ES.md) | Crea los archivos convertidos. Las extensiones de entrada interpretan la sintaxis original; los ajustes de exportación determinan el resultado y su numeración. |
| [DocWen Assistant](../product-requirements.md) | La exportación guarda una salida independiente; la revisión solo lee. Las acciones explícitas de numeración de encabezados modifican el Markdown original. |
| [Chrono Notes](https://github.com/ZHYX91/obsidian-chrono-notes/blob/main/docs/i18n/README.es-ES.md) | Las vistas del calendario y las tareas leen el índice. Cambiar el estado o la fecha de una tarea modifica su Markdown original; las acciones de creación añaden notas. |
| [Property Order](https://github.com/ZHYX91/obsidian-property-order/blob/main/docs/i18n/README.es-ES.md) | Los ajustes de sugerencias cambian los menús. Reordenar o mover valores edita las listas YAML afectadas y puede convertir valores no textuales en cadenas. |
| [Link Integrity](https://github.com/ZHYX91/obsidian-link-integrity/blob/main/docs/i18n/README.es.md) | Las reglas filtran los resultados del análisis o determinan qué conexiones del grafo se cuentan. No reescriben los enlaces de las notas. |
| [Folder Nodes](https://github.com/ZHYX91/obsidian-folder-nodes/blob/main/docs/i18n/README.es.md) | Las vistas muestran la estructura de nodos. Crear, mover, renombrar, fusionar y eliminar modifica notas, carpetas o propiedades estructurales. |
| [Number Suite](https://github.com/ZHYX91/obsidian-number-suite/blob/main/docs/i18n/README.es.md) | Los números virtuales cambian la visualización. Los ajustes por nota guardan propiedades; escribir, eliminar o renumerar cambia el texto de los encabezados. |
| [Structural Tables](https://github.com/ZHYX91/obsidian-structural-tables/blob/main/docs/i18n/README.es.md) | Ver tablas y la muestra de apariencia no modifica las notas. Editar tablas escribe Markdown; convertir a Base crea archivos de registros. |

</details>

## Desarrollo

Usa Node.js 24.19.0 y npm 11.17.0. Ejecuta `npm ci`, `npm run check` y `npm run release`. El código fuente está en `src/`, las pruebas en `tests/`; los archivos generados en `dist/` y `release/` no son código fuente.

Documentos estables: [Requisitos del producto](../product-requirements.md) · [Especificación de UX](../ux-spec.md) · [Arquitectura](../architecture.md) · [Estrategia de pruebas](../testing-strategy.md)

Gobernanza del repositorio: [Registro de cambios](../../CHANGELOG.md) · [Cómo contribuir](../../CONTRIBUTING.md) · [Seguridad](../../SECURITY.md)

## Soporte

En Obsidian, abre **General → Ayuda** y elige **Guía de uso** o **Informar de un problema**.

- Usa [GitHub Issues](https://github.com/ZHYX91/obsidian-docwen-assistant/issues/new/choose) para consultas, informes de errores y sugerencias.
- Para conversión, OCR, revisión o comportamiento de CLI fuera de Obsidian, usa [DocWen Core Issues](https://github.com/ZHYX91/docwen/issues).
- Comunica las vulnerabilidades y los problemas de seguridad confidenciales únicamente mediante el [formulario privado de GitHub](https://github.com/ZHYX91/obsidian-docwen-assistant/security/advisories/new).
- Solo el propietario del repositorio y los colaboradores invitados pueden enviar solicitudes de incorporación de cambios (PR).

Antes de publicar, elimina contenido privado de documentos, rutas de archivos y Vault, registros de CLI, ubicaciones de ejecutables y credenciales.

## Licencia

MIT © ZhengYX
