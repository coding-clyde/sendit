# Revisión de SendIt! (sendit.qd.je)

Nov 29, 2026 · @clyde

## Alcance

SendIt! es una web para enviar texto y archivos entre dispositivos con WebRTC, y esta revisión cubre solo su contenido y estructura, no su aspecto visual.

Se ha leído el texto y el HTML de la página, sin verla renderizada. Contenido, flujo y accesibilidad son fiables; colores, tipografía, espaciados y animaciones no se han podido valorar.

## Lo bueno

La idea es clara y útil, y la interfaz es corta y directa.

- Concepto claro: texto y archivos entre dispositivos con WebRTC, sin cuenta ni registro.
- Textos breves y directos, en español y sin relleno.
- Atajos de teclado (Ctrl+Enter para enviar, Esc para limpiar), un detalle de producto cuidado.
- Avisos opcionales: no pide permiso de notificaciones de golpe.
- Pensado para móvil: `viewport-fit=cover` indica que se han considerado las zonas seguras (notch).
- Icono SVG y meta description correctos.
- Estructura simple, con pocas secciones y pocos campos.

## Lo malo

El problema más grave es de accesibilidad, y el resto son errores de texto, un flujo mal ordenado y falta de explicaciones sobre confianza.

### Accesibilidad

- `maximum-scale=1, user-scalable=no` bloquea el zoom. Perjudica a quien necesite ampliar el texto y conviene quitarlo.

### Textos y errores

- "Archivos Archivos" aparece duplicado: parece un label más el texto del botón, o un icono con texto.
- "Sin usuario" aparece dos veces (cabecera y sección Usuario), junto a "Sin usuario fijado" y "Fijar identidad": se mezclan *usuario* e *identidad* para lo mismo.
- "Nombre" en Destino es ambiguo: no se sabe si es el nombre del contacto guardado o el propio.
- "Título" en un envío de texto no aclara si es obligatorio, para qué sirve ni qué ve el receptor.
- "Avisos" suena menos natural que "notificaciones".

### Flujo e incoherencias

- El orden no sigue el uso real: la primera sección es *Enviar*, pero antes hay que fijar el Usuario y tener un Destino. Un usuario nuevo se topa con un formulario que no puede usar.
- La navegación inferior (`Enviar · Destino · Recibido`) omite Usuario y Avisos, sin un criterio visible.
- La línea de atajos mezcla cosas distintas: `P2P = Directo` es una leyenda, no un atajo.
- No está claro si Ctrl+Enter funciona también como Cmd+Enter en Mac.
- "Sin conexión P2P" es un estado sin motivo ni acción: no dice si falta el otro dispositivo, el destino o el servidor de señalización.
- "Vacío" en Recibido es un estado vacío sin ninguna guía.

### Confianza y seguridad

- El PIN de 4 dígitos no se explica. Con 10.000 combinaciones, si no hay límite de intentos se fuerza en segundos.
- No hay explicación de privacidad: WebRTC no implica que nada pase por un servidor, porque el emparejamiento necesita señalización.
- Faltan límites y requisitos: tamaño máximo de archivo, que ambos dispositivos estén abiertos a la vez y qué pasa si el receptor está desconectado.

## Lo que cambiaría

Nueve cambios, de más a menos urgente.

1. Quitar el bloqueo de zoom del viewport.
2. Arreglar el "Archivos Archivos" y unificar el vocabulario (usuario/identidad, avisos/notificaciones).
3. Hacer un onboarding de 3 pasos: crear usuario, añadir destino, enviar. Mostrar solo lo que toca y desbloquear Enviar cuando haya destino.
4. Mejorar los estados vacíos y de error: "Sin conexión P2P" con motivo y acción, y "Recibido" con una frase tipo "Aquí verás lo que te envíen".
5. Separar los atajos de la leyenda de P2P y soportar Cmd+Enter.
6. Añadir una línea de ayuda bajo el PIN: qué es y qué protege.
7. Mostrar los límites: tamaño máximo y que ambos dispositivos deben estar online.
8. Hacer la navegación consistente: todas las secciones o ninguna, no una selección arbitraria.
9. Limpiar el `next-size-adjust` vacío de los metadatos, un resto de Next.js sin valor.

## Pendiente de valorar

Falta revisar todo lo que exige ver la web en funcionamiento o renderizada.

- Diseño visual: contraste de colores y jerarquía tipográfica.
- Feedback al enviar y progreso de archivos grandes.
- Comportamiento sin conexión.
- Si funciona de verdad entre dos dispositivos.

Con capturas de móvil y escritorio, o una prueba real entre dos dispositivos, se puede completar.
