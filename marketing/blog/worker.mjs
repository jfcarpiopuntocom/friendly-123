const canonicalLogo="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";
// friendly123 blog v2.11 · isolated public editorial site · no product data or executable client JS.
const photos={
  "market": {
    "id": "photo-1775719842668-de7a71ff87ae",
    "alt": "Vendedora y clientes junto a un puesto de frutas y verduras de muchos colores",
    "credit": "Alexander Schimmeck",
    "url": "https://unsplash.com/photos/EgQFo9WzaP8"
  },
  "barista": {
    "id": "photo-1753351053136-4b9758343a53",
    "alt": "Barista sonriente atendiendo a una clienta en el mostrador",
    "credit": "Vitaly Gariev",
    "url": "https://unsplash.com/photos/r92rfq1iarM"
  },
  "owner": {
    "id": "photo-1687293233211-6b0cc3beba70",
    "alt": "Emprendedora sonriente frente al mostrador de su negocio",
    "credit": "Omar Lopez",
    "url": "https://unsplash.com/photos/oovoC0zQjxw",
    "faces": true
  },
  "flowers": {
    "id": "photo-1775316762768-2c88bd5e0c1a",
    "alt": "Florería repleta de ramos, plantas y flores de colores vivos",
    "credit": "Ryo Tanaka",
    "url": "https://unsplash.com/photos/S0FpNGz_-LQ"
  },
  "ceramics": {
    "id": "photo-1768321481665-b40705ab11ce",
    "alt": "Cerámicas pintadas a mano y objetos artesanales en una pequeña tienda",
    "credit": "Anshul Paruchuri",
    "url": "https://unsplash.com/photos/0rpaUjlHCb4"
  },
  "fruit": {
    "id": "photo-1752630091144-394d0627fd2c",
    "alt": "Puesto de mercado con frutas tropicales, plátanos y productos frescos",
    "credit": "Allan Lainez",
    "url": "https://unsplash.com/photos/4X0dENvOGGk"
  },
  "team": {
    "id": "photo-1753351052277-a7ff634f0bd5",
    "alt": "Dos personas detrás del mostrador de su cafetería, listas para atender",
    "credit": "Vitaly Gariev",
    "url": "https://unsplash.com/photos/C0yfUl0YXuI",
    "faces": true
  },
  "open": {
    "id": "photo-1753351054656-48517dde5059",
    "alt": "Comerciante sonriente con un cartel que anuncia que el negocio está abierto",
    "credit": "Vitaly Gariev",
    "url": "https://unsplash.com/photos/HXVO2CE4duA",
    "faces": true
  }
};
const posts=[
  {
    "slug": "de-amigable-a-friendly123",
    "title": "De amigable-123 a friendly-123: un cuaderno que aprendió a ver el negocio",
    "category": "Historia",
    "period": "Julio–diciembre de 2026",
    "description": "La historia de un cuaderno inteligente para pequeños negocios que evolucionó hacia una herramienta bilingüe de inventario, ventas y cuentas.",
    "preview": "No nacimos para reemplazar una caja registradora sofisticada. Nacimos para resolver la pregunta que persigue a quien lleva un negocio en un cuaderno: ¿qué está pasando de verdad con mi mercadería y mi dinero?",
    "photo": "market",
    "sections": [
      {
        "heading": "Julio: empezar por lo que el comerciante ya sabe",
        "body": "<p>amigable-123 nació como una manera de organizar lo que antes se dispersaba entre perchas, hojas de cálculo y apuntes. El 14 de julio de 2026 apareció el repositorio de friendly-123 como una evolución bilingüe de esa base. El inglés amplió el horizonte; el español siguió siendo parte de la identidad. La ambición era ayudar a tiendas pequeñas sin exigirles que se convirtieran en especialistas en software.</p>"
      },
      {
        "heading": "Agosto y septiembre: hacer visible el trabajo diario",
        "body": "<p>La idea se fue definiendo alrededor de inventario, ventas, comisiones y señales visuales. En septiembre se consolidó la marca friendly-123 y su lema en inglés, <span lang=\"en\">Stop guessing. Start seeing.</span> No se trata de llenar otra hoja de números: se trata de saber qué hacer cuando uno abre el local.</p>"
      },
      {
        "heading": "Octubre y noviembre: ganar confianza antes que sumar funciones",
        "body": "<p>En octubre decidimos que la entrada histórica de amigable-123 condujera a friendly-123, manteniendo el acceso en español. Durante noviembre el trabajo se concentró en la confiabilidad del almacenamiento local, el acceso por PIN, la sincronización y las comisiones. Encontramos problemas de lentitud y recuperación en navegadores móviles; no todo el progreso fue lineal.</p><p>Estas dificultades también cambiaron nuestra forma de trabajar: separar experimentos, pruebas de integración y producción, y exigir evidencia antes de atribuir una mejora a la aplicación publicada.</p>"
      },
      {
        "heading": "Diciembre: el dinero exige exactitud",
        "body": "<p>Con los fiados y pagos parciales, el desafío dejó de ser solo mostrar datos: cada abono debía conservar su identidad, el saldo tenía que cuadrar y la última cuota debía incluir cada centavo. La v973, publicada el 10 de diciembre, consolida esta etapa.</p><p>Hoy celebramos casi cinco meses de evolución, no un punto de llegada. Nos interesa que una tienda pueda dar el siguiente paso desde el cuaderno y Excel sin perder su manera de trabajar. Esta crónica irá contando los aciertos y los pendientes con el mismo rigor.</p>"
      }
    ],
    "sources": [
      [
        "Primer commit de friendly-123",
        "https://github.com/jfcarpiopuntocom/friendly-123/commit/8dfe0d46fd2576c6c6b1b289b1d7d01f4ae3bede"
      ],
      [
        "Publicación v973",
        "https://github.com/jfcarpiopuntocom/friendly-123/pull/1166"
      ]
    ],
    "date": "2026-12-10",
    "dateLabel": "10 de diciembre de 2026"
  },
  {
    "slug": "2026-12-10-fiados-v973",
    "date": "2026-12-10",
    "dateLabel": "10 de diciembre de 2026",
    "period": "3–10 de diciembre · versiones 964–973",
    "title": "Fiados más claros, cobros más confiables: una semana de avances",
    "description": "Abonos parciales, cuotas exactas, estados de cuenta y recuperación de pagos: así evolucionó friendly-123 hasta la v973.",
    "sections": [
      {
        "heading": "El fiado es una relación de confianza",
        "body": "<p>En una tienda, un taller o un pequeño negocio, vender fiado puede ser la diferencia entre conservar un cliente y perder una venta. El problema empieza cuando alguien paga una parte, vuelve otro día y nadie tiene certeza de cuánto queda pendiente. Esta semana concentramos nuestros esfuerzos en que friendly-123 haga ese trabajo con mayor claridad y precisión.</p><p>Entre el 3 y el 10 de diciembre publicamos una serie de mejoras que culminaron en la versión 0.9.73, disponible desde hoy.</p>"
      },
      {
        "heading": "Cada centavo cuenta",
        "body": "<p>Ahora es más fácil registrar abonos parciales, distinguir el dinero recibido del saldo pendiente, elegir qué consumos cubrir y consultar cuánto vence hoy y cuánto está atrasado. También mejoramos los planes de pago: si una deuda de $100 se divide en tres cuotas de $33,33, la última debe ser de $33,34. Ese centavo no puede desaparecer.</p><p>Si un abono fue registrado por error, el propietario puede revertirlo dejando constancia del motivo, sin borrar la historia. Los estados de cuenta imprimibles y los recibos compartibles por WhatsApp ayudan a mantener una conversación clara con el cliente.</p>"
      },
      {
        "heading": "Aprendemos de buenas aplicaciones",
        "body": "<p>Observamos soluciones como <a href=\"https://treinta.co/control-de-deudas\">Treinta</a>, que organiza deudas y abonos por cliente; <a href=\"https://commercy.com.ar/blog/mejores-apps-para-llevar-fiados\">Commercy</a>, que integra pagos parciales y recibos con la gestión comercial; y <a href=\"https://site.crediado.com/es/\">Crediado</a>, especializada en el control de los fiados.</p><p>Con esta actualización alcanzamos capacidades comparables en el registro de abonos, saldos e historial de clientes. Nuestra apuesta adicional es mejorar la consistencia del cobro cuando hay interrupciones y conservar la trazabilidad de cada corrección. No hemos realizado una prueba comparativa directa de rendimiento o fiabilidad con estas aplicaciones; por eso no afirmamos que seamos superiores.</p>"
      },
      {
        "heading": "Lo que no siempre se ve",
        "body": "<p>Una parte importante de la semana estuvo dedicada a evitar cobros duplicados, recuperar operaciones interrumpidas y mantener coherentes los saldos y el tablero financiero. En pruebas internas específicas, la nueva indexación procesó determinadas consultas financieras hasta 44 veces más rápido que el método anterior. No significa que toda la aplicación sea 44 veces más rápida.</p><p>La versión consolidada superó 59 controles automatizados, incluyendo una suite de 549 pruebas. Después de integrarla, otras 388 pruebas focalizadas aprobaron, y verificamos el despliegue en ambos dominios. Seguimos trabajando en la validación física entre dispositivos.</p>"
      },
      {
        "heading": "Construir con paciencia, mejorar con evidencia",
        "body": "<p>Queremos que friendly-123 sea una herramienta confiable para quienes viven de su negocio. Compartiremos los avances de cada período que documentemos, las aplicaciones de las que aprendemos y los aspectos que todavía podemos perfeccionar.</p><p>Porque una cuenta clara no solo ayuda a cobrar: también ayuda a cuidar la relación con las personas.</p>"
      }
    ],
    "category": "Avances",
    "photo": "barista",
    "preview": "Un abono de $40 debe seguir siendo un abono de $40, incluso si la conexión se interrumpe. La última cuota de $100 también debe cuadrar al centavo. Esa es la clase de detalle que trabajamos esta semana.",
    "sources": [
      [
        "Treinta: deudas y fiados",
        "https://treinta.co/control-de-deudas"
      ],
      [
        "Commercy: gestión de fiados",
        "https://commercy.com.ar/blog/mejores-apps-para-llevar-fiados"
      ],
      [
        "Cambios consolidados v973",
        "https://github.com/jfcarpiopuntocom/friendly-123/pull/1166"
      ],
      [
        "Despliegue y pruebas",
        "https://github.com/jfcarpiopuntocom/friendly-123/actions/runs/48475999270"
      ]
    ]
  },
  {
    "slug": "salir-del-cuaderno-y-excel",
    "title": "Cómo dejar de llevar tu negocio en un cuaderno y Excel sin perder el control",
    "category": "Guías",
    "period": "Guía práctica · gestión diaria",
    "description": "Una transición en siete días para tiendas que registran ventas a mano y luego duplican el trabajo en Excel.",
    "preview": "La libreta tiene una ventaja: cualquiera sabe usarla. Excel tiene otra: permite ordenar. El problema no es que sean malas herramientas, sino que obligan a reconstruir el negocio cuando llega el momento de tomar una decisión.",
    "photo": "owner",
    "sections": [
      {
        "heading": "Empieza por una pregunta, no por una migración",
        "body": "<p>¿Qué información te cuesta más obtener hoy? Quizá cuánto debes reponer, quién te debe dinero o qué vendió cada persona. Elige una pregunta y define un registro mínimo para contestarla. Para inventario suelen bastar código, nombre, cantidad, costo y ubicación. Para ventas: fecha, producto, cantidad, precio y forma de pago.</p>"
      },
      {
        "heading": "Un plan de siete días",
        "body": "<ol><li>Día 1: elige diez productos representativos y cuenta las existencias físicas.</li><li>Día 2: registra sus costos y precios, dejando desconocidos los datos que no puedas verificar.</li><li>Día 3: captura las ventas una sola vez.</li><li>Día 4: compara existencias esperadas con las reales; registra diferencias sin borrar el histórico.</li><li>Día 5: reúne los fiados y separa el dinero recibido del pendiente.</li><li>Día 6: revisa lo que vendió cada persona o percha.</li><li>Día 7: elige qué reponer y qué dejar de comprar.</li></ol>"
      },
      {
        "heading": "Qué medir antes de cambiar de sistema",
        "body": "<p>Anota cuánto tardas hoy en cerrar el día, cuántas veces copias una venta y cuántas dudas aparecen al consultar un saldo. Repite la medición después. No necesitas creer una promesa de ahorro: necesitas ver qué mejora en tu propio negocio.</p><p>friendly-123 nació para ese paso. Empieza con una demostración y unos pocos productos, conserva tus archivos anteriores y comprueba el resultado antes de adoptar un sistema para toda tu operación.</p>"
      }
    ],
    "sources": [],
    "date": "2026-12-10",
    "dateLabel": "10 de diciembre de 2026"
  },
  {
    "slug": "inventario-cinco-colores",
    "title": "Inventario en cinco colores: qué comprar, qué vigilar y qué dejar quieto",
    "category": "Guías",
    "period": "De la idea inicial a noviembre de 2026",
    "description": "Un método visual para evitar faltantes, exceso de inventario y dinero inmovilizado en las perchas.",
    "preview": "Un producto agotado es fácil de detectar. El verdadero costo aparece antes: cuando el inventario baja sin que nadie lo note, o cuando una percha llena esconde dinero que lleva meses sin moverse.",
    "photo": "flowers",
    "sections": [
      {
        "heading": "Las cinco señales de una decisión",
        "body": "<p>SIMON traduce el inventario en señales para orientar el trabajo diario. Verde significa disponibilidad saludable; amarillo, stock todavía saludable que merece seguimiento normal; naranja, nivel bajo; rojo, situación crítica o agotamiento; negro, producto dormido. Los colores no reemplazan los números. Deben leerse junto al estado, la cantidad, el ritmo de venta y la realidad del proveedor.</p><div class=\"signal-list\"><span><i style=\"--signal:#278348\"></i>Verde · saludable</span><span><i style=\"--signal:#efc31a\"></i>Amarillo · saludable, seguimiento</span><span><i style=\"--signal:#d16c17\"></i>Naranja · bajo</span><span><i style=\"--signal:#c5313b\"></i>Rojo · crítico</span><span><i style=\"--signal:#171717\"></i>Negro · dormido</span></div><p>El amarillo no representa margen de ganancia. Esa distinción importa porque dos productos con igual stock y distinta rentabilidad no deberían cambiar de señal solo por su margen.</p>"
      },
      {
        "heading": "La reunión de diez minutos",
        "body": "<p>Antes de abrir, revisa los críticos y pregunta si el proveedor puede entregar a tiempo. Después revisa los bajos. Al final de la semana, inspecciona los dormidos: ¿son estacionales, tienen un problema de exposición o se compraron de más? Una decisión informada puede ser una promoción, una devolución al proveedor o simplemente no reponerlos.</p>"
      },
      {
        "heading": "Qué aprendemos del mercado",
        "body": "<p>Square ofrece alertas de existencias bajas y seguimiento de inventario. Son capacidades valiosas de referencia. friendly-123 persigue una lectura visual que reúna salud, niveles y dormancia en el trabajo cotidiano. No hemos medido ambos sistemas bajo el mismo escenario y no presentamos una clasificación de superioridad.</p>"
      }
    ],
    "sources": [
      [
        "Square: alertas de inventario",
        "https://squareup.com/help/us/en/article/8333-create-inventory-alerts"
      ]
    ],
    "date": "2026-12-10",
    "dateLabel": "10 de diciembre de 2026"
  },
  {
    "slug": "consignacion-perchas-comisiones",
    "title": "Comisiones y consignación: vender para otros sin confundir de quién es el dinero",
    "category": "Guías",
    "period": "Septiembre–noviembre de 2026",
    "description": "Cómo separar ventas propias, ventas de artistas o proveedores y comisiones por percha en una tienda compartida.",
    "preview": "En una tienda de consignación, cobrar $100 no significa necesariamente haber ganado $100. El desafío no termina al registrar la venta; termina cuando puedes explicar qué pertenece a cada persona.",
    "photo": "ceramics",
    "sections": [
      {
        "heading": "Tres identidades que conviene separar",
        "body": "<p>Una percha es un espacio; una persona es un beneficiario; una venta es un hecho. Si se confunden estas identidades, una comisión puede terminar atribuida a la persona equivocada. Empieza por identificar el producto, su propietario o consignador, la regla acordada y la venta que genera el derecho a cobrar.</p>"
      },
      {
        "heading": "Ejemplo: separar caja y obligación",
        "body": "<p>Una pieza se vende por $50. Si el acuerdo establece $35 para la artista y $15 para la tienda, la caja recibe $50, pero $35 son una obligación frente a otra persona. Si después se le pagan $20 a la artista, el saldo pendiente es $15. El historial debe explicar esa secuencia, en lugar de modificar retroactivamente el valor de la venta.</p>"
      },
      {
        "heading": "Una revisión de fin de mes",
        "body": "<p>Comprueba que las devoluciones y los pagos previos se reflejen. No conviertas automáticamente una venta con reparto desconocido en una comisión de cero. Conserva evidencias y revisa casos ambiguos antes de liquidar.</p><p>En el desarrollo de friendly-123 hemos dedicado especial atención a los filtros, estados de cuenta y registros de liquidación. Estudiamos soluciones especializadas como ConsignCloud, que organiza cuentas de consignadores e inventario. Compartimos ese problema funcional, aunque no declaramos equivalencia en toda su oferta.</p>"
      }
    ],
    "sources": [
      [
        "ConsignCloud: cuentas e inventario",
        "https://consigncloud.com/blog/how-to-switch-to-consigncloud"
      ]
    ],
    "date": "2026-12-10",
    "dateLabel": "10 de diciembre de 2026"
  },
  {
    "slug": "cobrar-fiados-sin-confusiones",
    "title": "Cómo cobrar fiados: abonos parciales, fechas y saldo pendiente",
    "category": "Guías",
    "period": "Diciembre de 2026 · guía de cobro",
    "description": "Un procedimiento sencillo para controlar cuentas por cobrar, sin perder los detalles ni confundir ventas con caja.",
    "preview": "Cuando alguien vuelve a pagar una parte de lo que debe, debería bastar con identificar la deuda, anotar el abono y entregar un comprobante. El comerciante no debería resolver una ecuación nueva cada vez.",
    "photo": "fruit",
    "sections": [
      {
        "heading": "Registra hechos, no solo saldos",
        "body": "<p>Si el cliente compra $35 fiado y abona $10, quedan $25 pendientes. Si paga otros $15, quedan $10. Conserva los tres movimientos, sus fechas y sus identificadores. Un saldo aislado no explica cómo se llegó a él y es difícil de reconciliar cuando hay una discusión.</p>"
      },
      {
        "heading": "Distingue lo vencido de lo que vence hoy",
        "body": "<p>Una fecha de vencimiento debe estar acordada, no adivinada. Separa lo atrasado, lo que vence hoy y las cuotas futuras. Si una compra antigua no tiene una fecha confiable, indícalo como desconocido. Evita que una celda vacía se convierta en una fecha o un cero ficticio.</p>"
      },
      {
        "heading": "Qué hacer cuando falla el teléfono o la conexión",
        "body": "<p>Si el cobro se interrumpe, no generes un segundo pago hasta aclarar el estado del primero. Revisa el comprobante o la referencia de la operación. Si hubo un error confirmado, registra una reversión explicable en lugar de borrar el movimiento. Así el saldo y el historial siguen contando la misma historia.</p><p>Treinta permite registrar abonos parciales y consultar saldos por cliente; es una referencia útil. La v973 de friendly-123 añade mejoras documentadas en recuperación de pagos, asignaciones y cuotas exactas. Las verificaciones entre dispositivos físicos continúan siendo una prioridad.</p>"
      }
    ],
    "sources": [
      [
        "Treinta: control de deudas",
        "https://treinta.co/control-de-deudas"
      ],
      [
        "Nota de versión v973",
        "https://github.com/jfcarpiopuntocom/friendly-123/pull/1166"
      ]
    ],
    "date": "2026-12-10",
    "dateLabel": "10 de diciembre de 2026"
  },
  {
    "slug": "datos-locales-y-confianza",
    "title": "Qué significa local-first cuando tu negocio no puede detenerse",
    "category": "Historia",
    "period": "Octubre–noviembre de 2026",
    "description": "Por qué importan el trabajo local, la recuperación y la sincronización para una pequeña tienda.",
    "preview": "Una tienda no puede cerrar cada vez que falla la conexión. Pero trabajar sin red no equivale a tener resuelta la sincronización, la recuperación o las copias de seguridad.",
    "photo": "team",
    "sections": [
      {
        "heading": "Primero, poder seguir trabajando",
        "body": "<p>El enfoque local-first busca que los datos y las acciones importantes estén disponibles cerca de la persona que trabaja, sin depender de un viaje al servidor para cada interacción. En friendly-123, el trabajo de octubre y noviembre incluyó PIN, almacenamiento en el navegador y mecanismos de sincronización. El propósito es disminuir fricción, no prometer que ningún equipo fallará jamás.</p>"
      },
      {
        "heading": "Después, poder recuperar",
        "body": "<p>Imagina una venta guardada en el teléfono mientras la laptop está cerrada. Al volver a conectar los aparatos, hay que preservar ese hecho, evitar duplicarlo y mostrar si falta una confirmación. Para el comerciante la prueba es concreta: los productos, las cantidades y las cuentas deben coincidir al volver a abrir.</p>"
      },
      {
        "heading": "Lo que todavía requiere prueba",
        "body": "<p>Un ensayo automatizado en Chromium o WebKit ayuda a encontrar defectos, pero no sustituye una prueba en un teléfono real, con la PWA instalada y sus condiciones de conexión. Por eso distinguimos las pruebas del código, la publicación y la aceptación física. No recomendamos borrar datos ni reinstalar a ciegas cuando una operación sigue pendiente.</p><p>La mejora de fiabilidad es un trabajo continuo. Cuando un incidente revela un problema reproducible, procuramos conservar la prueba para que una próxima versión no repita el mismo error.</p>"
      }
    ],
    "sources": [
      [
        "Publicación v973 y alcance de QA",
        "https://github.com/jfcarpiopuntocom/friendly-123/pull/1166"
      ]
    ],
    "date": "2026-12-10",
    "dateLabel": "10 de diciembre de 2026"
  },
  {
    "slug": "cierre-diario-ventas-caja-inventario",
    "title": "Cerrar el día sin sumar tres veces: ventas, caja e inventario",
    "category": "Guías",
    "period": "Guía práctica · cierre de caja",
    "description": "Un cierre de día para negocios pequeños que necesitan distinguir facturación, efectivo, fiados y mercadería.",
    "preview": "A las seis de la tarde, el negocio no necesita otra hoja de cálculo. Necesita contestar tres preguntas: cuánto vendió, cuánto dinero entró y qué deberá resolver mañana.",
    "photo": "open",
    "sections": [
      {
        "heading": "Ventas no son lo mismo que caja",
        "body": "<p>Se venden $120: $70 en efectivo, $30 por transferencia y $20 fiados. La venta total es $120; el ingreso de dinero de esas ventas es $100. Si además se cobran $15 de un fiado anterior, las entradas relacionadas con clientes ascienden a $115, pero esos $15 no son una venta nueva. Resta los gastos pagados y separa efectivo de transferencias antes de comparar el resultado con lo que hay en caja.</p>"
      },
      {
        "heading": "Un cierre que se pueda repetir",
        "body": "<ol><li>Compara el total de ventas con los medios de pago.</li><li>Registra abonos y devoluciones por separado.</li><li>Revisa gastos, retiros y movimientos de caja.</li><li>Cuenta efectivo y verifica transferencias.</li><li>Elige los productos críticos para el día siguiente.</li></ol><p>Si una diferencia no se explica, consérvala como diferencia pendiente. No inventes un gasto o ingreso para que el total cuadre.</p>"
      },
      {
        "heading": "Por qué importa el tablero",
        "body": "<p>El objetivo de nuestro dashboard es que una tienda pueda ver estas preguntas en el mismo lugar. En diciembre hemos corregido proyecciones financieras que podían representar un estado desconocido como cero, y la relación entre abonos y reversos. Un indicador útil no solo muestra números: reconoce cuándo no puede confirmarlos.</p>"
      }
    ],
    "sources": [
      [
        "Cambios de integridad financiera v973",
        "https://github.com/jfcarpiopuntocom/friendly-123/pull/1166"
      ]
    ],
    "date": "2026-12-10",
    "dateLabel": "10 de diciembre de 2026"
  }
];
const style=":root{color-scheme:light;--forest:#0a5c3b;--ink:#12161c;--muted:#4a5565;--paper:#fff;--soft:#f1f6f3;--gold:#f5b700;--display:\"Outfit\",-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif;--body:\"Source Sans 3\",-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif;--max:1184px}*{box-sizing:border-box}html{scroll-padding-top:20px}body{margin:0;background:var(--paper);color:var(--ink);font:17px/1.62 var(--body);overflow-wrap:break-word;-webkit-font-smoothing:antialiased}h1,h2,h3,p{margin:0}h1,h2,h3{font-family:var(--display);font-weight:700;letter-spacing:-.035em;line-height:1.13}p{margin:0 0 14px}a{color:var(--forest);text-underline-offset:4px}a:focus-visible,summary:focus-visible{outline:3px solid var(--forest);outline-offset:4px}a:hover{text-decoration-thickness:2px}img{display:block;max-width:100%;height:auto}.skip{position:absolute;left:12px;top:-100px;padding:12px;background:white;color:var(--forest);z-index:10}.skip:focus{top:12px}.wrap{max-width:var(--max);margin:auto;padding:0 28px}.top{background:white;border-bottom:1px solid #d9e0dc}.top .in{max-width:var(--max);margin:auto;padding:12px 28px;display:flex;align-items:center;justify-content:space-between;gap:20px}.brand{display:inline-flex;align-items:center;min-height:44px;flex-shrink:0}.brand img{width:auto;height:36px}.nav-links{display:flex;gap:24px;align-items:center;flex-wrap:wrap}.nav-links a{display:inline-flex;align-items:center;min-height:44px;font-size:15px;font-weight:700;color:var(--muted);text-decoration:none}.nav-links a[aria-current=page]{color:var(--forest);text-decoration:underline}.demo,.action{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:10px 18px;background:var(--forest);color:white;border-radius:10px;font-weight:700;line-height:1.2;text-decoration:none}.demo{font-size:15px;white-space:nowrap}.demo:hover,.action:hover{background:#07442b}.mast{display:flex;align-items:flex-end;justify-content:space-between;gap:28px;padding:32px 0 23px}.mast h1{font-size:clamp(2.15rem,4.2vw,3.35rem);margin:3px 0 9px}.mast .lead{max-width:640px;margin:0;color:var(--muted);font-size:18px}.edition{font-size:15px;color:var(--muted);margin:0 0 7px;white-space:nowrap}.kicker,.meta,figcaption,.footer-meta{font-size:14px;line-height:1.5;color:var(--muted)}.kicker{font-weight:700;color:var(--forest)}.subnav{display:flex;gap:25px;flex-wrap:wrap;margin-bottom:22px}.subnav a{display:inline-flex;align-items:center;min-height:44px;font-weight:700}.feature-grid{display:grid;grid-template-columns:1.45fr 1fr;gap:32px;align-items:start}.feature{min-width:0}.photo{margin:0 0 12px;min-width:0}.photo img{width:100%;aspect-ratio:8/5;object-fit:cover;background:var(--soft);border-radius:12px}.photo figcaption{font-size:12px;margin-top:4px}.feature-main .photo img{aspect-ratio:1.85}.feature-side .photo img{aspect-ratio:1.85}.feature h2{font-size:clamp(1.75rem,3vw,2.45rem);margin:8px 0 12px}.feature-side h2{font-size:clamp(1.5rem,2.5vw,1.95rem)}.feature p:not(.meta):not(.kicker){color:var(--muted);max-width:64ch}.feature h2 a,.entry h3 a{color:var(--ink);text-decoration:none}.feature h2 a:hover,.entry h3 a:hover{color:var(--forest);text-decoration:underline}.section-head{display:flex;align-items:baseline;justify-content:space-between;gap:24px;margin:38px 0 18px}.section-head h2{font-size:clamp(1.65rem,3vw,2.2rem)}.section-head p{color:var(--muted);margin:0;max-width:440px}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:26px 32px}.entry{display:grid;grid-template-columns:minmax(0, .78fr) minmax(0,1fr);gap:16px;min-width:0;align-items:start}.entry .photo{margin:0}.entry .photo img{aspect-ratio:1.18;border-radius:8px}.entry .meta{font-size:14px;margin:0 0 6px;color:var(--forest);font-weight:700}.entry h3{font-size:1.22rem;margin:0 0 9px;letter-spacing:-.018em}.entry p{font-size:16px;line-height:1.5;color:var(--muted);margin:0 0 7px}.entry details,.feature details{margin:0}.entry summary,.feature summary{min-height:44px;display:list-item;width:fit-content;max-width:100%;cursor:pointer;font-weight:700;color:var(--forest);padding:9px 0}.entry details p,.feature details p{padding:4px 0}.permalink{display:inline-flex;min-height:44px;align-items:center;font-weight:700}.journey{margin:36px 0 0;background:var(--soft);padding:25px 28px;border-radius:12px}.journey h2{font-size:1.65rem;margin:0 0 17px}.timeline{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:22px}.timeline strong{display:block;color:var(--forest);font-size:18px}.timeline p{font-size:16px;margin:5px 0;color:var(--muted)}.principle{margin:36px 0 44px;max-width:780px}.principle h2{font-size:1.6rem;margin:0 0 10px}.principle p{color:var(--muted)}.article-wrap{max-width:800px;margin:0 auto;padding:26px 28px 60px}.breadcrumb{display:flex;gap:12px;align-items:center;flex-wrap:wrap;color:var(--muted);font-size:15px;margin-bottom:17px}.breadcrumb a{display:inline-flex;min-height:44px;align-items:center}.article-wrap h1{font-size:clamp(2.1rem,4.7vw,3.2rem);margin:8px 0 16px}.article-wrap .lead{font-size:21px;color:var(--muted);margin:18px 0}.article-wrap .photo{margin:24px 0 30px}.article-wrap .photo img{aspect-ratio:1.85}.article-wrap h2{font-size:clamp(1.45rem,3vw,1.9rem);margin:33px 0 12px}.article-wrap p,.article-wrap li{font-size:19px;line-height:1.7}.article-wrap li{margin-bottom:8px}.article-wrap .meta,.article-wrap .kicker{font-size:15px}.article-wrap .evidence{background:var(--soft);padding:23px;margin-top:30px;border-radius:10px}.evidence h2{margin:0 0 12px;font-size:1.45rem}.evidence ul{margin:0;padding-left:20px}.evidence li{font-size:16px}.related{margin-top:38px}.related a{display:flex;min-height:44px;align-items:center;margin:8px 0}.signal-list{display:grid;gap:10px;margin:10px 0 22px}.signal-list span{display:flex;align-items:center;gap:12px}.signal-list i{width:20px;height:20px;background:var(--signal);border:1px solid var(--ink);flex-shrink:0}.bottom{background:var(--soft)}.bottom .wrap{padding:28px;display:flex;align-items:flex-start;justify-content:space-between;gap:24px;flex-wrap:wrap}.bottom .brand img{height:30px}.footlinks{display:flex;gap:16px;flex-wrap:wrap}.footlinks a{display:inline-flex;align-items:center;min-height:44px}.footer-meta{margin:6px 0}.brand-stripe{display:flex;width:132px;height:5px;margin:0 0 10px}.brand-stripe span{flex:1}.brand-stripe span:nth-child(1){background:#0a5c3b}.brand-stripe span:nth-child(2){background:#f5b700}.brand-stripe span:nth-child(3){background:#c2410c}.brand-stripe span:nth-child(4){background:#b8123c}.brand-stripe span:nth-child(5){background:#12161c}@media(max-width:850px){.top .in{flex-wrap:wrap;gap:8px}.nav-links{order:3;width:100%;gap:18px}.brand img{height:31px}.grid{grid-template-columns:1fr}.entry{grid-template-columns:minmax(0,.65fr) minmax(0,1fr)}}@media(max-width:650px){.wrap,.article-wrap{padding-left:18px;padding-right:18px}.top .in{padding:9px 18px}.nav-links a{font-size:14px}.mast{display:block;padding:24px 0 13px}.mast h1{font-size:2.2rem}.mast .lead{font-size:17px}.edition{margin:0 0 12px}.subnav{gap:6px 18px;margin-bottom:14px}.feature-grid{grid-template-columns:1fr;gap:28px}.feature-main .photo img,.feature-side .photo img{aspect-ratio:1.7}.feature h2{font-size:1.7rem}.section-head{display:block;margin:34px 0 17px}.section-head p{margin-top:6px}.entry{grid-template-columns:minmax(0, .62fr) minmax(0,1fr);gap:12px}.entry h3{font-size:1.13rem}.entry p{font-size:15px}.entry .photo figcaption{font-size:11px}.journey{padding:19px;margin-top:30px}.timeline{grid-template-columns:repeat(2,minmax(0,1fr));gap:17px}.article-wrap p,.article-wrap li{font-size:18px}.bottom .wrap{padding:24px 18px}}@media(max-width:370px){.brand img{height:27px}.demo{padding:10px 12px;font-size:14px}.entry{grid-template-columns:1fr}.entry .photo img{aspect-ratio:1.7}.nav-links{gap:13px}}@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}}";
function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function photoUrl(key,w=800){return "https://images.unsplash.com/"+photos[key].id+"?auto=format&fit=crop&w="+w+"&h="+Math.round(w*.625)+(photos[key].faces?"&crop=faces":"")+"&q=72";}
function photo(key,high=false,sizes="(max-width: 720px) 94vw, 640px"){if(!photos[key])return "";const p=photos[key];return `<figure class="photo"><img src="${esc(photoUrl(key,800))}" srcset="${[480,800,1200].map(w=>esc(photoUrl(key,w))+" "+w+"w").join(", ")}" sizes="${esc(sizes)}" width="800" height="500" alt="${esc(p.alt)}" ${high?'fetchpriority="high"':'loading="lazy"'} decoding="${high?'sync':'async'}" referrerpolicy="no-referrer"><figcaption>Fotografía: <a href="${esc(p.url)}">${esc(p.credit)}${p.credit==="Unsplash"?"":" / Unsplash"}</a></figcaption></figure>`;}
function link(p){return "/blog/"+p.slug+"/";}
function readTime(p){return Math.max(2,Math.ceil(p.sections.map(s=>s.body.replace(/<[^>]*>/g," ")).join(" ").trim().split(/\s+/).length/180));}
function jsonLD(x){return JSON.stringify(x).replace(/</g,"\\u003c");}
function shell(title,desc,canonical,body,article=null){
const data=article?{"@context":"https://schema.org","@type":"BlogPosting",headline:article.title,description:article.description,datePublished:article.date,dateModified:"2026-12-10",inLanguage:"es",mainEntityOfPage:canonical,author:{"@type":"Organization",name:"friendly-123",url:"https://friendly123.com/"},publisher:{"@type":"Organization",name:"friendly-123",url:"https://friendly123.com/"},...(article.photo?{image:[photoUrl(article.photo,1200)]}:{})}:{"@context":"https://schema.org","@type":"Blog",name:"El camino de friendly-123",url:canonical,description:desc,inLanguage:"es",publisher:{"@type":"Organization",name:"friendly-123"}};
return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | friendly-123</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${esc(canonical)}"><meta name="robots" content="index,follow,max-image-preview:large"><meta property="og:type" content="${article?"article":"website"}"><meta property="og:locale" content="es_EC"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${esc(canonical)}">${article?.photo?`<meta property="og:image" content="${esc(photoUrl(article.photo,1200))}"><meta property="og:image:alt" content="${esc(photos[article.photo].alt)}">`:""}<link rel="alternate" type="application/rss+xml" title="Blog de friendly-123" href="/blog/feed.xml"><link rel="icon" href="/icons/favicon-32x32.png"><script type="application/ld+json">${jsonLD(data)}</script><style>${style}</style></head><body><a class="skip" href="#contenido">Saltar al contenido</a><header class="top"><div class="in"><a class="brand" href="/" aria-label="friendly-123 · Inicio"><img src="/blog/assets/logo-0b887213.png" width="720" height="147" alt="friendly-123"></a><nav class="nav-links" aria-label="Navegación principal"><a href="/es/">Inicio</a><a href="/#metodo">5 colores</a><a href="/#pasos">Cómo funciona</a><a href="/blog/"${article?"":' aria-current="page"'}>Blog</a></nav><a class="demo" href="/app/">Probar la app</a></div></header>${body}<footer class="bottom"><div class="wrap"><div><a class="brand" href="/" aria-label="friendly-123 · Inicio"><img src="/blog/assets/logo-0b887213.png" width="720" height="147" alt="friendly-123"></a><p class="footer-meta" lang="en">Stop guessing. Start seeing.</p><p class="footer-meta">Hecho para pequeños negocios. Edición del blog v2.15.</p></div><div class="footlinks"><a href="/blog/">Blog</a><a href="/blog/feed.xml">RSS</a><a href="/blog/sitemap.xml">Mapa del blog</a><a href="/privacy/">Privacidad</a></div></div></footer></body></html>`;
}
function entry(p){return `<article class="entry">${photo(p.photo,false,"(max-width: 370px) 90vw, (max-width: 850px) 35vw, 240px")}<div><p class="meta">${esc(p.category)} / ${readTime(p)} min</p><h3><a href="${link(p)}">${esc(p.title)}</a></h3><p>${esc(p.description)}</p><details><summary aria-label="Ampliar resumen: ${esc(p.title)}">Ampliar resumen</summary><p>${esc(p.preview)}</p><a class="permalink" href="${link(p)}">Leer artículo completo</a></details></div></article>`;}
function home(){const story=posts[0],latest=posts[1];return shell("Blog de friendly-123: del cuaderno al negocio visible","Historias, guías de inventario, ventas, comisiones y fiados para negocios que usan cuaderno y Excel. Avances reales de friendly-123.","https://friendly123.com/blog/",`<main class="wrap" id="contenido" tabindex="-1"><section class="mast"><div><div class="brand-stripe" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span></div><h1>Tu negocio, en color.</h1><p class="lead">Ideas para vender, cobrar y tener el inventario bajo control sin duplicar trabajo entre cuaderno y Excel.</p></div><p class="edition">Julio a diciembre de 2026</p></section><nav class="subnav" aria-label="Temas del blog"><a href="#guias">Guías para tu negocio</a><a href="#historia">Nuestra historia</a><a href="#avances">Avances del producto</a></nav><section class="feature-grid" aria-label="Artículos destacados"><article class="feature feature-main" id="historia">${photo(story.photo,true,"(max-width: 650px) 92vw, 650px")}<p class="kicker">Nuestra historia</p><h2><a href="${link(story)}">De amigable-123 a friendly-123</a></h2><p>De un cuaderno inteligente a una aplicación bilingüe para pequeños comercios. Casi cinco meses de aciertos, problemas reales y aprendizaje.</p><a class="action" href="${link(story)}">Leer nuestra historia</a></article><article class="feature feature-side" id="avances">${photo(latest.photo,false,"(max-width: 650px) 92vw, 450px")}<p class="kicker">Última actualización / 10 dic 2026</p><h2><a href="${link(latest)}">Fiados más claros, cobros más confiables</a></h2><p>Qué cambió en v973: abonos parciales, cuotas exactas y estados de cuenta.</p><details><summary aria-label="Ampliar resumen: ${esc(latest.title)}">Ampliar resumen</summary><p>${esc(latest.preview)}</p><a class="permalink" href="${link(latest)}">Leer artículo completo</a></details><a class="permalink" href="${link(latest)}">Ver avances de la v973</a></article></section><section id="guias" aria-labelledby="guias-title"><div class="section-head"><h2 id="guias-title">Guías para tu negocio</h2><p>Resuelve una tarea concreta, aunque aún no uses friendly-123.</p></div><div class="grid">${posts.filter(p=>p.category==="Guías").map(entry).join("")}</div></section><section class="journey" aria-labelledby="camino"><h2 id="camino">De julio a hoy</h2><div class="timeline"><div><strong>Julio</strong><p>De amigable-123 al primer friendly-123 bilingüe.</p></div><div><strong>Agosto y septiembre</strong><p>Inventario visual e identidad propia.</p></div><div><strong>Octubre y noviembre</strong><p>Migración, acceso, recuperación y comisiones.</p></div><div><strong>Diciembre</strong><p>Fiados, abonos y exactitud financiera.</p></div></div></section><section aria-labelledby="confianza-title"><div class="section-head"><h2 id="confianza-title">Cómo construimos friendly-123</h2><p>Lo que probamos, lo que publicamos y lo que todavía debemos mejorar.</p></div><div class="grid">${posts.filter(p=>p.slug==="datos-locales-y-confianza").map(entry).join("")}</div></section><section class="principle"><h2>Un compromiso con las cuentas claras</h2><p>Publicamos avances verificables, reconocemos las buenas soluciones de otras aplicaciones y no confundimos resultados internos con una comparación directa.</p><a href="/app/" class="action">Explorar la demo</a></section></main>`);}
function articlePage(p){const related=posts.filter(x=>x.slug!==p.slug).sort((a,b)=>Number(b.category===p.category)-Number(a.category===p.category)).slice(0,3);return shell(p.title,p.description,"https://friendly123.com"+link(p),`<main class="article-wrap" id="contenido" tabindex="-1"><nav class="breadcrumb" aria-label="Ruta de navegación"><a href="/blog/">Blog</a><span aria-hidden="true">/</span><span aria-current="page">${esc(p.category)}</span></nav><article><p class="kicker">${esc(p.category)} · ${esc(p.period)}</p><h1>${esc(p.title)}</h1><p class="meta"><time datetime="${p.date}">${esc(p.dateLabel)}</time> · ${readTime(p)} min de lectura · Equipo friendly-123</p><p class="lead">${esc(p.description)}</p>${photo(p.photo,true,"(max-width: 780px) 94vw, 720px")}${p.sections.map(s=>`<section><h2>${esc(s.heading)}</h2>${s.body}</section>`).join("")}${p.sources?.length?`<aside class="evidence" aria-label="Fuentes y evidencia"><h2>Fuentes y evidencia</h2><ul>${p.sources.map(s=>`<li><a href="${esc(s[1])}">${esc(s[0])}</a></li>`).join("")}</ul></aside>`:""}<p style="margin-top:28px"><a class="action" href="/app/">Explorar friendly-123</a></p></article><aside class="related" aria-label="Artículos relacionados"><h2>También te puede servir</h2>${related.map(x=>`<a href="${link(x)}">${esc(x.title)}</a>`).join("")}</aside></main>`,p);}
async function robots(req){
  const headers=new Headers(req.headers);
  for(const k of ["if-none-match","if-modified-since","range","if-range"])headers.delete(k);
  const upstream=await fetch(new Request(req.url,{method:"GET",headers}));
  if(!upstream.ok||!(upstream.headers.get("content-type")||"").includes("text/plain"))return upstream;
  const original=await upstream.text();
  const line="Sitemap: https://friendly123.com/blog/sitemap.xml";
  const body=original.includes(line)||!/^[ \t]*User-agent:/im.test(original)?original:original.trimEnd()+"\n\n"+line+"\n";
  const h=new Headers(upstream.headers);
  for(const k of ["content-length","content-encoding","etag","last-modified","content-md5","digest"])h.delete(k);
  h.set("cache-control","public, max-age=300");
  return new Response(req.method==="HEAD"?null:body,{status:upstream.status,headers:h});
}
function route(req){const u=new URL(req.url),p=u.pathname;if(p==="/robots.txt"&&(req.method==="GET"||req.method==="HEAD"))return robots(req);if(p!=="/blog"&&!p.startsWith("/blog/"))return fetch(req);if(req.method!=="GET"&&req.method!=="HEAD")return new Response("Method not allowed",{status:405,headers:{Allow:"GET, HEAD"}});if(p==="/blog/assets/logo-0b887213.png"){const bytes=Uint8Array.from(atob(canonicalLogo),c=>c.charCodeAt(0));return new Response(req.method==="HEAD"?null:bytes,{headers:{"Content-Type":"image/png","Cache-Control":"public, max-age=31536000, immutable","X-Content-Type-Options":"nosniff"}});}if(p==="/blog")return Response.redirect("https://friendly123.com/blog/"+u.search,308);const h={"Content-Type":"text/html; charset=utf-8","Cache-Control":"public, max-age=300","X-Content-Type-Options":"nosniff","Referrer-Policy":"strict-origin-when-cross-origin","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; img-src 'self' https://images.unsplash.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'","X-Friendly-Blog-Version":"2.15"};
let html,status=200;
if(p==="/blog/sitemap.xml"){h["Content-Type"]="application/xml; charset=utf-8";html='<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://friendly123.com/blog/</loc><lastmod>2026-12-10</lastmod></url>'+posts.map(x=>'<url><loc>https://friendly123.com'+link(x)+'</loc><lastmod>'+x.date+'</lastmod></url>').join("")+'</urlset>';}
else if(p==="/blog/feed.xml"){h["Content-Type"]="application/rss+xml; charset=utf-8";html='<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>friendly-123 · El camino</title><link>https://friendly123.com/blog/</link><description>Guías y avances para pequeños negocios</description><language>es</language>'+posts.map(x=>'<item><title>'+esc(x.title)+'</title><link>https://friendly123.com'+link(x)+'</link><guid isPermaLink="true">https://friendly123.com'+link(x)+'</guid><description>'+esc(x.description)+'</description><pubDate>'+new Date(x.date+'T05:00:00Z').toUTCString()+'</pubDate></item>').join("")+'</channel></rss>';}
else if(p==="/blog/")html=home();
else {const item=posts.find(x=>p===link(x)||p===link(x).slice(0,-1));if(!item){status=404;h["Cache-Control"]="no-store";html=shell("Artículo no encontrado","El artículo no existe.","https://friendly123.com/blog/",'<main class="article-wrap" id="contenido" tabindex="-1"><h1>Artículo no encontrado</h1><p><a href="/blog/">Volver al blog</a></p></main>').replace('content="index,follow,max-image-preview:large"','content="noindex,follow"');}else if(!p.endsWith("/"))return Response.redirect("https://friendly123.com"+p+"/"+u.search,308);else html=articlePage(item);}
return new Response(req.method==="HEAD"?null:html,{status,headers:h});}
export default {fetch:route};
