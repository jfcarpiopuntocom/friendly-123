// friendly123 blog: public-only, no app data, no bindings. Extend posts for future articles.
const posts=[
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
        "body": "<p>Observamos soluciones como <a href=\"https://www.treinta.co/control-de-deudas/\">Treinta</a>, que organiza deudas y abonos por cliente; <a href=\"https://commercy.com.ar/fiados-y-cuenta-corriente\">Commercy</a>, que integra pagos parciales y recibos con la gestión comercial; y <a href=\"https://site.crediado.com/es/\">Crediado</a>, especializada en el control de los fiados.</p><p>Con esta actualización alcanzamos capacidades comparables en el registro de abonos, saldos e historial de clientes. Nuestra apuesta adicional es mejorar la consistencia del cobro cuando hay interrupciones y conservar la trazabilidad de cada corrección. No hemos realizado una prueba comparativa directa de rendimiento o fiabilidad con estas aplicaciones; por eso no afirmamos que seamos superiores.</p>"
      },
      {
        "heading": "Lo que no siempre se ve",
        "body": "<p>Una parte importante de la semana estuvo dedicada a evitar cobros duplicados, recuperar operaciones interrumpidas y mantener coherentes los saldos y el tablero financiero. En pruebas internas específicas, la nueva indexación procesó determinadas consultas financieras hasta 44 veces más rápido que el método anterior. No significa que toda la aplicación sea 44 veces más rápida.</p><p>La versión consolidada superó 59 controles automatizados, incluyendo una suite de 549 pruebas. Después de integrarla, otras 388 pruebas focalizadas aprobaron, y verificamos el despliegue en ambos dominios. Seguimos trabajando en la validación física entre dispositivos.</p>"
      },
      {
        "heading": "Construir con paciencia, mejorar con evidencia",
        "body": "<p>Queremos que friendly-123 sea una herramienta confiable para quienes viven de su negocio. Cada semana compartiremos lo que hayamos mejorado cuando publiquemos una actualización, las aplicaciones de las que aprendemos y los aspectos que todavía podemos perfeccionar.</p><p>Porque una cuenta clara no solo ayuda a cobrar: también ayuda a cuidar la relación con las personas.</p>"
      }
    ]
  }
];
function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function shell(title,desc,canonical,body){
return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | friendly-123</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${esc(canonical)}"><meta property="og:type" content="${canonical.endsWith("/blog/")?"website":"article"}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${esc(canonical)}"><link rel="icon" href="/icons/favicon-32x32.png"><style>*{box-sizing:border-box}body{margin:0;color:#0f1923;background:#fff;font:18px/1.68 Arial,Helvetica,sans-serif}header{background:#0f1923;color:#fff}nav{max-width:920px;margin:auto;padding:18px 24px;display:flex;align-items:center;justify-content:space-between;gap:20px;flex-wrap:wrap}nav a{color:#fff;text-decoration:none;font-weight:bold}nav .brand{color:#efc31a;font-size:24px}main{max-width:760px;margin:0 auto;padding:48px 24px 60px}h1{font-size:clamp(32px,6vw,48px);line-height:1.12;letter-spacing:-.025em;margin:14px 0 20px}h2{font-size:26px;line-height:1.25;margin:36px 0 12px}p{margin:0 0 18px}a{color:inherit;text-decoration-thickness:1px;text-underline-offset:4px}a:focus-visible{outline:3px solid #a07000;outline-offset:4px}small,.meta{font-size:15px;color:#46535d}.lead{font-size:21px;line-height:1.5}.action{display:inline-block;background:#efc31a;color:#0f1923;text-decoration:none;font-weight:bold;padding:12px 18px;margin:14px 0}footer{max-width:760px;margin:auto;padding:12px 24px 35px;font-size:15px;color:#46535d}article{margin:30px 0}article h2{margin-top:8px}a:hover{text-decoration-thickness:2px}@media(max-width:500px){main{padding:32px 20px}body{font-size:17px}}</style></head><body><header><nav aria-label="Navegación"><a class="brand" href="/">friendly-123</a><a href="/blog/">Blog</a><a href="/app/">Abrir app</a></nav></header><main id="contenido">${body}</main><footer>friendly-123 · Stop guessing. Start seeing. · <a href="/">Inicio</a></footer></body></html>`;
}
function route(req){
 const u=new URL(req.url),p=u.pathname;
 if(p!=="/blog"&&!p.startsWith("/blog/"))return fetch(req);
 if(req.method!=="GET"&&req.method!=="HEAD")return new Response("Method not allowed",{status:405,headers:{Allow:"GET, HEAD"}});
 if(p==="/blog")return Response.redirect("https://friendly123.com/blog/"+u.search,308);
 const head={"Content-Type":"text/html; charset=utf-8","Cache-Control":"public, max-age=300","X-Content-Type-Options":"nosniff","Referrer-Policy":"strict-origin-when-cross-origin","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"};
 let html,status=200;
 if(p==="/blog/"){
 html=shell("Blog de friendly-123","Novedades, avances de producto y aprendizajes de cada versión.","https://friendly123.com/blog/",`<h1>El camino de friendly-123</h1><p class="lead">Lo que mejoramos, lo que aprendemos de buenas aplicaciones y lo que nos queda por hacer.</p>${posts.map(x=>`<article><p class="meta"><time datetime="${x.date}">${esc(x.dateLabel)}</time> · ${esc(x.period)}</p><h2><a href="/blog/${x.slug}/">${esc(x.title)}</a></h2><p>${esc(x.description)}</p><a href="/blog/${x.slug}/">Leer artículo</a></article>`).join("")}`);
 }else{
 const item=posts.find(x=>p==="/blog/"+x.slug+"/"||p==="/blog/"+x.slug);
 if(!item){status=404;html=shell("Artículo no encontrado","El artículo no existe.","https://friendly123.com/blog/",'<h1>Artículo no encontrado</h1><p><a href="/blog/">Volver al blog</a></p>');head["Cache-Control"]="no-store";}
 else if(!p.endsWith("/"))return Response.redirect("https://friendly123.com"+p+"/"+u.search,308);
 else html=shell(item.title,item.description,"https://friendly123.com/blog/"+item.slug+"/",`<a href="/blog/">Todos los artículos</a><article><p class="meta"><time datetime="${item.date}">${esc(item.dateLabel)}</time> · ${esc(item.period)}</p><h1>${esc(item.title)}</h1>${item.sections.map(x=>`<section><h2>${esc(x.heading)}</h2>${x.body}</section>`).join("")}<p class="meta">Evidencia técnica: <a href="https://github.com/jfcarpiopuntocom/friendly-123/pull/1166">cambios de la v973</a> y <a href="https://github.com/jfcarpiopuntocom/friendly-123/actions/runs/48475999270">publicación y pruebas</a>.</p><a class="action" href="/app/">Conoce friendly-123</a></article>`);
 }
 return new Response(req.method==="HEAD"?null:html,{status,headers:head});
}
export default {fetch:route};
