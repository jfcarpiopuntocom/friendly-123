// friendly123 blog v2.11 · isolated public editorial site · no product data or executable client JS.
const photos={
  "shop": {
    "id": "photo-1777283316113-5ce0e7ce4fb2",
    "alt": "Percheros con prendas de batik en una tienda de artesanía",
    "credit": "Husam El Haq",
    "url": "https://unsplash.com/photos/XncCa4s47Xg"
  },
  "books": {
    "id": "photo-1762831063505-68022b6133a9",
    "alt": "Cuaderno, calculadora, lápiz y gafas sobre una mesa",
    "credit": "Cht Gsml",
    "url": "https://unsplash.com/photos/amZGVqf0cGw"
  },
  "rack": {
    "id": "photo-1767968037382-8eb9c564339f",
    "alt": "Prendas de colores neutros colgadas en una percha de boutique",
    "credit": "Polina Kuzovkova",
    "url": "https://unsplash.com/photos/pt3EBzQcxP0"
  },
  "textile": {
    "id": "photo-1790288025966-f71d9d1f057a",
    "alt": "Textiles y prendas expuestos en una tienda iluminada",
    "credit": "Kellen Riggin",
    "url": "https://unsplash.com/photos/LQ4FDdfYGMQ"
  },
  "cash": {
    "id": "photo-1707902665498-a202981fb5ac",
    "alt": "Persona calculando cuentas con una libreta y calculadora",
    "credit": "Unsplash",
    "url": "https://unsplash.com/photos/LNnmSumlwO4"
  }
};
const posts=[
  {
    "slug": "de-amigable-a-friendly123",
    "title": "De Amigable a friendly-123: un cuaderno que aprendió a ver el negocio",
    "category": "Historia",
    "period": "Julio–diciembre de 2026",
    "description": "La historia de un cuaderno inteligente para pequeños negocios que evolucionó hacia una herramienta bilingüe de inventario, ventas y cuentas.",
    "preview": "No nacimos para reemplazar una caja registradora sofisticada. Nacimos para resolver la pregunta que persigue a quien lleva un negocio en un cuaderno: ¿qué está pasando de verdad con mi mercadería y mi dinero?",
    "photo": "shop",
    "sections": [
      {
        "heading": "Julio: empezar por lo que el comerciante ya sabe",
        "body": "<p>Amigable-123 nació como una manera de organizar lo que antes se dispersaba entre perchas, hojas de cálculo y apuntes. El 14 de julio de 2026 apareció el repositorio de friendly-123 como una evolución bilingüe de esa base. El inglés amplió el horizonte; el español siguió siendo parte de la identidad. La ambición era ayudar a tiendas pequeñas sin exigirles que se convirtieran en especialistas en software.</p>"
      },
      {
        "heading": "Agosto y septiembre: hacer visible el trabajo diario",
        "body": "<p>La idea se fue definiendo alrededor de inventario, ventas, comisiones y señales visuales. En septiembre se consolidó la marca friendly-123 y su lema en inglés, <span lang=\"en\">Stop guessing. Start seeing.</span> No se trata de llenar otra hoja de números: se trata de saber qué hacer cuando uno abre el local.</p>"
      },
      {
        "heading": "Octubre y noviembre: ganar confianza antes que sumar funciones",
        "body": "<p>En octubre decidimos que la entrada histórica de Amigable condujera a friendly-123, manteniendo el acceso en español. Durante noviembre el trabajo se concentró en la confiabilidad del almacenamiento local, el acceso por PIN, la sincronización y las comisiones. Encontramos problemas de lentitud y recuperación en navegadores móviles; no todo el progreso fue lineal.</p><p>Estas dificultades también cambiaron nuestra forma de trabajar: separar experimentos, pruebas de integración y producción, y exigir evidencia antes de atribuir una mejora a la aplicación publicada.</p>"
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
    "photo": "cash",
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
    "photo": "books",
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
    "photo": "rack",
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
    "photo": "textile",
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
    "photo": "cash",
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
    "photo": null,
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
    "photo": "books",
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
const style=":root{color-scheme:light;--white:#fff;--soft:#f5f7f6;--soft-2:#eef3f0;--forest:#0a5c3b;--forest-dark:#07442b;--emerald:#00c87a;--emerald-tint:#e9f8f1;--gold:#f5b700;--orange:#c2410c;--red:#b8123c;--charcoal:#12161c;--muted:#4a5565;--line:#d9e0dc;--font-display:\"Outfit\",-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif;--font-body:\"Inter\",-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif;--max-w:1160px;--max-n:760px}*{box-sizing:border-box}html{scroll-padding-top:16px}body{margin:0;background:var(--white);color:var(--charcoal);font:17px/1.65 var(--font-body);overflow-wrap:break-word;-webkit-font-smoothing:antialiased}a{color:var(--forest);text-decoration-thickness:1.5px;text-underline-offset:4px}a:hover{text-decoration-thickness:2px}a:focus-visible,summary:focus-visible{outline:3px solid var(--forest);outline-offset:4px}img{display:block;max-width:100%;height:auto}header.top{background:var(--white);border-bottom:1px solid var(--line)}header.top .in{max-width:var(--max-w);margin:auto;padding:12px 28px;display:flex;align-items:center;justify-content:space-between;gap:20px}.brand{display:inline-flex;align-items:center;flex-shrink:0;text-decoration:none;min-height:44px}.brand img{width:auto;height:34px;max-width:100%}.nav-links{display:flex;gap:22px;align-items:center;flex-wrap:wrap}.nav-links a{display:inline-flex;min-height:44px;align-items:center;font-weight:600;color:var(--muted);text-decoration:none;font-size:15px}.nav-links a[aria-current=page]{color:var(--forest);text-decoration:underline;text-underline-offset:6px}.demo,.action{display:inline-flex;align-items:center;justify-content:center;min-height:48px;background:var(--forest);color:white;padding:11px 20px;border-radius:10px;font-weight:700;text-decoration:none;line-height:1.2}.demo{min-height:44px;font-size:15px;white-space:nowrap}.demo:hover,.action:hover{background:var(--forest-dark);text-decoration:none}.skip{position:absolute;left:12px;top:-100px;padding:12px;background:var(--white);color:var(--forest);z-index:10}.skip:focus{top:12px}.wrap{max-width:var(--max-w);margin:auto;padding:0 28px}.mast{padding:45px 0 12px}.kicker,.meta,figcaption,.footer-meta{font-size:14px;line-height:1.5;color:var(--muted)}.kicker{font-weight:700;color:var(--forest);letter-spacing:.045em;text-transform:uppercase}h1,h2,h3,p{margin:0}h1,h2,h3{font-family:var(--font-display);color:var(--charcoal);letter-spacing:-.03em;font-weight:800;line-height:1.12}h1{font-size:clamp(2.45rem,5.8vw,4.25rem);margin:13px 0 17px;line-height:1.02}h1 .see{color:var(--forest);display:inline-block;position:relative}h1 .see::after{content:\"\";position:absolute;left:0;right:0;bottom:-.1em;height:4px;background:linear-gradient(90deg,var(--forest) 0 20%,var(--gold) 20% 40%,var(--orange) 40% 60%,var(--red) 60% 80%,var(--charcoal) 80% 100%)}h2{font-size:clamp(1.65rem,3.4vw,2.4rem);margin:12px 0 14px}h3{font-size:1.45rem;line-height:1.23;margin:9px 0 10px}p{margin:0 0 16px}.lead{font-size:clamp(1.06rem,2vw,1.2rem);line-height:1.6;color:var(--muted);max-width:62ch}.hero-band{background:radial-gradient(900px 420px at 85% 0%,#eef7f2 0%,transparent 70%),var(--white)}.hero{display:grid;grid-template-columns:1fr 1fr;gap:45px;align-items:center;padding:18px 0 40px}.hero-copy{min-width:0}.hero .photo{margin:0}.hero h2{font-size:clamp(1.65rem,3vw,2.15rem)}.photo{margin:0 0 13px;min-width:0}.photo img{width:100%;aspect-ratio:8/5;object-fit:cover;background:var(--soft-2);border-radius:14px}.photo figcaption{margin-top:6px;font-size:13px}.subnav{display:flex;gap:24px;flex-wrap:wrap;padding:6px 0 22px}.subnav a{display:inline-flex;align-items:center;min-height:44px;font-weight:700;color:var(--forest)}.section-head{margin:34px 0 20px;max-width:710px}.section-head p{color:var(--muted)}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:38px 34px;padding-bottom:28px}.entry{min-width:0}.entry .photo img{max-height:260px}.entry h3 a{color:var(--charcoal);text-decoration:none}.entry h3 a:hover{text-decoration:underline;color:var(--forest)}.entry .meta{margin-bottom:6px}.entry p{font-size:17px;line-height:1.6}.entry details{margin-top:2px}.entry summary{width:fit-content;max-width:100%;min-height:44px;cursor:pointer;font-weight:700;color:var(--forest);padding:9px 6px 9px 0}.entry details p{padding:8px 12px;background:var(--soft);border-radius:8px}.entry .permalink{display:inline-flex;align-items:center;min-height:44px;font-weight:700}.journey{background:var(--soft);padding:26px 28px;margin:16px 0 36px;border-radius:14px}.journey h2{margin-top:0}.timeline{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:22px}.timeline p{font-size:16px;margin:4px 0;color:var(--muted)}.timeline strong{display:block;font-size:18px;color:var(--forest)}.article-wrap{max-width:var(--max-n);margin:auto;padding:30px 28px 60px}.article-wrap h1{font-size:clamp(2rem,5.5vw,3.25rem);line-height:1.12}.article-wrap .photo{margin:22px 0 30px}.article-wrap h2{margin-top:35px;font-size:clamp(1.45rem,3vw,1.95rem)}.article-wrap p,.article-wrap li{font-size:18px;line-height:1.75}.article-wrap li{padding-left:3px;margin-bottom:8px}.article-wrap .meta{font-size:15px;line-height:1.5}.article-wrap .lead{font-size:20px;color:var(--muted)}.breadcrumb{display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-bottom:18px;font-size:15px;color:var(--muted)}.breadcrumb a{display:inline-flex;align-items:center;min-height:44px}.evidence{background:var(--soft);padding:22px;margin-top:30px;border-radius:14px}.evidence h2{font-size:1.5rem;margin:0 0 12px}.evidence ul{padding-left:20px;margin:0}.evidence li{font-size:16px}.related{margin-top:38px}.related a{display:flex;min-height:44px;align-items:center;margin:7px 0}.signal-list{display:grid;gap:9px;padding:10px 0 20px}.signal-list span{display:flex;align-items:center;gap:12px}.signal-list i{width:20px;height:20px;background:var(--signal);border:1px solid var(--charcoal);flex-shrink:0}.bottom{background:var(--soft);color:var(--charcoal);margin-top:24px}.bottom .wrap{padding:30px 28px;display:flex;gap:25px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap}.bottom .brand img{height:32px}.bottom .footer-meta{color:var(--muted)}.bottom a{min-height:44px;display:inline-flex;align-items:center}.footlinks{display:flex;flex-wrap:wrap;gap:16px}.small-note{font-size:15px;color:var(--muted)}@media(max-width:860px){header.top .in{gap:12px;flex-wrap:wrap}.nav-links{order:3;width:100%;gap:16px}.nav-links a{font-size:14px}.brand img{height:30px}}@media(max-width:720px){.wrap,.article-wrap{padding-left:20px;padding-right:20px}.mast{padding-top:30px;padding-bottom:0}.hero,.grid,.timeline{grid-template-columns:1fr;gap:24px}.hero{padding-top:6px;padding-bottom:24px}.hero .hero-copy{grid-row:1}.journey{padding:22px 18px}.subnav{gap:8px 20px}.grid{gap:32px}header.top .in{padding:9px 20px}.entry .photo img{max-height:none}}@media(max-width:370px){header.top .in{padding-left:14px;padding-right:14px}.brand img{height:26px}.demo{padding:10px 12px;font-size:14px}}@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}}";
function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function photoUrl(key,w=800){return "https://images.unsplash.com/"+photos[key].id+"?auto=format&fit=crop&w="+w+"&h="+Math.round(w*.625)+"&q=72";}
function photo(key,high=false,sizes="(max-width: 720px) 94vw, 640px"){if(!photos[key])return "";const p=photos[key];return `<figure class="photo"><img src="${esc(photoUrl(key,800))}" srcset="${[480,800,1200].map(w=>esc(photoUrl(key,w))+" "+w+"w").join(", ")}" sizes="${esc(sizes)}" width="800" height="500" alt="${esc(p.alt)}" ${high?'fetchpriority="high"':'loading="lazy"'} decoding="async" referrerpolicy="no-referrer"><figcaption>Fotografía: <a href="${esc(p.url)}">${esc(p.credit)}${p.credit==="Unsplash"?"":" / Unsplash"}</a></figcaption></figure>`;}
function link(p){return "/blog/"+p.slug+"/";}
function readTime(p){return Math.max(2,Math.ceil(p.sections.map(s=>s.body.replace(/<[^>]*>/g," ")).join(" ").trim().split(/\s+/).length/180));}
function jsonLD(x){return JSON.stringify(x).replace(/</g,"\\u003c");}
function shell(title,desc,canonical,body,article=null){
const data=article?{"@context":"https://schema.org","@type":"BlogPosting",headline:article.title,description:article.description,datePublished:article.date,dateModified:"2026-12-10",inLanguage:"es",mainEntityOfPage:canonical,author:{"@type":"Organization",name:"friendly-123",url:"https://friendly123.com/"},publisher:{"@type":"Organization",name:"friendly-123",url:"https://friendly123.com/"},...(article.photo?{image:[photoUrl(article.photo,1200)]}:{})}:{"@context":"https://schema.org","@type":"Blog",name:"El camino de friendly-123",url:canonical,description:desc,inLanguage:"es",publisher:{"@type":"Organization",name:"friendly-123"}};
return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | friendly-123</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${esc(canonical)}"><meta name="robots" content="index,follow,max-image-preview:large"><meta property="og:type" content="${article?"article":"website"}"><meta property="og:locale" content="es_EC"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${esc(canonical)}">${article?.photo?`<meta property="og:image" content="${esc(photoUrl(article.photo,1200))}"><meta property="og:image:alt" content="${esc(photos[article.photo].alt)}">`:""}<link rel="alternate" type="application/rss+xml" title="Blog de friendly-123" href="/blog/feed.xml"><link rel="icon" href="/icons/favicon-32x32.png"><script type="application/ld+json">${jsonLD(data)}</script><style>${style}</style></head><body><a class="skip" href="#contenido">Saltar al contenido</a><header class="top"><div class="in"><a class="brand" href="/" aria-label="friendly-123 · Inicio"><img src="/app/img/logo-720.webp" width="2088" height="427" alt="friendly-123"></a><nav class="nav-links" aria-label="Navegación principal"><a href="/es/">Inicio</a><a href="/#metodo">5 colores</a><a href="/#pasos">Cómo funciona</a><a href="/blog/"${article?"":' aria-current="page"'}>Blog</a></nav><a class="demo" href="/app/">Probar la app</a></div></header>${body}<footer class="bottom"><div class="wrap"><div><a class="brand" href="/" aria-label="friendly-123 · Inicio"><img src="/app/img/logo-720.webp" width="2088" height="427" alt="friendly-123"></a><p class="footer-meta" lang="en">Stop guessing. Start seeing.</p><p class="footer-meta">Hecho para pequeños negocios. Edición del blog v2.12.</p></div><div class="footlinks"><a href="/blog/">Blog</a><a href="/blog/feed.xml">RSS</a><a href="/blog/sitemap.xml">Mapa del blog</a><a href="/privacy/">Privacidad</a></div></div></footer></body></html>`;
}
function entry(p){return `<article class="entry">${photo(p.photo,false,"(max-width: 720px) 94vw, 560px")}<p class="meta">${esc(p.category)} · ${esc(p.period)} · ${readTime(p)} min</p><h3><a href="${link(p)}">${esc(p.title)}</a></h3><p>${esc(p.description)}</p><details><summary aria-label="Ampliar resumen: ${esc(p.title)}">Ampliar resumen</summary><p>${esc(p.preview)}</p></details><a class="permalink" href="${link(p)}" aria-label="Leer artículo completo: ${esc(p.title)}">Leer artículo completo</a></article>`;}
function home(){const featured=posts[0];return shell("Blog de friendly-123: del cuaderno al negocio visible","Historias, guías de inventario, ventas, comisiones y fiados para negocios que usan cuaderno y Excel. Avances reales de friendly-123.","https://friendly123.com/blog/",`<main id="contenido" tabindex="-1"><div class="hero-band"><div class="wrap"><section class="mast"><p class="kicker">Cuaderno de campo · julio – diciembre 2026</p><h1>Del cuaderno a<br><span class="see">ver tu negocio.</span></h1><p class="lead">Historias y herramientas para las personas que llevan una tienda, un taller o un pequeño negocio. Menos duplicar números. Más entender qué hacer mañana.</p></section><nav class="subnav" aria-label="Temas del blog"><a href="#historia">Nuestra historia</a><a href="#guias">Guías prácticas</a><a href="#avances">Avances y versiones</a></nav><section class="hero" aria-labelledby="destacado">${photo(featured.photo,true,"(max-width: 720px) 94vw, 560px")}<div class="hero-copy"><p class="kicker">Artículo destacado · nuestra historia</p><h2 id="destacado">${esc(featured.title)}</h2><p>${esc(featured.preview)}</p><a class="action" href="${link(featured)}">Leer la historia</a></div></section></div></div><div class="wrap"><section class="journey" id="historia" aria-labelledby="camino"><h2 id="camino">Una historia que seguimos construyendo</h2><div class="timeline"><div><strong>Julio</strong><p>De Amigable al primer friendly-123 bilingüe.</p></div><div><strong>Agosto–septiembre</strong><p>Inventario visual y una identidad propia.</p></div><div><strong>Octubre–noviembre</strong><p>La migración, acceso, recuperación y comisiones.</p></div><div><strong>Diciembre</strong><p>Fiados, abonos, exactitud y v973.</p></div></div></section><section id="avances" aria-labelledby="avances-title"><div class="section-head"><p class="kicker">Diario de producto</p><h2 id="avances-title">Avances que podemos explicar</h2><p>Lo publicado, lo probado y lo que aún merece trabajo.</p></div><div class="grid">${posts.filter(p=>p.category==="Avances"||p.slug==="datos-locales-y-confianza").map(entry).join("")}</div></section><section id="guias" aria-labelledby="guias-title"><div class="section-head"><p class="kicker">Trabajo real de todos los días</p><h2 id="guias-title">Del cuaderno y Excel a decisiones claras</h2><p>Ideas concretas, aunque todavía no uses friendly-123.</p></div><div class="grid">${posts.filter(p=>p.category==="Guías").map(entry).join("")}</div></section><section class="journey" aria-labelledby="metodo"><h2 id="metodo">Cómo escribimos este blog</h2><p>Publicamos avances verificables, reconocemos las buenas soluciones de otras aplicaciones y distinguimos los resultados internos de una comparación directa. Los ejemplos de negocios son ilustrativos; no exponemos información de clientes.</p><p>¿Quieres conocer la herramienta? <a href="/app/">Explora friendly-123</a>.</p></section></div></main>`);}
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
function route(req){const u=new URL(req.url),p=u.pathname;if(p==="/robots.txt"&&(req.method==="GET"||req.method==="HEAD"))return robots(req);if(p!=="/blog"&&!p.startsWith("/blog/"))return fetch(req);if(req.method!=="GET"&&req.method!=="HEAD")return new Response("Method not allowed",{status:405,headers:{Allow:"GET, HEAD"}});if(p==="/blog")return Response.redirect("https://friendly123.com/blog/"+u.search,308);const h={"Content-Type":"text/html; charset=utf-8","Cache-Control":"public, max-age=300","X-Content-Type-Options":"nosniff","Referrer-Policy":"strict-origin-when-cross-origin","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; img-src 'self' https://images.unsplash.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'","X-Friendly-Blog-Version":"2.12"};
let html,status=200;
if(p==="/blog/sitemap.xml"){h["Content-Type"]="application/xml; charset=utf-8";html='<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://friendly123.com/blog/</loc><lastmod>2026-12-10</lastmod></url>'+posts.map(x=>'<url><loc>https://friendly123.com'+link(x)+'</loc><lastmod>'+x.date+'</lastmod></url>').join("")+'</urlset>';}
else if(p==="/blog/feed.xml"){h["Content-Type"]="application/rss+xml; charset=utf-8";html='<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>friendly-123 · El camino</title><link>https://friendly123.com/blog/</link><description>Guías y avances para pequeños negocios</description><language>es</language>'+posts.map(x=>'<item><title>'+esc(x.title)+'</title><link>https://friendly123.com'+link(x)+'</link><guid isPermaLink="true">https://friendly123.com'+link(x)+'</guid><description>'+esc(x.description)+'</description><pubDate>'+new Date(x.date+'T05:00:00Z').toUTCString()+'</pubDate></item>').join("")+'</channel></rss>';}
else if(p==="/blog/")html=home();
else {const item=posts.find(x=>p===link(x)||p===link(x).slice(0,-1));if(!item){status=404;h["Cache-Control"]="no-store";html=shell("Artículo no encontrado","El artículo no existe.","https://friendly123.com/blog/",'<main class="article-wrap" id="contenido" tabindex="-1"><h1>Artículo no encontrado</h1><p><a href="/blog/">Volver al blog</a></p></main>').replace('content="index,follow,max-image-preview:large"','content="noindex,follow"');}else if(!p.endsWith("/"))return Response.redirect("https://friendly123.com"+p+"/"+u.search,308);else html=articlePage(item);}
return new Response(req.method==="HEAD"?null:html,{status,headers:h});}
export default {fetch:route};
