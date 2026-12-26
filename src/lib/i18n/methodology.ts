// The methodology page's text (only loaded by /methodology). Every figure here mirrors a
// constant in the code; when one changes, change it here too (see the comments in brackets).

/** A paragraph, a list, or a live table drawn by the page (the condition score's track record). */
export type Block = string | { list: string[] } | { widget: "conditionTrackRecord" };
export interface MethodSection {
  id: string;
  title: string;
  body: Block[];
}
export interface MethodologyText {
  title: string;
  intro: string;
  contents: string;
  updated: string;
  sections: MethodSection[];
}

const es: MethodologyText = {
  title: "Metodología",
  intro:
    "De dónde sale cada número de Investment Edge Platform (IEP) y cómo se calcula. La regla general: cada cifra muestra su fuente y su fecha, un fallo se muestra como fallo (nunca se rellena con datos inventados) y los datos de demostración nunca se mezclan con los reales. Es una herramienta educativa: describe, no recomienda comprar ni vender.",
  contents: "Contenido",
  updated: "Refleja el funcionamiento de la app a diciembre de 2026.",
  sections: [
    {
      id: "sources",
      title: "Fuentes de datos",
      body: [
        {
          list: [
            "SEC EDGAR (dominio público): estados financieros etiquetados en XBRL de cada 10-K y 10-Q, la lista de presentaciones, los formularios 4 de directivos, los documentos 10-K y los «frames» (un dato para todas las empresas a la vez).",
            "Financial Modeling Prep (FMP, con licencia): cotizaciones, precios históricos, valor de mercado, perfil, consenso de analistas, fechas de resultados, bono a 10 años y prima de riesgo. El plan gratuito permite 250 consultas al día.",
            "TradingView: el gráfico interactivo, servido directamente por TradingView dentro de la página.",
          ],
        },
        "Las secciones que usan FMP están detrás del acceso de la beta; las de la SEC son públicas.",
      ],
    },
    {
      id: "condition",
      title: "Estado del negocio (nota del 1 al 10)",
      body: [
        "Lo primero del resumen de cada acción. Una nota del 1 al 10 que dice cómo está el negocio frente a las demás empresas cotizadas de su industria, solo con sus informes a la SEC (ninguna consulta a FMP). No mira el precio: un buen negocio puede estar caro. [lib/condition.ts]",
        "La industria es la más estrecha de su código SIC de la SEC (4, 3 o 2 dígitos) que reúne al menos 10 empresas con cifras. Las cifras son los «frames» de la SEC: el mismo dato para todas las empresas a la vez, así que la empresa y sus pares se miden igual. Cada una entra con el último año fiscal que ha presentado, el mismo que ves en Cifras, y con el balance de su propio cierre: el de junio para una empresa que cierra en junio.",
        "Seis partes, cada una con varias medidas:",
        {
          list: [
            "Rentabilidad: ROIC, margen operativo, margen bruto y margen de flujo de caja libre (ROE y ROA en bancos y aseguradoras; margen operativo, de flujo de caja libre y ROA en REIT).",
            "Crecimiento: ingresos a 1 año y a 2 años (anualizado), BPA y flujo de caja libre a 1 año (BPA y valor contable por acción en financieras).",
            "Solidez financiera: deuda/patrimonio, deuda neta/EBITDA (solo con EBITDA positivo), cobertura de intereses, liquidez corriente y Z de Altman (patrimonio/activos en financieras).",
            "Calidad de caja y beneficios: flujo de caja operativo ÷ beneficio neto (con beneficio positivo), devengos (beneficio neto − flujo de caja operativo, ÷ activos medios) y F de Piotroski. No se aplica a bancos ni aseguradoras: su flujo de caja no es comparable.",
            "Trato al accionista: variación de las acciones diluidas (un salto que parece un split, de 2, 3, 4, 5… veces con un 3 % de margen, no cuenta como dilución), pago en acciones ÷ ingresos, y dividendos más recompras cubiertos con el flujo de caja libre (con el beneficio neto en financieras).",
            "Dirección: de los últimos 4 trimestres de calendario, los que la empresa presentó en ambos años frente al mismo trimestre del año anterior (al menos 3 emparejados): ingresos y margen operativo (beneficio neto en financieras). Un trimestre cuenta como presentado 50 días después de cerrar. El cuarto trimestre suele faltar, porque el 10-K no lo da por separado.",
          ],
        },
        "Cada medida se ordena dentro de la industria (se necesitan al menos 5 valores; las de «mejor cuanto más baja» se invierten): su percentil es la parte de las empresas por debajo, con los empates a medias. Una parte es la media de los percentiles de sus medidas, si al menos la mitad tienen valor, y su nota es su decil dentro de la industria: 1 = el 10 % más flojo, 10 = el 10 % mejor. La nota general es el decil de la media de las partes, si se pudieron medir al menos 4 (o todas las que se aplican, si son menos).",
        "Junto a la nota: el puesto en su industria y la parte de las demás empresas con nota que quedan por debajo. Cada parte abre sus pruebas: el valor de cada medida, la mediana de la industria, su nota y las líneas de los informes de las que salen las cifras (concepto XBRL, formulario, fecha de presentación y periodo, con enlace a la presentación en la SEC).",
        "La nota se guarda cada día que cambia (la nota, una parte, una medida o el último informe de la empresa). Cuando cambia, la tarjeta dice por qué: la parte que más se movió y, dentro de ella, la medida, y si fue por un informe de la propia empresa o porque se movió su industria. Mientras no hay dos registros, compara las cifras anuales de este año con las del anterior. Si cambia la forma de medir, el registro empieza de nuevo: la última vez, en diciembre de 2026, al pasar cada empresa a su propio año fiscal.",
        "El precio va aparte, debajo de una línea, y nunca entra en la nota: dónde está el PER de hoy (precio/ventas sin beneficios; precio/valor contable en financieras) dentro de su propia historia de 5 años, del 1 (la décima parte más barata de su historia) al 10 (la más cara). Usa la cotización en caché de la ficha y los precios guardados: ninguna consulta más.",
        "La nota también está en la lista de tus empresas y en el buscador de acciones (columna, orden y mínimo), y en Cifras › Lado a lado para dos empresas. Describe; no recomienda comprar ni vender.",
      ],
    },
    {
      id: "condition-track-record",
      title: "Historial de la nota",
      body: [
        "Para saber si la nota dice algo, se recalcula para años pasados (hasta 6 antes del año anterior al de referencia, sin la dirección: no se guardan trimestres tan antiguos) y se mira qué pasó al año siguiente en las cifras, nunca en el precio de la acción: la mediana del crecimiento de los ingresos, la parte de empresas con pérdidas y la mediana del cambio del margen operativo. Una nota necesita al menos 20 empresas para mostrar sus cifras. [lib/conditionData.ts]",
        { widget: "conditionTrackRecord" },
        "Límites: solo cuentan las empresas que siguen cotizando hoy, así que las que quebraron o se vendieron no están (sesgo de supervivencia, que favorece a las notas bajas). Es una descripción del pasado, no una predicción.",
      ],
    },
    {
      id: "filing-watch",
      title: "Vigilancia de informes",
      body: [
        "En los Informes de cada acción: una ficha por cada informe de los dos últimos años (10-K, 10-Q, 20-F, 40-F), cada aviso de presentación tardía y cada 8-K con una señal de alerta, más las ventas agrupadas de directivos y las salidas de grandes accionistas 13F. Todo sale de la SEC (ninguna consulta a FMP). Una señal es un motivo para leer el informe, no un veredicto. [lib/filingWatch.ts]",
        "Las señales de alerta:",
        {
          list: [
            "Reexpresión: un 8-K con el punto 4.02 (ya no debe confiarse en estados financieros anteriores).",
            "Cambio de auditor: un 8-K con el punto 4.01.",
            "Presentación tardía: un formulario NT 10-K, NT 10-Q o NT 20-F.",
            "Duda sobre la continuidad: una frase del informe que la afirma («substantial doubt… going concern»). No cuentan la descripción de la norma («evaluamos si…»), las hipótesis («podría», «si») ni las dudas ya resueltas («alleviated»). Se muestra la frase tal cual.",
            "Debilidad material: una frase que dice que la hay, o que los controles «no fueron eficaces». No cuentan la definición, las hipótesis, «ninguna debilidad material» ni las ya corregidas. Se muestra la frase tal cual.",
            "Dilución: acciones diluidas un 5 % o más por encima del mismo periodo un año antes (cifras XBRL del propio informe, ajustadas por splits).",
            "Beneish M por encima de −1,78 o Altman Z en zona de riesgo (por debajo de 1,81; Z″ por debajo de 1,10), en el año que reporta un 10-K. Son las mismas puntuaciones de Cifras › Lo esencial. Un crecimiento rápido de las ventas, por sí solo, sube la M.",
            "Directivos vendiendo a la vez: al menos 3 directivos distintos vendiendo en el mercado (código S del Form 4) en 30 días o menos, sin contar las ventas de planes 10b5-1, que se programan meses antes. Los periodos que se solapan son un solo grupo.",
            "Grandes accionistas que salen: de los 10 mayores accionistas 13F del trimestre anterior, los que vendieron todo o más de la mitad. Los informes 13F llegan hasta 45 días después del trimestre.",
          ],
        },
        "Las comparaciones de cada informe: sus cifras (ingresos, resultado operativo, beneficio neto, flujo de caja operativo y libre, acciones diluidas) frente al mismo periodo un año antes; las frases sobre perspectivas del MD&A («esperamos», «prevemos», «guidance»…) frente al mismo formulario anterior: nuevas, con otras cifras y las que ya no están (dos frases son la misma si comparten la mayoría de sus palabras, la misma medida que la lectura de los 10-K usa para los riesgos); y las frases sobre demandas (demandas colectivas, derivadas, «se presentó una demanda»…) que no estaban en el informe anterior.",
        "El texto de cada 10-K y 10-Q se lee una vez y se guarda; si la SEC no responde, se intenta de nuevo pasadas 6 horas. Al abrir la ficha se lee el informe más reciente si nadie lo había leído; los demás, la tarea de vigilancia.",
        "La tarea de vigilancia comprueba las empresas que alguien sigue (lista, cuaderno u operaciones), las menos recientes primero, tres veces los días laborables. Envía a tu teléfono, si tienes los avisos activados, cada ficha nueva y cada señal nueva de los últimos 14 días, una vez. La primera vez que comprueba una empresa solo anota lo que hay. Límite: Vercel ejecuta nuestras tareas solo a horas fijas, así que un aviso llega en unas horas desde la presentación, no en minutos.",
        "Límites: las frases se buscan con reglas, no se entienden; una señal puede faltar si el informe la redacta de otra forma, y la ficha enlaza siempre al informe para leerlo entero. La muestra de demostración no grabó el texto de los informes ni los Form 4. Las empresas que presentan muchísimos documentos (folletos de emisión, por ejemplo) tienen en la lista reciente de la SEC menos de dos años: la cronología lo dice y empieza donde empieza la lista.",
      ],
    },
    {
      id: "management",
      title: "Gestión: a dónde fue el dinero",
      body: [
        "En Cifras › Gestión: los diez últimos años fiscales del estado de flujos de caja de los 10-K (XBRL), sin ninguna consulta a FMP. Cada barra es un año: inversión en activos (capex), adquisiciones (netas de la caja adquirida), dividendos y recompras, apiladas; la línea sobre cada barra es el flujo de caja operativo del año. Una línea que la empresa no etiqueta cuenta como cero en las sumas (una empresa sin dividendos no los etiqueta) y la tabla la muestra como «—». Las cifras proyectadas o de los últimos cuatro trimestres no entran. [lib/management.ts, lib/quant/capital.ts]",
        "Las frases suman los años con flujo de caja operativo: qué parte de ese flujo fue a cada uso, la deuda a largo plazo tomada menos la devuelta, y lo que queda (flujo + deuda neta − usos), que se quedó como caja, inversiones financieras u otros usos que estas líneas no nombran. Si es negativo, se pagó con caja, con ventas de inversiones o con acciones nuevas.",
        "Las tres medidas de eficiencia:",
        {
          list: [
            "Rentabilidad del dinero reinvertido (ROIIC), en los últimos 5 años: el aumento del beneficio operativo después de impuestos (NOPAT = resultado operativo × (1 − tipo efectivo del año)) del primer al último año, dividido entre lo reinvertido en los años siguientes al primero (capex + adquisiciones − amortización). El tipo efectivo es impuesto ÷ beneficio antes de impuestos, entre 0 % y 50 %; si no se puede leer, 21 %. Sin reinversión neta positiva no hay rentabilidad que medir y se dice.",
            "Número de acciones al año: el cambio compuesto anual de las acciones diluidas, del primer al último año con dato. Negativo: las recompras superaron a las acciones emitidas (dilución neta de recompras).",
            "Paga en acciones ÷ flujo de caja libre: la paga en acciones sumada sobre los años, dividida entre el flujo de caja libre (operativo − capex) de los mismos años. Al lado, las recompras como múltiplo de la paga en acciones: por encima de 1, las recompras compensaron con creces las acciones dadas al personal.",
          ],
        },
        "Cada fórmula se comprueba contra scripts/reference/quant_reference.py (biblioteca estándar de Python). Son medidas, no notas: una rentabilidad alta sobre poca reinversión, o un año de una gran adquisición, pueden moverla mucho; cada medida dice los años que cubre.",
      ],
    },
    {
      id: "segments",
      title: "Segmentos y regiones",
      body: [
        "En Cifras › Segmentos: los ingresos tal como la empresa los desglosa, de hasta diez años y por trimestre. Cada 10-K y 10-Q se lee una vez de su propio XBRL en sec.gov (los datos de empresa de la SEC no traen dimensiones), sin ninguna consulta a FMP, y lo que desglosa se guarda. La primera vez que se abre una empresa, los informes van llegando del más nuevo al más antiguo y la página dice cuántos faltan. [lib/segments.ts, lib/segmentHistory.ts, lib/segmentsData.ts]",
        "Tres cortes, cuando los informes los dan: segmentos (us-gaap:StatementBusinessSegmentsAxis), regiones (srt:StatementGeographicalAxis) y líneas de producto (srt:ProductOrServiceAxis), y el beneficio operativo de cada segmento. Para que las líneas sumen el total sin contar nada dos veces, informe por informe:",
        {
          list: [
            "Una línea que es la suma de otras (un subtotal) se quita.",
            "Las partidas de conciliación (corporativo, eliminaciones) van en gris debajo de los segmentos, salvo las que solo repiten la suma de los miembros o el total.",
            "Si aún suman más que el total, se busca el conjunto de líneas que lo iguala (a menos de un 0,5 %); las demás son otra forma de cortar los mismos ingresos. Si ningún conjunto lo iguala, las líneas se solapan y la página lo dice.",
            "Lo que ninguna línea nombra aparece como «Sin repartir en estas líneas» cuando pasa del 0,5 % del total. Si a una línea le falta la cifra de un año, esa parte se deja vacía en vez de contarla como sin repartir.",
          ],
        },
        "Las empresas cambian lo que cuentan en cada línea, y cada informe vuelve a dar el año anterior con las líneas nuevas. Eso permite saber si dos informes miden lo mismo:",
        {
          list: [
            "Si dos informes dan el mismo período con menos de un 1 % de diferencia, miden igual y la línea sigue.",
            "Si difieren más, la línea se corta ahí: el gráfico no la une, la tabla lo marca con un borde discontinuo y la página da las dos cifras del mismo período, la de antes y la de ahora.",
            "Las variaciones comparan siempre dos cifras medidas igual, nunca a través de un corte.",
            "Una línea con otro nombre es la misma si repite las cifras de la anterior.",
          ],
        },
        "El cuarto trimestre es el año menos sus primeros nueve meses, y un trimestre que solo se da acumulado es la diferencia de dos acumulados; los dos llevan un asterisco. Los nombres son los del propio informe; los países, en tu idioma.",
      ],
    },
    {
      id: "company-kpis",
      title: "Las cifras que la empresa da en palabras",
      body: [
        "El crecimiento de un producto o el número de clientes suele estar solo en el texto del informe, sin etiqueta. En Cifras › Segmentos, esas cifras se leen del texto de los 10-K y 10-Q de los últimos cinco años, y del comunicado de resultados que cierra cada año. Se leen con reglas fijas, sin IA: cada cifra guarda la frase de la que sale y la abre en el informe. [lib/companyKpis.ts, lib/companyKpisData.ts]",
        {
          list: [
            "Se leen las frases que nombran algo, dicen que subió, bajó o se mantuvo frente al año anterior y dan el porcentaje; y el importe, si está en la misma frase.",
            "También las filas de tablas que cuentan cosas (personas, tiendas, suscriptores), solo si la propia fila cuadra con la variación que da.",
            "Se dejan fuera los acumulados, las variaciones sobre el trimestre anterior, las listas que acaban en «respectively», los costos y las líneas de los estados financieros, que tienen su cifra exacta.",
            "Un nombre con dos variaciones distintas en el mismo informe se deja fuera: no se sabe a cuál se refiere.",
            "Un nombre es una línea cuando aparece en al menos tres informes. Si la empresa dice que lo renombró, la línea sigue con un corte que lo cuenta.",
          ],
        },
        "Las variaciones son las que da la empresa, redondeadas como las escribe. No todas las empresas dan cifras así; cuando no hay ninguna que se repita, la página lo dice.",
      ],
    },
    {
      id: "metric-charts",
      title: "Gráficos de cifras y tableros",
      body: [
        "Cualquier línea de Cifras se puede ver en un gráfico, hasta cinco a la vez, por año, trimestre o últimos 12 meses. Las cifras son las mismas de la tabla que tiene debajo y cada una abre el informe del que sale. [lib/metricSeries.ts, lib/lineChart.ts]",
        {
          list: [
            "Un gráfico tiene una sola escala. Una línea en otra unidad (dólares junto a un porcentaje) no se dibuja; se puede leer todo como variación.",
            "Las empresas cierran el año en meses distintos: cada punto está en su propia fecha de cierre y, al señalar un momento, cada línea dice su período más cercano.",
            "Donde falta una cifra o la empresa cambia la medida, la línea se interrumpe. Nunca se une.",
          ],
        },
        "Un tablero guarda qué se compara, no las cifras: cada vez que lo abres se leen los informes más nuevos, y un gráfico con un período que no habías visto lo dice una vez.",
      ],
    },
    {
      id: "promises",
      title: "Promesas frente a resultados",
      body: [
        "En Cifras › Gestión, al final: lo que el penúltimo 10-K dijo que la empresa esperaba, frente a lo que presenta el último. Sin ninguna consulta a FMP. [lib/promises.ts, lib/promisesData.ts]",
        "Las perspectivas salen del MD&A del 10-K anterior (una petición a la SEC, una vez por informe): las frases que dicen que la empresa espera, prevé o anticipa algo, sin las de política contable (valor razonable, deterioro, impuestos diferidos, normas ASC), con las que nombran algo medible primero y hasta 30, en el orden del informe. Los resultados son las cifras del año que cubre el último 10-K frente al año anterior (ingresos, márgenes, resultado operativo, beneficio, BPA, I+D, flujo de caja, capex, recompras, dividendos, acciones) y los ingresos por segmento y región del mismo informe.",
        "Como las perspectivas son texto, Claude las cruza con las cifras, solo cuando lo pides (cuesta dinero) y una vez por informe. Cada afirmación tiene que citar la frase en la que se basa y, salvo que las cifras no puedan decirlo, las cifras con las que se comprobó; una afirmación que no cita lo que le dimos se descarta. La página muestra junto a cada una la frase tal como se presentó (en inglés) y las cifras con su fuente.",
        {
          list: [
            "Se cumplió: las cifras muestran lo que se esperaba.",
            "No se cumplió: muestran lo contrario o claramente menos.",
            "En parte: solo una parte.",
            "No se puede saber: ninguna cifra dada lo dice (por ejemplo, el margen de un solo producto); se dice qué cifra haría falta.",
          ],
        },
        "Es una lectura de IA y puede equivocarse; por eso cada afirmación enseña en qué se basa. No hay una nota ni un recuento de cuántas veces cumple la dirección, y nada de esto es una recomendación.",
      ],
    },
    {
      id: "glance",
      title: "Lo que dicen los datos",
      body: [
        "Cinco frases que el plan guiado de «Mi tesis» te ofrece como puntos a favor o en contra, cada una medida igual que en el resto de la app, nunca con reglas fijas del tipo «un PER bajo es bueno»:",
        {
          list: [
            "Calidad: las pruebas de Buffett (alta, media o baja; ver más abajo).",
            "Crecimiento, rentabilidad y deuda: el último año fiscal frente a su industria (mismo código SIC de la SEC). Tercio superior, medio o inferior. Crecimiento = ingresos (BPA en bancos y aseguradoras); rentabilidad = ROIC (ROE en financieras); deuda = deuda a largo plazo ÷ patrimonio (patrimonio ÷ activos en financieras).",
            "Valoración: el PER de hoy (precio/ventas si no hay beneficios; precio/valor contable en financieras) frente a su propia historia de 5 años. Por debajo o por encima de su media significa a más de una desviación estándar.",
          ],
        },
        "Si falta un dato para juzgar algo, esa frase no aparece.",
      ],
    },
    {
      id: "prices",
      title: "Precios y el límite diario",
      body: [
        "La cotización se guarda en caché 15 minutos con el mercado abierto, 60 minutos cuando ya se usó el 80 % de las consultas del día y 6 horas con el mercado cerrado. Los históricos se guardan 1 hora; perfil, fechas de resultados y datos de empresa, 24 horas; tipos de interés, 12 horas.",
        "Si FMP no puede dar un precio (límite diario, acción fuera del plan), la ficha se abre igual y muestra, en este orden: el último precio guardado, el último cierre diario o «sin precio», siempre diciendo cuál es y por qué.",
        "Cuando FMP responde que se alcanzó el límite, la app deja de preguntar 10 minutos. Una acción fuera del plan se recuerda 24 horas y un símbolo inexistente 6 horas, para no gastar consultas repitiendo la misma pregunta.",
        "Las líneas de 3 meses de tus empresas salen de los cierres diarios guardados: no gastan consultas, porque la actualización después del cierre renueva cada día las acciones que usas. Una acción que nunca se guardó se pide la primera vez (como mucho 4 por visita) y las demás muestran «—» hasta esa actualización.",
        "Los mayores movimientos de todo el mercado (las acciones que más suben y más bajan según FMP) solo se piden al abrirlos y se guardan una hora: como mucho 2 consultas por hora. En el modo demo no se muestran, porque necesitan precios reales.",
      ],
    },
    {
      id: "statements",
      title: "Estados financieros",
      body: [
        "Salen de los datos XBRL que cada empresa presenta a la SEC: hasta 10 años y sus trimestres. El cuarto trimestre no se presenta por separado: se calcula como el año fiscal menos los nueve meses acumulados, y las cifras calculadas se marcan. Los datos por acción (BPA) nunca se calculan restando.",
        "TTM = suma de los últimos cuatro trimestres (los saldos del balance son los del último trimestre). Las cifras por acción y el número de acciones se reexpresan tras un split, solo cuando la propia SEC confirma el split.",
        "Comprobaciones automáticas: beneficio bruto = ingresos − costo de ventas, y activos ≈ pasivos + patrimonio. Cada columna enlaza al documento original y al visor XBRL de la SEC.",
      ],
    },
    {
      id: "ratios",
      title: "Ratios",
      body: [
        "Cada ratio tiene una sola definición en toda la app: la tabla de Cifras › Ratios, los gráficos, la nota de salud del negocio, el screener, los comparables y las comprobaciones de una tesis leen la misma. Una prueba automática falla si dos pantallas dan valores distintos para la misma empresa y el mismo período. [lib/metrics.ts, lib/metricsAgree.test.ts]",
        {
          list: [
            "Márgenes: beneficio bruto, operativo, neto y flujo de caja libre, cada uno ÷ ingresos.",
            "Flujo de caja libre = flujo de caja operativo − inversiones en activo fijo (capex).",
            "ROIC = beneficio operativo × (1 − 21 %) ÷ (patrimonio + deuda a largo plazo). El 21 % es el tipo federal de EE. UU., para comparar empresas con el mismo criterio.",
            "ROE = beneficio neto ÷ patrimonio; ROA = beneficio neto ÷ activos; deuda/patrimonio = deuda a largo plazo ÷ patrimonio. Los saldos son los del cierre del período.",
            "Deuda neta = deuda a largo plazo + deuda que vence en un año − efectivo − inversiones a corto plazo.",
            "Las variaciones solo se calculan desde una cifra positiva: después de una pérdida no hay porcentaje que diga algo.",
          ],
        },
        "Una empresa con patrimonio negativo no tiene ROE, ROIC ni deuda/patrimonio (se muestran como «—»). Los ratios que no encajan con un banco, una aseguradora o un REIT se dejan fuera y la página dice cuáles. Los que necesitan doce meses de beneficio (ROIC, ROE, ROA, deuda neta/EBITDA…) no se muestran por trimestre.",
        "La comparación con el sector usa las mismas empresas que la nota: el nivel más estrecho del código SIC de la SEC (4, 3 o 2 dígitos) con al menos 10 empresas con cifras, cada una con su último año fiscal presentado. Solo acompaña al último año: al lado de un año anterior compararía dos años distintos.",
      ],
    },
    {
      id: "quality",
      title: "Calidad: las pruebas de Buffett",
      body: [
        "Se usan los últimos 10 años de informes anuales; una prueba necesita al menos 5 años, si no queda «sin datos». Para empresas en general:",
        {
          list: [
            "ROIC de al menos 15 % en el 80 % de los años.",
            "Margen bruto mediano de al menos 40 %, con el último año como mucho 5 puntos por debajo.",
            "BPA que crece en al menos el 70 % de los años.",
            "Flujo de caja libre de al menos el 80 % del beneficio neto, sumando los años.",
            "Capex de como mucho el 50 % del beneficio neto, sumando los años.",
            "Deuda a largo plazo que se paga con 4 años o menos del beneficio medio de los últimos 3.",
            "Intereses de como mucho el 15 % del beneficio operativo.",
            "Al menos un 1 % menos de acciones diluidas que al principio del periodo (recompras).",
          ],
        },
        "Bancos: ROE ≥ 12 % y ROA ≥ 1 % en el 80 % de los años, crecimiento del BPA y del valor contable por acción, y recompras. Aseguradoras: lo mismo sin el ROA. Los REIT no se puntúan: por la depreciación, su beneficio no refleja la caja que generan.",
        "Nivel: «alta» si supera al menos el 75 % de las pruebas que se pudieron juzgar, «media» desde el 50 %, «baja» por debajo; «pocos datos» si se juzgaron menos de 4.",
      ],
    },
    {
      id: "health-scores",
      title: "Chequeos de salud: Piotroski, Altman y Beneish",
      body: [
        "En Cifras › Lo esencial, tres puntuaciones clásicas de los últimos cinco ejercicios, calculadas con los 10-K. Cada una muestra sus componentes por año y enlaza el 10-K del que sale cada año. Señalan qué revisar; no son una recomendación. [lib/forensic.ts]",
        {
          list: [
            "Piotroski F (Piotroski 2000), de 0 a 9: un punto por rentabilidad sobre activos positiva, flujo de caja operativo positivo, rentabilidad mayor que el año anterior, flujo de caja mayor que el beneficio, menos deuda a largo plazo sobre activos medios (o sin deuda), mayor ratio de liquidez, no más acciones diluidas, mayor margen bruto y mayor rotación de activos. Lo que mide es la mejora frente al año anterior; 8–9 es alta y 0–1 baja, como en el estudio.",
            "Altman Z (Altman 1968) para fabricantes (SIC 2000–3999): 1,2 × capital circulante ÷ activos + 1,4 × beneficios retenidos ÷ activos + 3,3 × beneficio operativo ÷ activos + 0,6 × valor de mercado ÷ pasivo + 1,0 × ventas ÷ activos; por encima de 2,99 zona segura, por debajo de 1,81 zona de riesgo. El valor de mercado es el cierre del último día hábil del ejercicio (FMP, el mismo historial de 5 años que Valoración) × las acciones de la portada del 10-K o 10-Q, ajustadas por splits. Para el resto, Z″ (Altman, Hartzell y Peck 1995): 6,56, 3,26, 6,72 y 1,05 × patrimonio ÷ pasivo, sin ventas ni precios; por encima de 2,6 segura, por debajo de 1,1 de riesgo.",
            "Beneish M (Beneish 1999, ocho variables): −4,84 + 0,92 DSRI + 0,528 GMI + 0,404 AQI + 0,892 SGI + 0,115 DEPI − 0,172 SGAI + 4,679 TATA − 0,327 LVGI. Por encima de −1,78 se parece a las empresas descubiertas manipulando en el estudio. Una empresa que crece muy deprisa puede pasar el umbral solo por sus ventas, por eso se dice qué componente la sube más. Los devengos son (beneficio neto − flujo de caja operativo) ÷ activo total (Beneish, Lee y Nichols 2013); la calidad de activos usa el activo corriente y el inmovilizado material neto.",
          ],
        },
        "Una cifra que falta deja ese año en blanco y dice cuál es; nunca cuenta como cero. Si el informe no etiqueta el pasivo total, se calcula como activo total − patrimonio y se indica. No se calculan para bancos ni aseguradoras. En la demo no hay precios reales, así que la Z original de los fabricantes (NVDA, KO) dice que necesita precios. Las fórmulas se comprueban contra scripts/reference/forensic_reference.py, escrito aparte a partir de los artículos.",
      ],
    },
    {
      id: "valuation",
      title: "Valoración",
      body: [
        "Múltiplos de hoy = valor de mercado (FMP) ÷ la última cifra TTM presentada a la SEC. Su historia de 5 años usa el valor de mercado a fin de cada mes (precio de cierre ajustado × acciones de la SEC); solo se muestra si las acciones de la SEC están a menos de un 10 % de las de la cotización (si no, suele haber varias clases de acciones). «Barato/caro frente a sí misma» significa más de una desviación estándar por debajo o por encima de su media de 5 años, nunca frente a otras empresas.",
        "Supuestos del DCF inverso: 5 años de proyección. El crecimiento parte del crecimiento anual de los ingresos de los últimos 5 años (limitado entre −5 % y 25 %) y baja hasta el 2,5 % perpetuo; márgenes y proporciones son los TTM de hoy; el capex converge a la depreciación; el impuesto es el tipo efectivo (máximo 35 %, o 21 % si no hay dato). El coste de capital usa el bono a 10 años y la prima de riesgo de FMP, una beta frente al S&P 500 (SPY, mensual) y el coste de la deuda = intereses ÷ deuda. El valor terminal es de crecimiento perpetuo o un múltiplo EV/EBITDA (el de hoy, entre 4 y 40). Todo valor por defecto que no sale de datos se marca como convención y se puede cambiar.",
        "DCF inverso: busca el crecimiento anual de los ingresos que hace que el DCF dé exactamente el precio de hoy, con el resto de supuestos por defecto, y lo compara con lo que la empresa creció de verdad.",
        "Comparables: empresas cotizadas de la misma industria (código SIC de tres dígitos) con ingresos dentro de 10 veces los de la empresa; luego las de la misma industria hasta 100 veces, y después el grupo SIC de dos dígitos; o las que elijas. Valor de mercado = acciones en circulación de la portada del último informe a la SEC × precio (si la empresa no publica un total, beneficio neto ÷ BPA diluido del año fiscal). Solo damos la mediana, el rango P25–P75 y el valor implícito de un múltiplo cuando al menos 4 comparables tienen el dato.",
      ],
    },
    {
      id: "dcf-scenarios",
      title: "Tu DCF: pesimista, base y optimista",
      body: [
        "En Valoración › DCF, tres versiones de los próximos cinco años, cada una con su probabilidad. Cambias cinco cifras por escenario (crecimiento del año 1, margen operativo del año 5, tasa de reinversión, crecimiento terminal y probabilidad) y una tasa de descuento común; los valores se recalculan al momento en el navegador, sin llamadas nuevas. [lib/dcfScenarios.ts]",
        {
          list: [
            "Cifras iniciales del base: el crecimiento anual de los ingresos de los últimos 5 años (con los límites del DCF inverso), el margen operativo TTM y la reinversión TTM = (capex − amortizaciones) ÷ beneficio operativo después de impuestos, entre 0 % y 100 %.",
            "Pesimista y optimista: el año de menor y mayor crecimiento de los últimos cinco 10-K (entre −30 % y 60 %) y el menor y mayor margen operativo. Con menos de tres años, ±5 puntos de crecimiento y ±3 de margen, marcados como convención. El pesimista nunca supera al base y el optimista nunca queda por debajo.",
            "Crecimiento terminal 2 %, 2,5 % y 3 %; probabilidades 25 %, 50 % y 25 %. Son convenciones, y se dice.",
            "Cada año: el crecimiento baja en línea recta hasta el terminal en el año 5; el margen va en línea recta del de hoy al del año 5; flujo de caja libre = beneficio operativo × (1 − impuesto) × (1 − reinversión). Descuento al WACC a mitad de cada año y valor terminal de crecimiento perpetuo.",
          ],
        },
        "No hay valor si el crecimiento terminal iguala o supera el WACC, si una cifra está fuera de rango o si las probabilidades no suman 100 %; se dice cuál y por qué, nunca se rellena. La tabla de sensibilidad mueve el WACC y el crecimiento terminal ±1 punto alrededor del escenario base. El motor se comprueba contra scripts/reference/dcf_reference.py: el DCF inverso y el directo coinciden, y un flujo constante da la fórmula cerrada de la perpetuidad. Guardar el valor ponderado lo escribe en tu cuaderno como valor razonable de tipo DCF, con los supuestos como nota.",
      ],
    },
    {
      id: "earnings",
      title: "Próximos resultados",
      body: [
        "Próximos resultados: la fecha que lista FMP (puede ser provisional hasta que la empresa la anuncie). Si FMP no puede responder, se estima con la SEC: 52 semanas después de la publicación de resultados (8-K, apartado 2.02) del mismo trimestre del año anterior, y se indica como estimación.",
        "En la página de inicio, «Hoy» muestra tus empresas con resultados en los próximos 14 días. La fecha de FMP solo se pide para las que la SEC sitúa a 21 días o menos (una consulta al día por empresa, la misma que usa su ficha); si FMP no la da, se muestra la estimación de la SEC, indicada como tal.",
      ],
    },
    {
      id: "quarter",
      title: "El trimestre en resumen",
      body: [
        "El último trimestre se compara con el mismo trimestre del año anterior (lo justo en negocios estacionales) y con el trimestre anterior. Los márgenes cambian en puntos; las cifras en porcentaje, y solo entre dos cifras positivas: desde o hacia pérdidas se muestra «—», porque un porcentaje ahí no significa nada. Enlaza al informe y a la nota de resultados (el primer 8-K con apartado 2.02 en los 75 días siguientes al cierre).",
      ],
    },
    {
      id: "thesis-kpis",
      title: "Cifras del negocio en una tesis",
      body: [
        "Una tesis puede vigilar una cifra del negocio y avisar cuando cruza el límite que pongas (debe mantenerse por encima o por debajo). Se calcula con los informes de la empresa a la SEC: los últimos 12 meses hasta el último 10-Q (la suma de cuatro trimestres seguidos), o el último año fiscal cuando ningún trimestre es más reciente (un 10-K). Se comprueba en cada revisión de tus tesis y cambia cuando la empresa presenta un informe nuevo; cada informe que cruza el límite da su propio aviso, con la cifra, tu límite, el periodo y un enlace al informe. [lib/kpis.ts]",
        {
          list: [
            "Crecimiento de ingresos: ingresos de los últimos 12 meses ÷ los de los 12 meses un año antes − 1.",
            "Margen bruto, operativo y de flujo de caja libre: beneficio bruto (o ingresos − coste de ventas), resultado operativo y flujo de caja operativo − inversión en activos, entre los ingresos.",
            "ROIC: resultado operativo × (1 − 21 %) ÷ (patrimonio + deuda a largo plazo), igual que en Ratios.",
            "Cambio en acciones diluidas: media ponderada de acciones diluidas del último trimestre (o año) frente al mismo periodo un año antes, ajustada por splits.",
            "Deuda neta ÷ EBITDA: (deuda a largo plazo + deuda a corto plazo − caja − inversiones a corto plazo) ÷ (resultado operativo + amortizaciones). La deuda a largo plazo y la caja son obligatorias; las otras dos se suman cuando el informe las tiene.",
          ],
        },
        "Si falta una cifra, o la base es cero o negativa (un EBITDA negativo, por ejemplo), no se rellena: la tesis dice qué falta y conserva el aviso anterior hasta el próximo informe. Los porcentajes se comparan con un decimal y los múltiplos con dos, como se muestran.",
      ],
    },
    {
      id: "insiders",
      title: "Directivos (formulario 4)",
      body: [
        "Se leen los formularios 4 de los últimos 12 meses (las enmiendas se ignoran para no contar dos veces). Compras = compras en el mercado (código P). Ventas discrecionales = ventas (código S) fuera de un plan 10b5-1; las ventas planificadas se muestran aparte. Concesiones, ejercicios de opciones, retenciones y regalos se cuentan como «otras». El valor = acciones × precio, cuando el formulario lo indica.",
        "Los formularios se leen poco a poco (con un límite de tiempo por visita); mientras quedan por leer, la cifra se marca como «parcial». Se revisa de nuevo cada 6 horas.",
      ],
    },
    {
      id: "screener",
      title: "Buscador de acciones",
      body: [
        "El último año fiscal que cada empresa ha presentado (de los «frames» de la SEC), con el balance de su propio cierre y las mismas fórmulas que en cada acción. El tamaño es la posición de la empresa en la lista de la SEC, ordenada por valor de mercado. Los datos se renuevan a diario y se guardan 6 horas.",
        "Puntuaciones por factor: calidad (ROIC, margen bruto y operativo, Piotroski F), crecimiento (ingresos, BPA y flujo de caja libre) y solidez financiera (deuda sobre patrimonio, mejor cuanto menor, y Altman Z″). Cada medida se convierte en percentil dentro de la industria de la empresa (código SIC de 4 dígitos; de 3 o 2 si informan menos de 10 empresas): la parte de empresas con una cifra menor, contando los empates como media. Una medida necesita al menos 5 empresas con cifra; un factor es la media de sus percentiles si tiene al menos la mitad. La compuesta es la media de los factores con los pesos que elijas (0 a 3); a una empresa sin alguno de los factores ponderados no se le da.",
        "Piotroski F y el crecimiento del flujo de caja libre leen también el año anterior. Altman Z″ usa el patrimonio contable para todas las empresas, porque el buscador no tiene precios. Valor y momento necesitarían el precio de cada empresa, así que no están entre las puntuaciones. Bancos y aseguradoras no tienen puntuaciones: sus medidas no aplican.",
        "Valor y momento, solo para tus empresas (las que sigues, tienes o investigas, cuyos cierres diarios guardamos): la rentabilidad por beneficio es el beneficio neto ÷ el valor de mercado y la del flujo de caja libre, (flujo de caja operativo − inversión en activos) ÷ el valor de mercado, con el año de la SEC del buscador; el valor de mercado son las acciones de la portada del informe a la SEC × el último cierre guardado, como en los comparables. Bancos y aseguradoras no tienen rentabilidad del flujo de caja libre. El momento es la rentabilidad desde hace 252 sesiones hasta hace 21, sin el último mes (Jegadeesh y Titman, 1993); necesita un año de cierres. Con precios de demo no se calcula nada.",
      ],
    },
    {
      id: "reader",
      title: "Lector de informes",
      body: [
        "Se descarga el documento 10-K de la SEC y se extrae su texto: se descarta el contenido oculto (XBRL), los encabezados y pies de página y el índice. Cada sección (Item 1 Negocio, Item 1A Riesgos, Item 7 Análisis de la dirección) se localiza por su encabezado; como el índice y las referencias también lo nombran, se elige el encabezado seguido de más texto. Las secciones muy largas se cortan y lo dicen.",
        "Comparación de riesgos: se comparan los títulos en negrita o cursiva de cada riesgo con los del 10-K anterior. Igual = mismo texto; reformulado = la mayoría de las palabras en común; nuevo = sin parecido; retirado = del año anterior sin pareja. Un riesgo «nuevo» puede ser un tema antiguo redactado de otra forma.",
      ],
    },
    {
      id: "ai",
      title: "Explicado con IA",
      body: [
        "Claude (Anthropic) escribe tres apartados (el último trimestre, a favor y en contra) a partir de una lista numerada de datos que ya mostramos: el trimestre frente al año anterior (10-Q o 10-K de la SEC) y las cinco líneas de «Lo que dicen los datos». No recibe noticias ni otras fuentes.",
        "Cada frase debe citar los números de los datos en los que se apoya; las que no citan ninguno de los datos dados se descartan. La explicación se escribe una vez por empresa, idioma y conjunto de datos, y se vuelve a escribir solo cuando una nueva presentación cambia los datos. La IA puede equivocarse: cada cifra enlaza a su fuente para comprobarla. No es una recomendación.",
      ],
    },
    {
      id: "chart",
      title: "Soportes y resistencias",
      body: [
        "Zonas de precio donde la acción giró varias veces en los últimos 2 años (máximos y mínimos locales agrupados), más las referencias que muchos siguen: rango de 52 semanas y medias de 50 y 200 sesiones. Son descriptivas: dicen dónde pasó algo, no dónde va a pasar.",
      ],
    },
    {
      id: "yours",
      title: "Tus datos",
      body: [
        {
          list: [
            "Mi tesis (tesis, puntos a favor y en contra, valor razonable, notas): se guarda en la base de datos, ligado a tu invitación de la beta. Cada cambio de valor razonable queda registrado con el precio de ese momento.",
            "Tesis vivas: una tesis abierta con stop, objetivo, valor razonable, fecha de revisión o condiciones propias se vigila al abrir la app, tres veces con el mercado abierto y una después del cierre, en días hábiles (precio de Financial Modeling Prep con su hora; «Lo que dicen los datos», informes y fechas de resultados de la SEC). El stop y el objetivo se juzgan según lo que esperas (que suba o que baje); el valor razonable, cuando el precio lo cruza desde el lado en que estaba al guardarlo (si lo pusiste por debajo del precio, te avisamos si baja hasta él). Una alerta salta una vez mientras su condición se cumple, no se repite en 24 horas y se apaga cuando deja de cumplirse. Si un dato no está disponible, lo decimos y no apagamos ni inventamos alertas. Al cerrar una tesis se guardan el resultado, lo aprendido y el precio de ese momento. Si activas los avisos en un teléfono o navegador, cada alerta nueva te llega también allí (Web Push; no guardamos más que la dirección que da tu navegador para recibirlos).",
            "Las empresas que sigues, los indicadores del gráfico y las búsquedas guardadas: en tu cuenta, iguales en todos tus dispositivos. La primera vez que un dispositivo se sincroniza, lo que ya tenía guardado se suma a lo de tu cuenta, sin perder nada. Sin conexión se guardan en el navegador y se suben después.",
            "En cada navegador: acciones vistas recientemente y pares elegidos en Comparables.",
          ],
        },
      ],
    },
    {
      id: "position-size",
      title: "Cuánto arriesgar (tamaño de la posición)",
      body: [
        "En el plan de cada acción (Mi tesis: el paso «Cuánto arriesgar» del plan guiado, y debajo del plan guardado): cuántas acciones dan su entrada y su stop con una regla, con el valor de la posición, el dinero en riesgo, la parte de tu dinero y, si el plan tiene objetivo, lo que ganaría ahí, en tu moneda. [lib/sizer.ts]",
        {
          list: [
            "Stop: el de tu plan, o n veces el ATR (14 sesiones) desde la entrada, con n = 2 por defecto, que puedes llevar al plan. El ATR sale del historial diario de 5 años que comparten Valoración y el plan guiado, y solo se pide al elegir esta regla.",
            "Parte fija: el % de tu dinero que aceptas perder si se alcanza el stop.",
            "Kelly: entero, medio (por defecto) o un cuarto, con la tasa de acierto y el ratio ganancia/pérdida que escribas, o con los de tus operaciones cerradas cuando haya al menos 20. Por encima de un 25 % de tu dinero en riesgo se avisa: Kelly toma esas probabilidades como exactas.",
            "Si las probabilidades no favorecen la idea (Kelly ≤ 0), no dimensiona nada y lo dice. Una posición de más de una cuarta parte de tu dinero se señala como concentrada.",
          ],
        },
        "Las fórmulas se comprueban con valores publicados: el ejemplo de la moneda de Thorp (60 % a la par: Kelly 20 %) y el ATR de referencia calculado aparte en Python. Es aritmética, no una recomendación.",
      ],
    },
    {
      id: "risk",
      title: "Rentabilidad y riesgo",
      body: [
        "Estas fórmulas sostienen las herramientas de cartera y tamaño de posición. Son cálculos sobre precios pasados: describen lo que pasó, no predicen lo que pasará.",
        {
          list: [
            "Rentabilidad de un periodo: precio ÷ precio anterior − 1. Tasa anual compuesta (CAGR): (valor final ÷ valor inicial)^(1 ÷ años) − 1.",
            "Un año son 252 sesiones de mercado.",
            "Volatilidad anual: desviación típica muestral (n − 1) de las rentabilidades diarias × √252.",
            "Sharpe: (rentabilidad media − tipo sin riesgo del periodo) ÷ su desviación típica × √252. Sortino: lo mismo, pero dividiendo por la desviación de los periodos por debajo del tipo sin riesgo (Sortino y Price, contando todos los periodos).",
            "Caída máxima: la mayor caída desde un máximo anterior, y cuánto duró desde ese máximo hasta recuperarlo (o hasta hoy, si no se ha recuperado).",
            "Beta: covarianza con el índice ÷ varianza del índice, en los mismos periodos. Correlación de Pearson, de −1 a 1.",
            "Valor en riesgo (VaR) al 95 %: la pérdida que no se superó en el 95 % de los periodos. Histórico: el percentil 5 de las rentabilidades, interpolado como PERCENTILE.INC de Excel; necesita al menos 20 observaciones. Paramétrico: supone una distribución normal con la media y la desviación de la muestra. El VaR condicional (CVaR) es la pérdida media más allá del VaR.",
            "Tamaño de posición: fracción fija (cuenta × % en riesgo ÷ distancia de la entrada al stop, redondeado hacia abajo y nunca más de lo que la cuenta puede pagar); stop por ATR (entrada ∓ n × el rango verdadero medio de las últimas 14 sesiones); criterio de Kelly, f* = p − (1 − p) ÷ b.",
            "Indicadores: media simple; media exponencial (α = 2 ÷ (n + 1), empezando por la media simple); RSI con el suavizado de Wilder.",
            "Tu cartera frente a SPY y QQQ (el resumen de la página de inicio): tu resultado desde la primera operación es lo que tienes hoy, más lo que te dieron tus ventas, menos lo que costaron tus compras, con comisiones. Para compararlo se pone el mismo dinero en el fondo (el método de Long y Nickels): cada compra compra el fondo con los mismos dólares al cierre de ese día y cada venta vende los mismos dólares; si una venta saca más de lo que el fondo tenía entonces, o una operación es anterior a los 5 años de precios guardados, se dice y no se compara. Solo precios: los dividendos no se cuentan en ningún lado. El reparto por industria usa el código SIC de cada empresa en la SEC.",
          ],
        },
        "Cuando un cálculo no tiene sentido (pocos datos, una serie que no se mueve, una entrada imposible) se dice por qué y no se muestra ningún número. Cada fórmula se comprueba contra valores publicados (por ejemplo, el ejemplo de Kelly de Thorp) o calculados aparte con la biblioteca estándar de Python.",
      ],
    },
    {
      id: "portfolio-risk",
      title: "Riesgo de la cartera",
      body: [
        "En /portfolio: cuánto se mueven tus posiciones, juntas y frente al mercado, con los cierres diarios del almacén de precios (los mismos del gráfico). Tus posiciones son tus acciones de hoy, tras los splits; también puedes probar las empresas que sigues a partes iguales. Periodo de 1, 3 o 5 años. [lib/portfolioRisk.ts]",
        {
          list: [
            "Días: solo los que todas las posiciones tienen cierre, dentro del periodo. Si una empezó a cotizar (o a guardarse) más tarde, el periodo empieza con ella y se dice. Hacen falta al menos 60 rentabilidades diarias. Una posición sin precios guardados queda fuera de todas las cifras y se nombra.",
            "Pesos: lo que vale cada posición al último cierre, fijos durante todo el periodo; la rentabilidad de la cartera cada día es la suma de pesos × rentabilidades.",
            "Volatilidad, beta frente a SPY, caída máxima, VaR y CVaR al 95 %: las fórmulas de «Rentabilidad y riesgo». A 10 días, el VaR histórico usa todos los tramos de 10 días seguidos (solapados); el normal escala la media por 10 y la dispersión por √10.",
            "Parte del riesgo de cada posición: peso × su covarianza con la cartera ÷ la varianza de la cartera (la asignación de Euler; suman 100 %, y una posición que cubre a las demás puede ser negativa).",
            "Correlación: Pearson entre las rentabilidades diarias de cada par, en los mismos días.",
            "El abanico de un año: 5.000 caminos de 252 días, cada día sacado al azar de los días del periodo (bootstrap con reposición), con una semilla fija para que los mismos datos den lo mismo. Se muestran los percentiles 5, 50 y 95 cada mes y la parte de caminos que terminan perdiendo algo o más de un 10, 20 o 30 %. Conserva la forma de los días reales (colas, asimetría) pero no su orden: no es una previsión.",
            "Tu resultado frente a SPY y QQQ no se repite aquí: está en el resumen de la cartera de la página de inicio (ver arriba).",
          ],
        },
        "Las fórmulas se comprueban con una cartera de referencia calculada aparte en Python (la varianza de la matriz igual a la de la serie, las partes del riesgo, el VaR a 10 días, la caída máxima y la rentabilidad ponderada por tiempo con compras, ventas y un split), y el bootstrap con un caso de solución exacta (±1 % al día: una binomial). Coste en FMP: ninguno con las series ya guardadas; como mucho 4 primeras cargas por consulta para una empresa nunca guardada.",
      ],
    },
    {
      id: "backtester",
      title: "Backtester",
      body: [
        "En /backtest: una regla sencilla probada con precios diarios pasados del almacén de precios (los mismos del gráfico), sobre tus empresas, las primeras 50 de un filtro guardado o 15 fondos amplios y sectoriales. La prueba se calcula en tu navegador. [lib/quant/backtest.ts, lib/backtestLab.ts]",
        {
          list: [
            "Sin mirar al futuro: la regla decide con el cierre de un día y opera en la apertura del siguiente. La regla solo ve los días hasta el que decide; una prueba que pidiera un día posterior se detiene con un error (lo comprueba un test).",
            "Reglas: medias móviles (mantiene la empresa mientras la media rápida de cierres está por encima de la lenta), RSI de Wilder (compra por debajo de un nivel, vende por encima de otro), ruptura (compra si un cierre supera el máximo de los N cierres anteriores, vende si cae bajo el mínimo de los M anteriores) y momentum (cada 21 días de mercado, las K empresas con mejor rentabilidad de 6 o 12 meses, a partes iguales). Los indicadores usan los días con precio de cada empresa.",
            "Tamaño: en las tres primeras reglas cada empresa tiene una parte igual del dinero (1 ÷ número de empresas) mientras la regla la mantiene; el resto queda en efectivo, sin intereses. Los ajustes de menos del 1 % no se operan. Se admiten fracciones de acción.",
            "Stop-loss y take profit: se miran con el cierre frente al precio medio de compra y se venden en la apertura siguiente. Tras uno, la empresa no vuelve a comprarse hasta que la regla dé una entrada nueva (o, en momentum, hasta el siguiente reequilibrio).",
            "Costes, activados por defecto: comisión fija por operación + puntos básicos sobre el importe, y deslizamiento: se compra a la apertura × (1 + d) y se vende a la apertura × (1 − d). Las ventas van antes que las compras, y una compra nunca gasta más efectivo del que hay.",
            "Cifras: crecimiento anual compuesto (años = días naturales ÷ 365,25), Sharpe y Sortino con rentabilidades diarias, tipo sin riesgo 0 % y 252 días al año, caída máxima desde un pico, operaciones ganadoras (resultado > 0) y la media de ganadoras y perdedoras, tiempo invertido (la media de la parte del dinero en empresas), rotación (la mitad de lo comprado y vendido ÷ el valor medio ÷ los años). SPY: comprado al cierre del primer día de la prueba y mantenido.",
            "Fuera de muestra (walk-forward): se elige entre unos pocos ajustes por el mejor Sharpe en 504 días (dos años), se opera con esa elección los 126 días siguientes (seis meses) y se avanza 126 días. Solo esos tramos de seis meses, encadenados en una prueba, dan el resultado; las cifras de los dos años de elección se muestran al lado solo para comparar.",
            "Sesgo de supervivencia: las empresas son las de hoy. Las que quebraron, fueron compradas o dejaron de cumplir el filtro no están, así que el resultado probablemente es mejor que el de una prueba que solo pudiera conocer lo que cotizaba entonces. Solo precios: sin dividendos, ni para la regla ni para SPY.",
          ],
        },
        "El motor se comprueba con una operación calculada a mano con comisiones y deslizamiento (verificada en Python), un test que intenta mirar el día siguiente y debe fallar, y que añadir días después de una fecha no cambia nada antes de ella. Los resultados pasados no predicen los futuros. Coste en FMP: ninguno con las series ya guardadas; como mucho 4 primeras cargas por consulta para una empresa nunca guardada.",
      ],
    },
    {
      id: "institutions",
      title: "Inversores institucionales (13F)",
      body: [
        "Informes SEC › Instituciones muestra quién tiene la acción según los conjuntos de datos del Formulario 13F de la SEC (dominio público). Todo gestor con 100 millones de dólares o más en acciones cotizadas en EE. UU. declara lo que tenía al cierre de cada trimestre, en 45 días. La SEC publica lo recibido en periodos de tres meses (del 1 de junio al 31 de agosto están las posiciones al 30 de junio), unas semanas después de cerrar cada periodo: las cifras llegan con meses de retraso y la página dice de qué trimestre son, cuándo vencía el plazo y cuándo se publicó el conjunto. [lib/thirteenF.ts, lib/institutionsData.ts]",
        {
          list: [
            "Qué declaraciones cuentan: para cada gestor, su última declaración completa del trimestre (una enmienda de tipo «restatement» la reemplaza) más las enmiendas que añaden posiciones presentadas después. Los avisos (13F-NT) no tienen posiciones. Las declaraciones tardías de un trimestre que llegan en el periodo siguiente no se incluyen.",
            "Qué se suma: acciones (SH) tal como se declaran, sin opciones (put o call) ni importes de principal (bonos); varias líneas de un gestor para el mismo valor se suman. Gestores que comparten decisiones sobre una posición pueden declararla cada uno, así que los totales pueden contar dos veces las mismas acciones; por eso no damos un porcentaje de las acciones en circulación.",
            "Cambios: frente al trimestre anterior, gestores que entraron (no la tenían), que salieron (ya no declaran ninguna), que subieron o bajaron su número de acciones. Un gestor nuevo entre los mayores aparece como «Nueva». Si el trimestre anterior no está cargado, no se muestra ningún cambio.",
            "CUSIP: las declaraciones identifican los valores por CUSIP, no por ticker. Lo tomamos de las listas de entregas fallidas (fails-to-deliver) de la SEC, que dan los dos; un ticker que no aparece en las últimas no se puede buscar, y la página lo dice.",
            "Carga: un proceso diario lee el conjunto de datos de la SEC por partes (su índice, las dos tablas pequeñas y la de posiciones descomprimida al vuelo) y guarda solo las empresas que alguien sigue, tiene o analiza; un trimestre por ejecución. Si un conjunto no se puede leer, el trimestre queda marcado como no disponible y la página lo dice en vez de presentar el anterior como el último. No gasta llamadas a FMP.",
          ],
        },
      ],
    },
    {
      id: "limits",
      title: "Límites",
      body: [
        "Los datos XBRL a veces faltan o cambian de etiqueta entre años; cuando no hay dato se muestra «—» y nunca se rellena. El texto de los informes se extrae automáticamente: ante cualquier duda, manda el documento original, enlazado en cada sección. Nada de esto es una recomendación de inversión.",
      ],
    },
  ],
};

const en: MethodologyText = {
  title: "Methodology",
  intro:
    "Where every number in Investment Edge Platform (IEP) comes from and how it's calculated. The general rule: every figure shows its source and time, a failure is shown as a failure (never filled with made-up data) and demo data is never mixed with real data. It's an educational tool: it describes, it doesn't recommend buying or selling.",
  contents: "Contents",
  updated: "Describes how the app works as of December 2026.",
  sections: [
    {
      id: "sources",
      title: "Data sources",
      body: [
        {
          list: [
            "SEC EDGAR (public domain): XBRL-tagged financial statements from every 10-K and 10-Q, the list of filings, insiders' Form 4s, 10-K documents and “frames” (one figure for every company at once).",
            "Financial Modeling Prep (FMP, licensed): quotes, price history, market value, profile, analyst consensus, earnings dates, the 10-year Treasury and the equity risk premium. The free plan allows 250 calls a day.",
            "TradingView: the interactive chart, served by TradingView directly inside the page.",
          ],
        },
        "Sections that use FMP sit behind the beta access; SEC ones are public.",
      ],
    },
    {
      id: "condition",
      title: "Business condition (a score from 1 to 10)",
      body: [
        "The first thing on each stock's overview. A score from 1 to 10 that says how the business stands against the other listed companies in its industry, from its SEC filings alone (no FMP calls). It doesn't look at the price: a strong business can be expensive. [lib/condition.ts]",
        "The industry is the narrowest level of its SEC SIC code (4, 3 or 2 digits) with at least 10 companies with figures. The figures are the SEC's frames: the same figure for every company at once, so the company and its peers are measured the same way. Each one enters with the latest fiscal year it has filed, the same one you see in Numbers, and with the balance sheet of its own year end: June's for a company that closes in June.",
        "Six parts, each with several measures:",
        {
          list: [
            "Profitability: ROIC, operating margin, gross margin and free cash flow margin (ROE and ROA for banks and insurers; operating margin, free cash flow margin and ROA for REITs).",
            "Growth: revenue over 1 year and over 2 years (a year), EPS and free cash flow over 1 year (EPS and book value per share for financials).",
            "Financial strength: debt/equity, net debt/EBITDA (only with positive EBITDA), interest cover, current ratio and Altman Z (equity/assets for financials).",
            "Cash and earnings quality: operating cash flow ÷ net income (with positive income), accruals (net income − operating cash flow, ÷ average assets) and Piotroski F. Doesn't apply to banks and insurers: their cash flows aren't comparable.",
            "Treatment of shareholders: the change in diluted shares (a jump that looks like a split, of 2, 3, 4, 5… times within 3%, isn't counted as dilution), stock-based pay ÷ revenue, and dividends plus buybacks covered by free cash flow (by net income for financials).",
            "Direction: of the last 4 calendar quarters, those the company reported in both years against the same quarter a year before (at least 3 matched): revenue and operating margin (net income for financials). A quarter counts as reported 50 days after it ends. The fourth quarter is often missing, because the 10-K doesn't report it on its own.",
          ],
        },
        "Each measure is ranked within the industry (at least 5 values are needed; lower-is-better ones are turned round): its percentile is the share of companies below it, ties counting half. A part is the average of its measures' percentiles, when at least half of them have a value, and its score is its decile within the industry: 1 = the weakest 10%, 10 = the strongest 10%. The headline score is the decile of the parts' average, when at least 4 parts could be measured (or all that apply, when fewer).",
        "Beside the score: its place in the industry and the share of the other scored companies below it. Each part opens its evidence: each measure's value, the industry median, its score and the filing lines the figures came from (XBRL concept, form, filing date and period, linked to the filing at the SEC).",
        "The score is recorded each day it changes (the score, a part, a measure or the company's newest filing). When it moves, the card says why: the part that moved most and, within it, the measure, and whether a filing of the company's own did it or its industry moved. Until there are two records, it compares this year's annual figures with last year's. When the way of measuring changes the record starts again: last in December 2026, when each company moved to its own fiscal year.",
        "Price sits apart, below a rule, and never enters the score: where today's P/E (price/sales without profits; price/book for financials) sits in its own 5-year history, from 1 (the cheapest tenth of its history) to 10 (the dearest). It reads the stock page's cached quote and the stored prices: no extra calls.",
        "The score is also in your companies list and in the stock screener (a column, a sort and a minimum), and in Numbers › Side by side for two companies. It describes; it doesn't recommend buying or selling.",
      ],
    },
    {
      id: "condition-track-record",
      title: "The score's track record",
      body: [
        "To see whether the score says anything, it is recomputed for past years (up to 6 before the year before the reference year, without direction: quarters aren't kept that far back) and checked against what happened the next year in the figures, never in the share price: median revenue growth, the share of companies with a loss and the median change in operating margin. A score needs at least 20 companies before its figures are shown. [lib/conditionData.ts]",
        { widget: "conditionTrackRecord" },
        "Limits: only companies still listed today are counted, so those that went bust or were bought are missing (survivorship bias, which flatters the low scores). It describes the past; it isn't a forecast.",
      ],
    },
    {
      id: "filing-watch",
      title: "Filing watch",
      body: [
        "In each stock's Filings: a card for every report of the last two years (10-K, 10-Q, 20-F, 40-F), every late-filing notice and every 8-K with a red flag, plus insiders' clustered selling and large 13F holders leaving. All of it comes from the SEC (no FMP calls). A red flag is a reason to read the filing, not a verdict. [lib/filingWatch.ts]",
        "The red flags:",
        {
          list: [
            "Restatement: an 8-K with item 4.02 (earlier financial statements should no longer be relied on).",
            "Change of auditor: an 8-K with item 4.01.",
            "Filed late: a form NT 10-K, NT 10-Q or NT 20-F.",
            "Going-concern doubt: a sentence in the report that states it (“substantial doubt… going concern”). Not counted: the accounting standard's description (“we evaluate whether…”), hypotheticals (“could”, “if”) and doubts stated as resolved (“alleviated”). The sentence is shown as written.",
            "Material weakness: a sentence saying there is one, or that controls “were not effective”. Not counted: the definition, hypotheticals, “no material weakness” and ones already remediated. The sentence is shown as written.",
            "Dilution: diluted shares up 5% or more on the same period a year before (the report's own XBRL figures, adjusted for splits).",
            "Beneish M above −1.78, or Altman Z in its distress zone (below 1.81; Z″ below 1.10), for the year a 10-K reports. The same scores as in Business › Highlights. Fast sales growth alone pushes M up.",
            "Insiders selling together: at least 3 different insiders selling on the open market (Form 4 code S) within 30 days, leaving out sales under 10b5-1 plans, which are set up months before. Overlapping windows are one cluster.",
            "Large holders out: of the 10 largest 13F holders a quarter before, those that sold everything or more than half. 13F reports arrive up to 45 days after the quarter.",
          ],
        },
        "Each report's comparisons: its figures (revenue, operating income, net income, operating and free cash flow, diluted shares) against the same period a year before; the outlook sentences in its MD&A (“we expect”, “we anticipate”, “guidance”…) against the same form before it: new, with other figures, and no longer there (two sentences are the same when they share most of their words, the measure the 10-K reader uses for risks); and the sentences about lawsuits (class actions, derivative suits, “a complaint was filed”…) that weren't in the report before.",
        "Each 10-K and 10-Q's text is read once and kept; when the SEC doesn't answer, it's tried again after 6 hours. Opening the card reads the newest report if nobody has; the watch job reads the rest.",
        "The watch job checks the companies someone follows (list, notebook or trades), least recently checked first, three times on weekdays. If your alerts are on, it sends each new card and each new red flag of the last 14 days to your phone, once. The first time it checks a company it only records what's there. Limit: Vercel runs our jobs only at fixed times, so an alert arrives within hours of the filing, not minutes.",
        "Limits: the sentences are found by rules, not understood; a flag can be missed when a report words it differently, and every card links to the filing to read in full. The demo sample didn't record reports' text or Form 4s. Companies that file a great deal (prospectus supplements, for instance) have less than two years in the SEC's recent list: the timeline says so and starts where the list starts.",
      ],
    },
    {
      id: "management",
      title: "Management: where the cash went",
      body: [
        "In Numbers › Management: the last ten fiscal years of the cash-flow statement in the 10-Ks (XBRL), with no FMP calls. Each bar is a year: capital spending (capex), acquisitions (net of the cash acquired), dividends and buybacks, stacked; the line across each bar is the year's operating cash flow. A line the company doesn't tag counts as zero in the sums (a company that pays no dividend tags none) and the table shows it as “—”. Projected figures and the last four quarters are left out. [lib/management.ts, lib/quant/capital.ts]",
        "The sentences add up the years with operating cash flow: the share of that cash that went to each use, the long-term debt taken on less the debt repaid, and what's left (cash flow + net debt − uses), which stayed as cash, financial investments or uses these lines don't name. When it's negative, the difference was paid from cash, sales of investments or new shares.",
        "The three efficiency measures:",
        {
          list: [
            "Return on money reinvested (ROIIC), over the last 5 years: the rise in after-tax operating profit (NOPAT = operating income × (1 − the year's effective tax rate)) from the first year to the last, divided by what was reinvested in the years after the first (capex + acquisitions − depreciation). The effective rate is tax ÷ pretax income, kept within 0–50%; 21% when it can't be read. Without positive net reinvestment there's no return to measure, and the page says so.",
            "Share count, a year: the compound yearly change in diluted shares from the first year with a figure to the last. Negative: buybacks outran the shares issued (dilution net of buybacks).",
            "Stock pay ÷ free cash flow: stock pay summed over the years, divided by free cash flow (operating − capex) over the same years. Beside it, buybacks as a multiple of stock pay: above 1, buybacks more than offset the shares given to staff.",
          ],
        },
        "Each formula is checked against scripts/reference/quant_reference.py (Python's standard library). These are measures, not grades: a high return on little reinvestment, or one year with a large acquisition, can move them a lot; each measure says which years it covers.",
      ],
    },
    {
      id: "segments",
      title: "Segments and regions",
      body: [
        "In Numbers › Segments: revenue the way the company breaks it down, up to ten years and by quarter. Each 10-K and 10-Q is read once from its own XBRL at sec.gov (the SEC's company facts carry no dimensions), with no FMP calls, and what it breaks down is stored. The first time a company is opened its reports arrive newest first, and the page says how many are left. [lib/segments.ts, lib/segmentHistory.ts, lib/segmentsData.ts]",
        "Three cuts, when the filings give them: segments (us-gaap:StatementBusinessSegmentsAxis), regions (srt:StatementGeographicalAxis) and product lines (srt:ProductOrServiceAxis), plus each segment's operating income. So that the lines add up to the total without counting anything twice, filing by filing:",
        {
          list: [
            "A line that is the sum of other lines (a subtotal) is dropped.",
            "Reconciling items (corporate, eliminations) go in grey below the segments, except those that only restate the members' sum or the total.",
            "If the lines still add up to more than the total, the set of lines that matches it (within 0.5%) is kept; the others are a second way of cutting the same revenue. If no set matches, the lines overlap and the page says so.",
            "What no line names shows as “Not broken down on these lines” when it is more than 0.5% of the total. If a line has no figure for a year, that part is left empty instead of being counted as not broken down.",
          ],
        },
        "Companies change what they count in each line, and each filing gives the year before again on the new lines. That says whether two filings measure the same thing:",
        {
          list: [
            "If two filings give the same period within 1% of each other, they measure it the same way and the line goes on.",
            "If they differ by more, the line stops there: the chart doesn't join it, the table marks it with a dashed edge, and the page gives both figures for the same period, the one before and the one since.",
            "Growth always compares two figures measured the same way, never across a break.",
            "A line under another name is the same line if it repeats the old one's figures.",
          ],
        },
        "A fourth quarter is the year less its first nine months, and a quarter given only as a running total is the difference of two totals; both carry an asterisk. Names are the filing's own; countries are named in your language.",
      ],
    },
    {
      id: "company-kpis",
      title: "Figures the company gives in words",
      body: [
        "A product's growth or a customer count is often only in the text of a report, with no tag. In Numbers › Segments those figures are read from the text of the last five years of 10-Ks and 10-Qs, and of the results press release that closes each year. They are read by fixed rules, with no AI: each figure keeps the sentence it comes from and opens it in the report. [lib/companyKpis.ts, lib/companyKpisData.ts]",
        {
          list: [
            "Sentences that name something, say it rose, fell or stayed even on the year before and give the percentage are read; and the amount, if it is in the same sentence.",
            "So are the rows of tables that count things (people, stores, subscribers), only when the row's own arithmetic matches the change it gives.",
            "Running totals, changes on the quarter before, lists that end in “respectively”, costs and the lines of the financial statements, which have their own exact figures, are left out.",
            "A name given two different changes in one report is left out: there's no telling which is meant.",
            "A name is a line once at least three reports give it. If the company says it renamed it, the line goes on with a break that says so.",
          ],
        },
        "Changes are the ones the company gives, rounded as it writes them. Not every company gives figures this way; when none repeats, the page says so.",
      ],
    },
    {
      id: "metric-charts",
      title: "Charts of figures, and boards",
      body: [
        "Any line in Numbers can be charted, up to five at a time, by year, quarter or last 12 months. The figures are those of the table below the chart, and each one opens the filing it comes from. [lib/metricSeries.ts, lib/lineChart.ts]",
        {
          list: [
            "A chart has one scale. A line in another unit (dollars beside a percentage) isn't drawn; everything can be read as change instead.",
            "Companies close their year in different months: each point sits on its own closing date, and when you point at a moment each line says its nearest period.",
            "Where a figure is missing or the company changes the measure, the line stops. It is never joined.",
          ],
        },
        "A board keeps what you compare, not the figures: every time you open it the newest filings are read, and a chart with a period you hadn't seen says so once.",
      ],
    },
    {
      id: "promises",
      title: "Promises against results",
      body: [
        "In Numbers › Management, at the end: what the second-latest 10-K said the company expected, against what the latest one reports. No FMP calls. [lib/promises.ts, lib/promisesData.ts]",
        "The outlook comes from the earlier 10-K's MD&A (one request to the SEC, once per filing): the sentences saying the company expects, forecasts or anticipates something, without those on accounting policy (fair value, impairment, deferred tax, ASC standards), those naming something measurable first, up to 30, in the filing's order. The results are the figures for the year the latest 10-K covers against the year before (revenue, margins, operating income, net income, EPS, R&D, cash flow, capex, buybacks, dividends, shares) and revenue by segment and region from the same filing.",
        "Because the outlook is plain text, Claude matches it to the figures, only when you ask (it costs money) and once per filing. Every claim must cite the sentence it rests on and, unless the figures can't tell, the figures it was checked against; a claim that doesn't cite what we gave it is dropped. The page shows beside each one the sentence as filed and the figures with their source.",
        {
          list: [
            "Met: the figures show what was expected.",
            "Not met: they show the opposite, or clearly short of it.",
            "Partly met: some of it.",
            "Can't tell: none of the figures given says (a single product's margin, say); the claim names the figure that would be needed.",
          ],
        },
        "It's an AI's reading and can be wrong, which is why each claim shows what it rests on. There's no grade or tally of how often management delivers, and none of this is a recommendation.",
      ],
    },
    {
      id: "glance",
      title: "What the data says",
      body: [
        "Five sentences that the guided plan in “My thesis” offers as points for or against, each measured the same way as everywhere else in the app, never with fixed rules like “a low P/E is good”:",
        {
          list: [
            "Quality: the Buffett tests (high, mixed or low; see below).",
            "Growth, profitability and debt: the latest fiscal year against its industry (same SEC SIC code). Top, middle or bottom third. Growth = revenue (EPS for banks and insurers); profitability = ROIC (ROE for financials); debt = long-term debt ÷ equity (equity ÷ assets for financials).",
            "Valuation: today's P/E (price/sales without profits; price/book for financials) against its own 5-year history. Below or above its average means by more than one standard deviation.",
          ],
        },
        "When a figure needed to judge something is missing, that sentence isn't shown.",
      ],
    },
    {
      id: "prices",
      title: "Prices and the daily limit",
      body: [
        "A quote is cached for 15 minutes while the market is open, 60 minutes once 80% of the day's calls are used and 6 hours when the market is closed. Price history is kept for 1 hour; profile, earnings dates and company data for 24 hours; interest rates for 12 hours.",
        "If FMP can't give a price (daily limit, stock not in the plan), the page still opens and shows, in this order: the last saved price, the last daily close or “no price”, always saying which one and why.",
        "When FMP answers that the limit is reached, the app stops asking for 10 minutes. A stock outside the plan is remembered for 24 hours and an unknown symbol for 6 hours, so calls aren't spent asking the same question again.",
        "The 3-month lines next to your companies come from the stored daily closes: they spend no calls, because the after-close refresh renews the stocks you use every day. A stock never stored is fetched the first time (at most 4 per visit) and the others show “—” until that refresh.",
        "The whole market's biggest moves (the stocks up and down most, from FMP) are asked for only when you open them and kept for an hour: at most 2 calls an hour. Demo mode doesn't show them, because they need real prices.",
      ],
    },
    {
      id: "statements",
      title: "Financial statements",
      body: [
        "They come from the XBRL data each company files with the SEC: up to 10 years and their quarters. The fourth quarter isn't filed on its own: it's the fiscal year minus the nine-month year-to-date, and calculated figures are flagged. Per-share data (EPS) is never derived by subtraction.",
        "TTM = the sum of the last four quarters (balance-sheet items are the latest quarter's). Per-share figures and share counts are restated after a stock split, only when the SEC data confirms the split.",
        "Automatic checks: gross profit = revenue − cost of revenue, and assets ≈ liabilities + equity. Every column links to the original document and to the SEC's XBRL viewer.",
      ],
    },
    {
      id: "ratios",
      title: "Ratios",
      body: [
        "Each ratio has one definition in the whole app: the table in Numbers › Ratios, the charts, the condition score, the screener, the comps and a thesis's checks all read the same one. An automatic test fails if two screens give different values for the same company and period. [lib/metrics.ts, lib/metricsAgree.test.ts]",
        {
          list: [
            "Margins: gross, operating and net profit and free cash flow, each ÷ revenue.",
            "Free cash flow = operating cash flow − capital expenditure (capex).",
            "ROIC = operating income × (1 − 21%) ÷ (equity + long-term debt). 21% is the US federal rate, so companies are compared on the same basis.",
            "ROE = net income ÷ equity; ROA = net income ÷ assets; debt/equity = long-term debt ÷ equity. Balances are those at the period's end.",
            "Net debt = long-term debt + debt due within a year − cash − short-term investments.",
            "Changes are only worked out from a positive figure: after a loss no percentage says anything.",
          ],
        },
        "A company with negative equity has no ROE, ROIC or debt/equity (shown as “—”). Ratios that don't fit a bank, an insurer or a REIT are left out, and the page names them. Those that need twelve months of income (ROIC, ROE, ROA, net debt/EBITDA…) aren't shown by quarter.",
        "The industry comparison uses the same companies as the score: the narrowest level of the SEC's SIC code (4, 3 or 2 digits) with at least 10 companies with figures, each on the latest fiscal year it has filed. It only goes beside the latest year: next to an older one it would compare two different years.",
      ],
    },
    {
      id: "quality",
      title: "Quality: the Buffett tests",
      body: [
        "They use the last 10 years of annual reports; a test needs at least 5 years, otherwise it's “no data”. For companies in general:",
        {
          list: [
            "ROIC of at least 15% in 80% of the years.",
            "Median gross margin of at least 40%, with the latest year at most 5 points below.",
            "EPS growing in at least 70% of the years.",
            "Free cash flow of at least 80% of net income, summed over the years.",
            "Capex of at most 50% of net income, summed over the years.",
            "Long-term debt that 4 years or less of the last 3 years' average net income would repay.",
            "Interest of at most 15% of operating income.",
            "At least 1% fewer diluted shares than at the start of the period (buybacks).",
          ],
        },
        "Banks: ROE ≥ 12% and ROA ≥ 1% in 80% of the years, growth in EPS and book value per share, and buybacks. Insurers: the same without ROA. REITs aren't scored: because of depreciation, their net income doesn't reflect the cash they earn.",
        "Level: “high” when it passes at least 75% of the tests that could be judged, “mixed” from 50%, “low” below that; “little data” when fewer than 4 were judged.",
      ],
    },
    {
      id: "health-scores",
      title: "Health checks: Piotroski, Altman and Beneish",
      body: [
        "On Numbers › Highlights, three classic scores for the last five fiscal years, computed from the 10-Ks. Each shows its parts by year and links the 10-K each year comes from. They point at what to look into; they aren't a recommendation. [lib/forensic.ts]",
        {
          list: [
            "Piotroski F (Piotroski 2000), 0 to 9: a point each for positive return on assets, positive operating cash flow, return on assets up on the year before, cash flow above profit, lower long-term debt over average assets (or no debt), a higher current ratio, no more diluted shares, a higher gross margin and higher asset turnover. It measures improvement on the year before; 8–9 is high and 0–1 low, as in the study.",
            "Altman Z (Altman 1968) for manufacturers (SIC 2000–3999): 1.2 × working capital ÷ assets + 1.4 × retained earnings ÷ assets + 3.3 × operating income ÷ assets + 0.6 × market value ÷ liabilities + 1.0 × sales ÷ assets; above 2.99 safe, below 1.81 distress. Market value is the close on the fiscal year's last trading day (FMP, the same 5-year history as Valuation) × the shares on the 10-K or 10-Q cover, adjusted for splits. For everyone else, Z″ (Altman, Hartzell and Peck 1995): 6.56, 3.26, 6.72 and 1.05 × equity ÷ liabilities, with no sales term and no prices; above 2.6 safe, below 1.1 distress.",
            "Beneish M (Beneish 1999, eight variables): −4.84 + 0.92 DSRI + 0.528 GMI + 0.404 AQI + 0.892 SGI + 0.115 DEPI − 0.172 SGAI + 4.679 TATA − 0.327 LVGI. Above −1.78 resembles the companies caught manipulating in the study. A company growing very fast can cross the line on its sales alone, so the part that lifts it most is named. Accruals are (net income − operating cash flow) ÷ total assets (Beneish, Lee and Nichols 2013); asset quality uses current assets and net PP&E.",
          ],
        },
        "A missing figure leaves that year blank and says which one; it never counts as zero. When the filing doesn't tag total liabilities, they're worked out as total assets − equity, and that's shown. Banks and insurers get none of these. The demo has no real prices, so the original Z for manufacturers (NVDA, KO) says it needs them. The formulas are checked against scripts/reference/forensic_reference.py, written separately from the papers.",
      ],
    },
    {
      id: "valuation",
      title: "Valuation",
      body: [
        "Today's multiples = market value (FMP) ÷ the latest TTM figure filed with the SEC. Their 5-year history uses month-end market value (adjusted close × SEC share count); it's only shown when the SEC share count is within 10% of the quote's (otherwise there are usually several share classes). “Cheap/expensive against itself” means more than one standard deviation below or above its own 5-year mean, never against other companies.",
        "Reverse DCF assumptions: 5 years projected. Growth starts from the last 5 years' revenue growth rate (kept between −5% and 25%) and fades to 2.5% forever; margins and ratios are today's TTM; capex converges to depreciation; tax is the effective rate (at most 35%, or 21% without data). The cost of capital uses FMP's 10-year Treasury and equity risk premium, a beta against the S&P 500 (SPY, monthly) and cost of debt = interest ÷ debt. The terminal value is perpetual growth or an EV/EBITDA multiple (today's, between 4 and 40). Every default that doesn't come from data is flagged as a convention and can be changed.",
        "Reverse DCF: finds the yearly revenue growth that makes the DCF equal today's price, with the other assumptions at their defaults, and puts it next to what the company actually grew.",
        "Comps: listed companies in the same industry (three-digit SIC code) with revenue within 10 times the company's; then the same industry up to 100 times, then the two-digit SIC group; or the ones you choose. Market value = shares outstanding from the cover of the latest SEC filing × price (when a company doesn't report a total, net income ÷ diluted EPS for the fiscal year). We give the median, the P25–P75 range and an implied value for a multiple only when at least 4 peers have the figure.",
      ],
    },
    {
      id: "dcf-scenarios",
      title: "Your DCF: bear, base and bull",
      body: [
        "On Valuation › DCF, three versions of the next five years, each with its probability. You change five figures per scenario (year-1 growth, year-5 operating margin, reinvestment rate, terminal growth and probability) and one shared discount rate; the values update as you type, in the browser, with no new calls. [lib/dcfScenarios.ts]",
        {
          list: [
            "Base starting figures: the last 5 years' revenue growth rate (with the reverse DCF's limits), the TTM operating margin and TTM reinvestment = (capex − D&A) ÷ after-tax operating profit, between 0% and 100%.",
            "Bear and bull: the slowest and fastest year of revenue growth in the last five 10-Ks (between −30% and 60%) and the lowest and highest operating margin. With fewer than three years, ±5 points of growth and ±3 of margin, flagged as a convention. Bear never beats the base and bull never trails it.",
            "Terminal growth 2%, 2.5% and 3%; probabilities 25%, 50% and 25%. These are conventions, and say so.",
            "Each year: growth fades in a straight line to terminal growth by year 5; the margin moves in a straight line from today's to year 5's; free cash flow = operating profit × (1 − tax) × (1 − reinvestment). Discounted at the WACC to the middle of each year, with a perpetual-growth terminal value.",
          ],
        },
        "There's no value when terminal growth is at or above the WACC, a figure is out of range, or the probabilities don't add up to 100%; it says which and why, and never fills in. The sensitivity table moves the WACC and terminal growth ±1 point around the base scenario. The engine is checked against scripts/reference/dcf_reference.py: the reverse and forward DCF agree, and a constant cash flow gives the perpetuity's closed form. Saving the weighted value writes it to your notebook as a DCF fair value, with the assumptions as a note.",
      ],
    },
    {
      id: "earnings",
      title: "Next results",
      body: [
        "Next results: the date FMP lists (it may be provisional until the company announces it). If FMP can't answer, it's estimated from the SEC: 52 weeks after last year's results release (8-K, item 2.02) for the same quarter, and labelled as an estimate.",
        "On the home page, “Today” lists your companies with results in the next 14 days. FMP's date is asked only for those the SEC places 21 days away or less (one call a day per company, the same one its stock page uses); when FMP doesn't give it, the SEC estimate is shown, labelled as such.",
      ],
    },
    {
      id: "quarter",
      title: "Quarter in review",
      body: [
        "The latest quarter is compared with the same quarter a year earlier (the fair comparison for seasonal businesses) and with the quarter before. Margins change in points; amounts in percent, and only between two positive figures: from or into a loss it's “—”, because a percentage there means nothing. It links to the report and to the results release (the first 8-K with item 2.02 in the 75 days after the quarter ended).",
      ],
    },
    {
      id: "thesis-kpis",
      title: "Business figures in a thesis",
      body: [
        "A thesis can watch a business figure and tell you when it crosses the line you set (it must stay above or below it). It's computed from the company's SEC reports: the last 12 months to the latest 10-Q (four consecutive quarters added up), or the latest fiscal year when no quarter is newer (a 10-K). It's checked each time your theses are, and changes when the company files a new report; each report that crosses the line raises its own alert, with the figure, your line, the period and a link to the filing. [lib/kpis.ts]",
        {
          list: [
            "Revenue growth: revenue over the last 12 months ÷ revenue over the 12 months a year earlier − 1.",
            "Gross, operating and free cash flow margin: gross profit (or revenue − cost of revenue), operating income, and operating cash flow − capital spending, over revenue.",
            "ROIC: operating income × (1 − 21%) ÷ (equity + long-term debt), as on Ratios.",
            "Change in diluted shares: the weighted average diluted share count of the latest quarter (or year) against the same period a year earlier, adjusted for splits.",
            "Net debt ÷ EBITDA: (long-term debt + debt due within a year − cash − short-term investments) ÷ (operating income + depreciation and amortization). Long-term debt and cash are required; the other two are added when the report has them.",
          ],
        },
        "A missing figure, or a base that is zero or negative (a negative EBITDA, for example), is never filled in: the thesis says what's missing and keeps the earlier alert until the next report. Percentages are compared at one decimal and multiples at two, as shown.",
      ],
    },
    {
      id: "insiders",
      title: "Insiders (Form 4)",
      body: [
        "Form 4s from the last 12 months are read (amendments are skipped so nothing counts twice). Purchases = open-market purchases (code P). Discretionary sales = sales (code S) outside a 10b5-1 plan; planned sales are shown separately. Grants, option exercises, withholding and gifts count as “other”. Value = shares × price, where the form reports one.",
        "Forms are read gradually (with a time limit per visit); while some are left, the figure is marked “partial”. It's checked again every 6 hours.",
      ],
    },
    {
      id: "screener",
      title: "Screener",
      body: [
        "The latest fiscal year each company has filed (from the SEC “frames”), with the balance sheet of its own year end and the same formulas as on each stock. Size is the company's position in the SEC list, ordered by market value. The data is refreshed daily and kept for 6 hours.",
        "Factor scores: quality (ROIC, gross and operating margin, Piotroski F), growth (revenue, EPS and free cash flow) and financial health (debt to equity, lower being better, and Altman Z″). Each measure becomes a percentile within the company's industry (4-digit SIC code; 3 or 2 digits when fewer than 10 companies report): the share of companies with a lower figure, ties counting half. A measure needs at least 5 companies with a figure; a factor is the mean of its percentiles when it has at least half of them. The composite is the factors' mean with the weights you choose (0 to 3); a company missing a weighted factor doesn't get one.",
        "Piotroski F and free cash flow growth also read the year before. Altman Z″ uses book equity for every company, because the screener has no prices. Value and momentum would need every company's price, so they aren't among the scores. Banks and insurers have no scores: their measures don't apply.",
        "Value and momentum, for your companies only (the ones you follow, hold or research, whose daily closes we keep): earnings yield is net income ÷ market value and free cash flow yield (operating cash flow − capital spending) ÷ market value, with the screener's SEC year; market value is the shares on the SEC report's cover × the last stored close, as in comps. Banks and insurers have no free cash flow yield. Momentum is the return from 252 market days ago to 21 days ago, leaving out the last month (Jegadeesh and Titman, 1993); it needs a year of closes. Nothing is calculated with demo prices.",
      ],
    },
    {
      id: "reader",
      title: "Filing reader",
      body: [
        "The 10-K document is downloaded from the SEC and its text extracted: hidden content (XBRL), page headers and footers and the table of contents are dropped. Each section (Item 1 Business, Item 1A Risk factors, Item 7 Management's discussion) is found by its heading; since the table of contents and cross-references also name it, the heading followed by the most text is chosen. Very long sections are cut and say so.",
        "Risk comparison: each risk's bold or italic title is compared with those in the previous 10-K. Unchanged = same text; reworded = most words in common; new = nothing similar; removed = last year's with no match. A “new” risk may be an old topic worded differently.",
      ],
    },
    {
      id: "ai",
      title: "Explained by AI",
      body: [
        "Claude (Anthropic) writes three sections (the latest quarter, for and against) from a numbered list of facts we already show: the quarter against a year earlier (the SEC 10-Q or 10-K) and the five lines of \"What the data says\". It is given no news or other sources.",
        "Every sentence must cite the numbers of the facts it rests on; sentences that cite none of the given facts are dropped. An explanation is written once per company, language and set of facts, and written again only when a new filing changes the facts. AI can be wrong: every figure links to its source so you can check it. Not a recommendation.",
      ],
    },
    {
      id: "chart",
      title: "Support and resistance",
      body: [
        "Price zones where the stock turned around several times over the last 2 years (local highs and lows grouped together), plus the references many people watch: the 52-week range and the 50- and 200-day averages. They're descriptive: they say where something happened, not where it will.",
      ],
    },
    {
      id: "yours",
      title: "Your data",
      body: [
        {
          list: [
            "Research (thesis, points for and against, fair value, notes): saved in the database, tied to your beta invite. Every fair-value change is logged with the price at that moment.",
            "Live theses: an open thesis with a stop, target, fair value, review date or conditions of your own is checked when you open the app, three times while the market is open and once after the close, on weekdays (price from Financial Modeling Prep with its time; \"What the data says\", reports and results dates from the SEC). The stop and target follow what you expect (a rise or a fall); the fair value alerts when the price crosses it from the side it was on when you saved it (set below the price, it alerts if the price falls to it). An alert fires once while its condition holds, doesn't repeat within 24 hours and clears when the condition no longer holds. When some data is unavailable we say so, and we neither clear nor invent alerts. Closing a thesis records its outcome, what you learned and the price at that moment. If you turn alerts on for a phone or browser, each new alert also reaches you there (Web Push; we keep only the address your browser gives us to receive them).",
            "The companies you follow, chart indicators and saved screens: in your account, the same on all your devices. The first time a device syncs, what it already had is added to your account, so nothing is lost. Offline, they are kept in the browser and saved later.",
            "Kept in each browser: recently viewed stocks and chosen comps peers.",
          ],
        },
      ],
    },
    {
      id: "position-size",
      title: "How much to risk (position size)",
      body: [
        "In each stock's plan (My thesis: the guided plan's \"How much to risk\" step, and below the saved plan): how many shares its entry and stop give under a rule, with the position value, the money at risk, the share of your money and, when the plan has a target, what it would gain there, in your currency. [lib/sizer.ts]",
        {
          list: [
            "Stop: your plan's, or n times the ATR (14 sessions) from the entry, n = 2 by default, which you can put into the plan. The ATR comes from the 5-year daily history shared with Valuation and the guided plan, and is asked for only when you pick that rule.",
            "Fixed share: the % of your money you accept to lose if the stop is reached.",
            "Kelly: full, half (the default) or a quarter, from a win rate and payoff ratio you type, or from your closed trades once there are at least 20. Above 25% of your money at risk it warns: Kelly takes those odds as exact.",
            "When the odds don't favour the idea (Kelly ≤ 0), it sizes nothing and says so. A position worth more than a quarter of your money is flagged as concentrated.",
          ],
        },
        "The formulas are checked against published values: Thorp's coin example (60% at even odds: Kelly 20%) and the reference ATR computed separately in Python. It's arithmetic, not a recommendation.",
      ],
    },
    {
      id: "risk",
      title: "Return and risk",
      body: [
        "These formulas sit under the portfolio and position-sizing tools. They're calculations on past prices: they describe what happened, not what will.",
        {
          list: [
            "A period's return: price ÷ previous price − 1. Compound annual growth (CAGR): (end value ÷ start value)^(1 ÷ years) − 1.",
            "A year is 252 market sessions.",
            "Annual volatility: the sample standard deviation (n − 1) of daily returns × √252.",
            "Sharpe: (mean return − the period's risk-free rate) ÷ its standard deviation × √252. Sortino: the same, divided by the deviation of the periods below the risk-free rate instead (Sortino and Price, counting every period).",
            "Maximum drawdown: the largest fall from an earlier peak, and how long it lasted from that peak until it was regained (or until today, if it hasn't been).",
            "Beta: covariance with the index ÷ the index's variance, over the same periods. Pearson correlation, from −1 to 1.",
            "Value at risk (VaR) at 95 %: the loss not exceeded in 95 % of the periods. Historical: the 5th percentile of the returns, interpolated like Excel's PERCENTILE.INC; it needs at least 20 observations. Parametric: assumes a normal distribution with the sample's mean and deviation. Conditional VaR (CVaR) is the average loss beyond the VaR.",
            "Position size: fixed fraction (account × % at risk ÷ the distance from entry to stop, rounded down and never more than the account can pay for); ATR stop (entry ∓ n × the average true range of the last 14 sessions); Kelly criterion, f* = p − (1 − p) ÷ b.",
            "Indicators: simple moving average; exponential moving average (α = 2 ÷ (n + 1), starting from the simple average); RSI with Wilder's smoothing.",
            "Your portfolio against SPY and QQQ (the summary on the home page): your result since the first trade is what you hold today, plus what your sales brought in, less what your buys cost, fees included. To compare it, the same money goes into the fund (Long and Nickels' method): each buy buys the fund with the same dollars at that day's close and each sale sells the same dollars of it; when a sale takes out more than the fund held then, or a trade is older than the 5 years of stored prices, we say so and don't compare. Prices only: dividends aren't counted on either side. The industry split uses each company's SIC code at the SEC.",
          ],
        },
        "When a calculation has no meaning (too little data, a series that doesn't move, an impossible input), we say why and show no number. Every formula is checked against published values (Thorp's Kelly example, for instance) or values computed separately with Python's standard library.",
      ],
    },
    {
      id: "portfolio-risk",
      title: "Portfolio risk",
      body: [
        "On /portfolio: how much your holdings move, together and against the market, from the price store's daily closes (the same as the chart). Your holdings are the shares you hold today, after splits; you can also try the companies you follow at equal weights. A look-back of 1, 3 or 5 years. [lib/portfolioRisk.ts]",
        {
          list: [
            "Days: only those on which every holding has a close, inside the look-back. If one started trading (or being stored) later, the window starts with it and says so. At least 60 daily returns are needed. A holding without stored prices is left out of every figure and named.",
            "Weights: what each holding is worth at the last close, fixed over the whole window; the portfolio's return each day is the sum of weight × return.",
            "Volatility, beta against SPY, worst fall, VaR and CVaR at 95%: the formulas under \"Return and risk\". Over 10 days, historical VaR uses every run of 10 days in a row (overlapping); normal scales the mean by 10 and the spread by √10.",
            "Each holding's share of risk: weight × its covariance with the portfolio ÷ the portfolio's variance (Euler's allocation; they add up to 100%, and a holding that hedges the rest can be negative).",
            "Correlation: Pearson, between each pair's daily returns on the same days.",
            "The year's range: 5,000 paths of 252 days, each day drawn at random from the window's days (a bootstrap with replacement), with a fixed seed so the same data gives the same answer. It shows the 5th, 50th and 95th percentiles each month and the share of paths that end with any loss, or one over 10, 20 or 30%. It keeps the shape of real days (tails, skew) but not their order: it isn't a forecast.",
            "Your result against SPY and QQQ isn't repeated here: it's in the portfolio summary on the home page (see above).",
          ],
        },
        "The formulas are checked against a reference portfolio computed separately in Python (the matrix's variance equal to the series', the shares of risk, the 10-day VaR, the worst fall and the time-weighted return with buys, sales and a split), and the bootstrap against a case with an exact answer (±1% a day: a binomial). FMP cost: none once the series are stored; at most 4 first fills per request for a company never stored.",
      ],
    },
    {
      id: "backtester",
      title: "Backtester",
      body: [
        "On /backtest: a simple rule tested on past daily prices from the price store (the same as the chart), over your companies, the first 50 of a saved screen or 15 broad and sector funds. The test runs in your browser. [lib/quant/backtest.ts, lib/backtestLab.ts]",
        {
          list: [
            "No look-ahead: the rule decides on a day's close and trades at the next day's open. The rule sees only the days up to the one it decides on; a test that asked for a later day stops with an error (a test checks this).",
            "Rules: moving averages (holds a company while the fast average close is above the slow one), Wilder's RSI (buys below one level, sells above another), breakout (buys when a close beats the highest of the N closes before it, sells when one falls below the lowest of the M before it) and momentum (every 21 market days, the K companies with the best 6- or 12-month return, in equal parts). Indicators use each company's own days with a price.",
            "Size: in the first three rules each company gets an equal share of the money (1 ÷ the number of companies) while the rule holds it; the rest stays in cash, earning nothing. Changes under 1% aren't traded. Fractional shares are allowed.",
            "Stop-loss and take profit: checked on the close against the average buy price, sold at the next open. After one, the company isn't bought again until the rule gives a new entry (for momentum, until the next rebalance).",
            "Costs, on by default: a fixed commission per trade + basis points of the amount, and slippage: buys fill at the open × (1 + s), sales at the open × (1 − s). Sales go before buys, and a buy never spends more cash than there is.",
            "Figures: compound annual growth (years = calendar days ÷ 365.25), Sharpe and Sortino on daily returns with a 0% risk-free rate and 252 days a year, the worst fall from a peak, winning trades (result > 0) and the average winner and loser, time invested (the average share of the money in companies), turnover (half of what was bought and sold ÷ the average value ÷ years). SPY: bought at the close of the test's first day and held.",
            "Out of sample (walk-forward): chooses among a few settings by the best Sharpe over 504 days (two years), trades that choice for the next 126 days (six months), and steps forward 126 days. Only those six-month stretches, chained into one test, make the result; the figures from the two-year choosing windows are shown beside it for contrast only.",
            "Survivorship bias: the companies are today's. Those that went bankrupt, were bought or no longer pass the screen aren't there, so the result is likely better than a test that could only know what was listed back then. Prices only: no dividends, for the rule or for SPY.",
          ],
        },
        "The engine is checked against a trade worked by hand with commissions and slippage (verified in Python), a test that tries to read the next day and must fail, and that adding days after a date changes nothing before it. Past results don't predict future results. FMP cost: none once the series are stored; at most 4 first fills per request for a company never stored.",
      ],
    },
    {
      id: "institutions",
      title: "Institutional holders (13F)",
      body: [
        "Filings › Institutions shows who holds the stock according to the SEC's Form 13F data sets (public domain). Every manager with $100 million or more in US-listed shares reports what it held at the end of each quarter, within 45 days. The SEC publishes what it received in three-month windows (1 June to 31 August holds the positions on 30 June), a few weeks after each window closes: the figures are months old and the page says which quarter they're for, when reports were due and when the data set came out. [lib/thirteenF.ts, lib/institutionsData.ts]",
        {
          list: [
            "Which reports count: for each manager, its latest full report for the quarter (a restatement amendment replaces it) plus amendments filed after it that add holdings. Notices (13F-NT) carry no holdings. Late reports for a quarter that arrive in the next window aren't included.",
            "What's added up: shares (SH) as reported, without options (puts and calls) or principal amounts (bonds); a manager's several lines for one security are added together. Managers that share decisions over a holding can each report it, so totals can count the same shares twice; that's why there's no percentage of shares outstanding.",
            "Changes: against the quarter before, managers that started (held none), left (report none now), and added or cut shares. A new holder among the largest shows as New. If the quarter before isn't loaded, no change is shown.",
            "CUSIP: reports name securities by CUSIP, not ticker. We take it from the SEC's fails-to-deliver lists, which give both; a ticker missing from the latest lists can't be looked up, and the page says so.",
            "Loading: a daily job reads the SEC's data set in pieces (its directory, the two small tables and the holdings table inflated as it streams) and keeps only the companies someone follows, holds or researches, one quarter a run. If a data set can't be read, that quarter is marked as missing and the page says so rather than showing the one before as the latest. It spends no FMP calls.",
          ],
        },
      ],
    },
    {
      id: "limits",
      title: "Limits",
      body: [
        "XBRL data is sometimes missing or changes tags between years; when there's no figure, “—” is shown and nothing is filled in. Filing text is extracted automatically: if in doubt, the original document prevails, and it's linked from every section. None of this is investment advice.",
      ],
    },
  ],
};

export const methodology = { es, en };
