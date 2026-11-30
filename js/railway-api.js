// js/railway-api.js — Cliente para la API de sistema2-node (Railway).
// El token se pide directo a Railway (api_login, que es pública — ver
// FUNCIONES_PUBLICAS en server.js) pidiendo el PIN de servicio con
// prompt(); ya no pasa por Apps Script (corte de Sheets, 25/8/2026). Se
// cachea en localStorage (27/8/2026, antes sessionStorage) — el token dura
// 30 días del lado del servidor (ver rpc/auth.js), pero sessionStorage se
// borra al cerrar la pestaña/app, pidiendo el PIN de nuevo en cada
// apertura sin aprovechar esos 30 días. localStorage persiste entre
// cierres; sigue expirando solo (rechazado por el servidor) a los 30 días
// o si cambia el PIN compartido.
const RailwayAPI = (() => {
  const RAILWAY_URL = "https://jefatura-rmn-sistema2-production.up.railway.app";
  const KEY_TOKEN = "railway_token";

  // ── Sistema apagado (30/11/2026) ────────────────────────────────
  // Con sistema2 en modo apagado (MODO_APAGADO en Railway) cualquier
  // respuesta trae `apagado: true`: se tapa la app con el aviso de
  // js/sistema-apagado.js en vez de pedir el PIN o mostrar errores sueltos.
  function _avisarApagado(json) {
    if (typeof SistemaApagado !== "undefined") SistemaApagado.mostrar();
    return new Error((json && json.error) || "Sistema fuera de servicio");
  }

  // Una sola consulta por carga de página; si falla (sin conexión), se
  // sigue como siempre — nunca frena el uso normal.
  let _estadoPromise = null;
  function _sistemaApagado() {
    if (!_estadoPromise) {
      _estadoPromise = fetch(`${RAILWAY_URL}/api/rpc/api_estadoSistema_leer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ args: [] })
      })
        .then(r => (r.ok ? r.json() : null))
        .then(j => !!(j && j.apagado))
        .catch(() => false);
    }
    return _estadoPromise;
  }

  /** Al abrir la app: si el sistema está apagado, muestra el aviso. */
  async function verificarApagado() {
    const apagado = await _sistemaApagado();
    if (apagado) _avisarApagado();
    return apagado;
  }

  async function _login(pin) {
    const resp = await fetch(`${RAILWAY_URL}/api/rpc/api_login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ args: [pin] })
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const json = await resp.json();
    if (json && json.apagado) throw _avisarApagado(json);
    return json;
  }

  // Config.cargar() y otras pantallas piden varios RPCs en paralelo
  // (Promise.all) — sin esta guarda, cada uno vería "no hay token todavía"
  // al mismo tiempo y abriría su propio prompt() del PIN, superpuestos.
  // _tokenPromise deja que todos esperen el mismo login en curso.
  let _tokenPromise = null;

  async function _getToken(forzar = false) {
    if (!forzar) {
      const cacheado = localStorage.getItem(KEY_TOKEN);
      if (cacheado) return cacheado;
    }
    if (_tokenPromise) return _tokenPromise;

    _tokenPromise = (async () => {
      // Con el sistema apagado no se pide el PIN: se muestra el aviso.
      if (await _sistemaApagado()) throw _avisarApagado();
      let mensaje = "PIN de acceso:";
      for (let intentos = 0; intentos < 3; intentos++) {
        const pin = prompt(mensaje);
        if (pin === null) throw new Error("Login cancelado");
        const json = await _login(pin);
        if (json.ok) {
          localStorage.setItem(KEY_TOKEN, json.token);
          return json.token;
        }
        mensaje = "PIN incorrecto, reintentar:";
      }
      throw new Error("No se pudo iniciar sesión");
    })();

    try {
      return await _tokenPromise;
    } finally {
      _tokenPromise = null;
    }
  }

  async function _post(fn, args, token) {
    const resp = await fetch(`${RAILWAY_URL}/api/rpc/${fn}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
      body: JSON.stringify({ args })
    });
    // 401 = token vencido (duran 30 días) o inválido: se devuelve como error
    // de sesión para que rpc() pida el PIN de nuevo y reintente. Antes se
    // cortaba acá con "HTTP 401" y la PWA quedaba trabada (28/9/2026, se
    // vencieron juntos los tokens guardados desde el 27/8).
    if (resp.status === 401) {
      // Sistema apagado: el 401 trae `apagado` — aviso en vez de pedir PIN.
      const j = await resp.json().catch(() => null);
      if (j && j.apagado) throw _avisarApagado(j);
      return { ok: false, error: "Sesión inválida o expirada" };
    }
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const json = await resp.json();
    if (json && json.apagado) throw _avisarApagado(json);
    return json;
  }

  /**
   * Llama a una función RPC de Railway (POST /api/rpc/:fn).
   * @param {string} fn     Nombre de la función (ej. "api_bot_obtenerEstado")
   * @param {Array}  args   Argumentos posicionales, mismo orden que espera el RPC
   */
  async function rpc(fn, args = []) {
    let token = await _getToken();
    let json = await _post(fn, args, token);

    // Token vencido/inválido — pedir uno nuevo una sola vez y reintentar.
    if (json.ok === false && /no autorizado|sesi[oó]n inv[aá]lida/i.test(json.error || "")) {
      token = await _getToken(true);
      json = await _post(fn, args, token);
    }

    if (json.ok === false) throw new Error(json.error || "Error desconocido de Railway");
    return json;
  }

  // ── Fase 1: lecturas de agenda migradas a Railway ──────────────

  /**
   * Turnos RIS de un rango de fechas → { "dd/MM/yyyy": [...] }.
   * Mismo contrato que API.leerRISRango (que leía BD_RIS vía Apps Script) —
   * reemplaza esa llamada en js/views/agenda.js.
   */
  async function leerRISRango(desde, dias = 7) {
    const data = await rpc('api_leerRISRango', [desde, dias]);
    return data.porFecha;
  }

  /**
   * Turnos de Cardiología (franja 08-14hs) de un rango de fechas.
   * Mismo contrato que API.leerCardiologia (que leía la planilla externa
   * vía Apps Script) — reemplaza esa llamada en js/views/agenda.js.
   */
  async function leerCardiologia(desde, dias = 7) {
    const data = await rpc('api_leerCardiologiaRango', [desde, dias]);
    return data.porFecha;
  }

  // ── Fase 2a: alta de turnos migrada a Railway ──────────────────

  // Un alta/anulación/modificación deja obsoleta la cache de la grilla
  // semanal/mensual (agenda.js) — se borra puntual (nunca sessionStorage.
  // clear() liso) desde que un bug real (26/8/2026) forzaba el prompt()
  // del PIN de servicio después de CADA turno cargado. El token ahora
  // vive en localStorage (27/8/2026), así que ya ni corre ese riesgo, pero
  // sigue sin tener sentido tocar más que las claves de agenda acá.
  function _invalidarCacheAgenda() {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key && (key.startsWith('agenda_sem_') || key.startsWith('agenda_mes_'))) {
        sessionStorage.removeItem(key);
      }
    }
  }

  /**
   * Asigna un nuevo turno (incluye sobreturnos sobre un slot de RIS).
   * Mismo contrato que API.asignar — Railway lo guarda en Postgres y lo
   * refleja en la hoja "Base de datos" para que Portada lo vea igual.
   * @param {object} datos  { nombre, apellido, dni, estudio, origen, fecha, hora, observaciones }
   */
  async function asignar(datos) {
    _invalidarCacheAgenda();
    return rpc('api_turnos_asignar', [datos]);
  }

  // ── anular/presente/modificar: Railway/Postgres es la fuente de verdad
  // (9/9/2026) — se identifica el turno por `turnoId` (turno_id de
  // Postgres, generado al toque al crearlo), no por la fila del Sheet.
  // La Sheet queda como espejo: Railway refleja para allá best-effort,
  // pero el resultado que ve la PWA nunca depende de que responda.

  /** Anula un turno existente. @param {string} turnoId */
  async function anular(turnoId) {
    _invalidarCacheAgenda();
    return rpc('api_turnos_anular', [{ turnoId }]);
  }

  /** Turno de internado que no se hizo: lo anula con el motivo y cancela su reclamo en reclamos-rmn. Devuelve { reclamo: { ok, encontrado, nroReclamo } }. */
  async function noRealizado(turnoId, motivo) {
    _invalidarCacheAgenda();
    return rpc('api_turnos_noRealizado', [{ turnoId, motivo }]);
  }

  /** Registra presente de un paciente. @param {string} turnoId */
  async function presente(turnoId) {
    return rpc('api_turnos_presente', [{ turnoId }]);
  }

  // Aviso "🔔 Paciente esperando" (9/10/2026) — ver js/avisosEspera.js.
  async function crearAvisoEspera(aviso) {
    return rpc('api_avisosEspera_crear', [aviso]);
  }
  async function marcarAvisoEsperaVisto(id, por) {
    return rpc('api_avisosEspera_marcarVisto', [{ id, por }]);
  }
  // Para el polling de fondo: nunca abre el prompt del PIN (cada 15 s sería
  // insoportable si la sesión venció) — sin sesión válida devuelve null y
  // listo; el PIN se pide cuando el usuario hace algo en la app, como siempre.
  async function leerAvisosEspera() {
    const token = localStorage.getItem(KEY_TOKEN);
    if (!token) return null;
    const json = await _post('api_avisosEspera_leer', [], token);
    return json && json.ok !== false ? (json.avisos || []) : null;
  }

  // Carga manual en Suitestensa (25/8/2026) — dada de baja 22/9/2026,
  // bot-cargar-suitestensa.js pausado ("ya no se usa"). Los wrappers
  // cargarEnSuitestensa/estadoSuitestensa se sacaron de acá junto con los
  // botones que los llamaban (ver js/views/lista.js).

  // Excepción horaria (28/8/2026) — dada de baja 22/9/2026 junto con el
  // resto de la carga manual en Suitestensa (bot pausado, "ya no se
  // usa"). Wrappers sacados de acá; el banner que los llamaba se sacó de
  // js/views/lista.js.

  /**
   * Reprograma un turno existente (fecha y/o estudio) en una sola operación.
   * @param {string} turnoId  turnoId del turno original
   * @param {object} datos    { tipo, nombre, apellido, dni, estudio, origen, fecha, hora, observaciones }
   */
  async function modificar(turnoId, datos) {
    _invalidarCacheAgenda();
    return rpc('api_turnos_modificar', [{ turnoId, ...datos }]);
  }

  // ── Etapa 2b (migración de lecturas): grilla semanal ────────────

  /**
   * Grilla semanal para vista administrativa.
   * Mismo contrato que API.agenda — reemplaza esa llamada en agenda.js/lista.js/stats.js.
   * @param {string} desde  dd/MM/yyyy
   * @param {number} dias   cantidad de días (default 7)
   * @param {number} paso   minutos por slot (20 / 40 / 60)
   */
  async function agenda(desde, dias = 7, paso = 40) {
    const data = await rpc('api_agenda_grilla', [{ desde, dias, paso }]);
    return data.dias;
  }

  // ── Etapa 2c (migración de lecturas): horarios disponibles ──────

  /**
   * Horarios disponibles para un estudio en una fecha.
   * Mismo contrato que API.slots — reemplaza esa llamada en js/views/turno.js.
   * @param {string} fecha   dd/MM/yyyy
   * @param {string} estudio nombre exacto del estudio (puede ser comma-separated)
   * @param {string} origen  AMBULATORIO | INTERNACIÓN | etc.
   */
  async function slots(fecha, estudio, origen = "AMBULATORIO", datosExcepcion = {}) {
    return rpc('api_agenda_slots', [{ fecha, estudio, origen, ...datosExcepcion }]);
  }

  // ── Etapa 2a (migración de lecturas): lista del día y búsqueda ──

  /**
   * Lista de turnos del día para técnicos.
   * Mismo contrato que API.turnos — reemplaza esa llamada en js/views/lista.js.
   * @param {string} fecha dd/MM/yyyy
   */
  async function turnos(fecha) {
    const data = await rpc('api_agenda_turnos', [fecha]);
    return data.turnos;
  }

  /**
   * Busca turnos por apellido y/o DNI.
   * Mismo contrato que API.buscar — reemplaza esa llamada en js/views/turno.js.
   */
  async function buscar(apellido, dni) {
    const data = await rpc('api_agenda_buscar', [{ apellido, dni }]);
    return data.turnos;
  }

  // ── Migración de Validaciones Agenda ────────────────────────────

  /**
   * Lista completa de validaciones de agenda (histórico + activas).
   * Mismo contrato que API.leerValidacionesAgenda (que leía la pestaña
   * "Validaciones Agenda" vía Apps Script) — reemplaza esa llamada en
   * js/views/validaciones.js.
   */
  async function leerValidacionesAgenda() {
    const data = await rpc('api_validacionesAgenda_leer');
    return data.filas;
  }

  /**
   * Marca (o desmarca) una validación como reportada. Railway-first: graba
   * en Postgres y refleja hacia la Sheet (ver rpc/validacionesAgenda.js).
   */
  async function marcarValidacionReportada(hash, reportado = true) {
    return rpc('api_validacionesAgenda_marcarReportada', [{ hash, reportado }]);
  }

  // ── Migración de Reglas Agenda ──────────────────────────────────
  // Acá Railway sí es la fuente de verdad (a diferencia de Config): esta
  // pestaña del Sheet solo se edita desde este modal, nunca a mano.

  /** Mismo contrato que API.leerReglasAgenda. */
  async function leerReglasAgenda() {
    const data = await rpc('api_reglasAgenda_leer');
    return data.reglas;
  }

  /** Upsert de una regla. Mismo contrato que API.guardarReglaAgenda. */
  async function guardarReglaAgenda(regla) {
    return rpc('api_reglasAgenda_guardar', [regla]);
  }

  /** Mismo contrato que API.eliminarReglaAgenda. */
  async function eliminarReglaAgenda(id) {
    return rpc('api_reglasAgenda_eliminar', [{ id }]);
  }

  // ── Límites de sobreturno ────────────────────────────────────────
  // Igual que Reglas Agenda, Railway es la fuente de verdad acá (no hay
  // pestaña de Sheet equivalente) — panel "Límites de sobreturno" en
  // Config. El rechazo real ocurre server-side dentro de asignar/modificar
  // de arriba (llega como error de rpc()).

  async function leerLimitesSobreturno() {
    const data = await rpc('api_limitesSobreturno_leer');
    return data.limites;
  }

  async function guardarLimiteSobreturno(limite) {
    return rpc('api_limitesSobreturno_guardar', [limite]);
  }

  async function eliminarLimiteSobreturno(id) {
    return rpc('api_limitesSobreturno_eliminar', [{ id }]);
  }

  async function leerLimitesTurnosFranja() {
    const data = await rpc('api_limitesTurnosFranja_leer');
    return data.limites;
  }

  async function guardarLimiteTurnosFranja(limite) {
    return rpc('api_limitesTurnosFranja_guardar', [limite]);
  }

  async function eliminarLimiteTurnosFranja(id) {
    return rpc('api_limitesTurnosFranja_eliminar', [{ id }]);
  }

  // ── Sugeridor de horario de sobreturno ──────────────────────────
  // Recomendación, no bloqueo: reusa el mismo verificarLimite/reglas que
  // ya corren server-side, más una heurística de "no encadenar dos
  // estudios pesados seguidos" (ver rpc/sobreturnoSugerir.js).

  /**
   * @param {object} datos { estudio, dni?, fecha? (dd/MM/yyyy), dias? }
   */
  async function sugerirSobreturno(datos) {
    return rpc('api_sobreturno_sugerir', [datos]);
  }

  /** Parámetros de la heurística del sugeridor — panel Config → "Reglas de asignación de sobreturno". */
  async function leerConfigSugerirSobreturno() {
    const data = await rpc('api_sobreturnoSugerir_leerConfig');
    return data.config;
  }

  async function guardarConfigSugerirSobreturno(config) {
    return rpc('api_sobreturnoSugerir_guardarConfig', [config]);
  }

  /** Reglas propias del sugeridor (origen/estudio + ventana) — exclusivas de acá, nunca llegan al bot de Validaciones. */
  async function leerReglasSugerirSobreturno() {
    const data = await rpc('api_sobreturnoSugerir_leerReglas');
    return data.reglas;
  }

  async function guardarReglaSugerirSobreturno(regla) {
    return rpc('api_sobreturnoSugerir_guardarRegla', [regla]);
  }

  async function eliminarReglaSugerirSobreturno(id) {
    return rpc('api_sobreturnoSugerir_eliminarRegla', [{ id }]);
  }

  /** Bloqueos/franjas exclusivas de Config (equipo parado, descompresión) — mismo blob que ya consulta el sugeridor server-side. Solo lectura. */
  async function obtenerAgendaConfig() {
    return rpc('api_agendaConfig_obtener');
  }

  /** Minutos estimados que ocupa cada práctica de RIS (mismo tramos " · ", misma fórmula del sugeridor de sobreturno) — para saber cuánto dura de verdad un estudio de RIS sin turno propio. practicas: string[]. Devuelve number[] en el mismo orden. */
  async function estimarDuracionesPractica(practicas) {
    const r = await rpc('api_tiempoPractica_estimarDuraciones', [practicas]);
    return r.duraciones || [];
  }

  async function obtenerAgendaPreviewSemanal() {
    const data = await rpc('api_agenda_previewSemanal');
    return data.dias;
  }

  // ── Franjas preferidas por estudio (sugeridor) ──────────────────
  async function leerFranjasPreferidasSugerir() {
    const data = await rpc('api_sobreturnoSugerir_leerFranjasPreferidas');
    return data.franjas;
  }

  async function guardarFranjaPreferidaSugerir(franja) {
    return rpc('api_sobreturnoSugerir_guardarFranjaPreferida', [franja]);
  }

  async function eliminarFranjaPreferidaSugerir(id) {
    return rpc('api_sobreturnoSugerir_eliminarFranjaPreferida', [{ id }]);
  }

  // ── Categorías de estudio (#MSK, #NEURO, etc.) ──────────────────
  // Reutilizables desde "Reglas específicas" y "Franjas preferidas" del
  // sugeridor (no desde Reglas Agenda compartida — ver rpc/categoriasEstudio.js).
  async function leerCategoriasEstudio() {
    const data = await rpc('api_categoriasEstudio_leer');
    return data.categorias;
  }

  async function guardarCategoriaEstudio(categoria) {
    return rpc('api_categoriasEstudio_guardar', [categoria]);
  }

  async function eliminarCategoriaEstudio(codigo) {
    return rpc('api_categoriasEstudio_eliminar', [{ codigo }]);
  }

  // ── Quién asigna el turno ────────────────────────────────────────
  // Lista editable de personas que pueden figurar como "quién está dando
  // el turno" — obligatorio en el panel de turno, mismo criterio que ya
  // usa Portada. Separada de la tabla de técnicos de guardias.

  async function leerAsignadoresTurno() {
    const data = await rpc('api_asignadoresTurno_leer');
    return data.nombres;
  }

  async function guardarAsignadoresTurno(nombres) {
    return rpc('api_asignadoresTurno_guardar', [{ nombres }]);
  }

  // ── Priorización de informes (23/9/2026, a pedido) ──────────────
  // Cola manual compartida: buscar un DNI contra `estudios` (RIS) y
  // sumarlo a la lista, o cargarlo a mano si no aparece ahí.

  async function buscarEstudioPorDni(dni) {
    const data = await rpc('api_buscarEstudioPorDNI', [dni]);
    return data.estudios;
  }

  async function leerListaPrioridad() {
    const data = await rpc('api_listaPrioridad_leer');
    return data.items;
  }

  async function leerResueltosListaPrioridad() {
    const data = await rpc('api_listaPrioridad_leerResueltos');
    return data.items;
  }

  async function agregarAListaPrioridad(datos) {
    return rpc('api_listaPrioridad_agregar', [datos]);
  }

  async function quitarDeListaPrioridad(id) {
    return rpc('api_listaPrioridad_quitar', [id]);
  }

  async function reactivarListaPrioridad(id) {
    return rpc('api_listaPrioridad_reactivar', [id]);
  }

  async function verificarPelPorDni(dni, fecha) {
    return rpc('api_listaPrioridad_verificarPel', [dni, fecha]);
  }

  // Lectura liviana para el polling después de disparar verificarPelPorDni
  // — no cruza reclamos-rmn-backend por HTTP como leerListaPrioridad.
  async function leerEstadoPelItem(dni, fecha) {
    return rpc('api_listaPrioridad_leerEstadoPel', [dni, fecha]);
  }

  // Botón "Verificar todos en PEL" (24/9/2026) — un solo bot recorre TODOS
  // los pacientes activos de la lista en una sola sesión de PEL.
  /** soloSinVerificar: "Súper verificador" — solo lo nunca verificado (o con el criterio viejo por DNI). */
  async function verificarPelTodos(soloSinVerificar) {
    return rpc('api_listaPrioridad_verificarPelTodos', [{ soloSinVerificar: !!soloSinVerificar }]);
  }

  // Polling del lote — trae pel_verificacion_manual entera de una, sin
  // cruzar reclamos-rmn-backend (ver rpc/listaPrioridad.js, pensada para
  // no pegarle a esa API cada 30s durante los ~30 minutos que tarda el lote).
  async function leerEstadoPelTodos() {
    const data = await rpc('api_listaPrioridad_leerEstadoPelTodos', []);
    return data.verificaciones;
  }

  async function marcarVerificadoManualListaPrioridad(id, verificado) {
    return rpc('api_listaPrioridad_marcarVerificadoManual', [id, verificado]);
  }

  // ── Mis licencias (30/9/2026): misma tabla que Licencias del panel de
  // jefatura (sistema2). Todo con nombre + DNI: el servidor solo devuelve
  // lo del técnico validado (nadie ve lo de los demás).
  async function reglasLicencias() {
    return (await rpc('api_vac_reglas', [])).reglas || [];
  }
  async function tecnicosLicencias() {
    return (await rpc('api_vac_tecnicosLista', [])).tecnicos || [];
  }
  async function misLicencias(tecnico, dni) {
    return rpc('api_vac_misLicencias', [{ tecnico, dni }]);
  }
  /** @param {object} datos { tecnico, dni, tipo, fechaInicio, fechaFin (AAAA-MM-DD), observaciones } */
  async function solicitarLicencia(datos) {
    return rpc('api_vac_solicitar', [datos]);
  }
  async function cancelarSolicitudLicencia(id, tecnico, dni) {
    return rpc('api_vac_cancelarSolicitud', [id, tecnico, dni]);
  }

  async function limpiarNoEncontradoListaPrioridad(id) {
    return rpc('api_listaPrioridad_limpiarNoEncontrado', [id]);
  }

  async function resolverYArchivarReclamoDesdeLista(reclamoId) {
    return rpc('api_listaPrioridad_resolverYArchivar', [reclamoId]);
  }

  // ── Config de agenda (corte de Sheets, 25/8/2026) ───────────────
  // Feriados, franjas recurrentes, bloqueos, restricciones por
  // código/origen/propia y catálogo de estudios — antes vivían en la hoja
  // "Config" del Sheet, ahora son tablas propias en Postgres (Config →
  // Fase 4 del corte). Cada una es CRUD directo por id (o por clave natural
  // en feriados/estudios), sin el paso intermedio de reescribir un array
  // completo que usaba el Sheet.

  async function leerAgendaFeriados() {
    const data = await rpc('api_agendaFeriados_leer');
    return data.feriados;
  }
  async function guardarAgendaFeriado(feriado) {
    return rpc('api_agendaFeriados_guardar', [feriado]);
  }
  async function eliminarAgendaFeriado(id) {
    return rpc('api_agendaFeriados_eliminar', [{ id }]);
  }

  async function leerAgendaFranjas() {
    const data = await rpc('api_agendaFranjas_leer');
    return data.franjas;
  }
  async function guardarAgendaFranja(franja) {
    return rpc('api_agendaFranjas_guardar', [franja]);
  }
  async function eliminarAgendaFranja(id) {
    return rpc('api_agendaFranjas_eliminar', [{ id }]);
  }

  async function leerAgendaBloqueos() {
    const data = await rpc('api_agendaBloqueos_leer');
    return data.bloqueos;
  }
  async function guardarAgendaBloqueo(bloqueo) {
    return rpc('api_agendaBloqueos_guardar', [bloqueo]);
  }
  async function eliminarAgendaBloqueo(id) {
    return rpc('api_agendaBloqueos_eliminar', [{ id }]);
  }

  async function leerAgendaRestriccionesHorarias() {
    const data = await rpc('api_agendaRestriccionesHorarias_leer');
    return data.restricciones;
  }
  async function guardarAgendaRestriccionHoraria(restriccion) {
    return rpc('api_agendaRestriccionesHorarias_guardar', [restriccion]);
  }
  async function eliminarAgendaRestriccionHoraria(id) {
    return rpc('api_agendaRestriccionesHorarias_eliminar', [{ id }]);
  }

  async function leerAgendaRestriccionesOrigen() {
    const data = await rpc('api_agendaRestriccionesOrigen_leer');
    return data.restricciones;
  }
  async function guardarAgendaRestriccionOrigen(restriccion) {
    return rpc('api_agendaRestriccionesOrigen_guardar', [restriccion]);
  }
  async function eliminarAgendaRestriccionOrigen(id) {
    return rpc('api_agendaRestriccionesOrigen_eliminar', [{ id }]);
  }

  async function leerAgendaRestriccionesPropia() {
    const data = await rpc('api_agendaRestriccionesPropia_leer');
    return data.restricciones;
  }
  async function guardarAgendaRestriccionPropia(restriccion) {
    return rpc('api_agendaRestriccionesPropia_guardar', [restriccion]);
  }
  async function eliminarAgendaRestriccionPropia(id) {
    return rpc('api_agendaRestriccionesPropia_eliminar', [{ id }]);
  }

  async function leerAgendaEstudiosCatalogo() {
    const data = await rpc('api_agendaEstudiosCatalogo_leer');
    return data.estudios;
  }
  async function guardarAgendaEstudio(estudio) {
    return rpc('api_agendaEstudiosCatalogo_guardar', [estudio]);
  }
  async function eliminarAgendaEstudio(id) {
    return rpc('api_agendaEstudiosCatalogo_eliminar', [{ id }]);
  }

  // ── PIN por rol (corte de Sheets, 25/8/2026) ────────────────────
  async function validarPinRol(rol, pin) {
    return rpc('api_pinRoles_validar', [{ rol, pin }]);
  }
  async function cambiarPinRol(rol, pinActual, pinNuevo) {
    return rpc('api_pinRoles_cambiar', [{ rol, pinActual, pinNuevo }]);
  }

  // ── Parte diario (corte de Sheets, 25/8/2026) ───────────────────
  // Reemplaza a API.escribirRIS/verificarRIS/actualizarEstadosRIS/
  // actualizarPracticasRIS (Apps Script, escribían a BD_RIS — hoja que ya
  // nadie lee). Mismo contrato de entrada/salida, ahora contra Postgres.
  async function verificarParteRIS(fecha) {
    return rpc('api_parte_verificarRis', [fecha]);
  }
  async function escribirParteRIS(fecha, filas) {
    return rpc('api_parte_escribirRis', [fecha, filas]);
  }
  async function actualizarEstadosParteRIS(fecha, items) {
    return rpc('api_parte_actualizarEstados', [fecha, items]);
  }
  async function actualizarPracticasParteRIS(fecha, items) {
    return rpc('api_parte_actualizarPracticas', [fecha, items]);
  }

  // ── Actualizar agenda para todos (27/8/2026) ────────────────────
  // leerAgendaRefrescarPublico: polling sin sesión (App.init lo llama antes
  // de saber si hay token). marcarAgendaRefrescar: solo lo usa el botón de
  // jefatura/admin en el topbar.
  async function leerAgendaRefrescarPublico() {
    return _rpcPublico('api_agendaRefrescar_leer');
  }
  async function marcarAgendaRefrescar() {
    return rpc('api_agendaRefrescar_marcar');
  }

  // ── Forzar recarga completa de la app en todas las ventanas (28/8/2026)
  // — a diferencia de lo de arriba (solo refresca datos de agenda), esto
  // hace location.reload() real en cada ventana abierta. Usar solo tras
  // un deploy de la PWA. ───────────────────────────────────────────────
  async function leerPwaRecargarPublico() {
    return _rpcPublico('api_pwaRecargar_leer');
  }
  async function marcarPwaRecargar() {
    return rpc('api_pwaRecargar_marcar');
  }

  // ── Agendas especiales NCX/Neurología (26/8/2026) ───────────────
  // Uso desde el SPA principal (login normal, sesión ya abierta) — para
  // Config (editar ventana) y "Verificar agendas especiales" (sidebar).
  async function leerAgendaEspecialConfig() {
    const data = await rpc('api_agendaEspecial_leerConfig');
    return data.config;
  }
  async function guardarAgendaEspecialConfig(datos) {
    return rpc('api_agendaEspecial_guardarConfig', [datos]);
  }
  async function leerAgendaEspecialTurnos(pendientesSolo = true) {
    const data = await rpc('api_agendaEspecial_leerTurnos', [{ pendientesSolo }]);
    return data.turnos;
  }
  async function marcarAgendaEspecialCargado(id, cargado = true) {
    return rpc('api_agendaEspecial_marcarCargado', [{ id, cargado }]);
  }

  // ── Botones del sidebar por rol (27/8/2026) ─────────────────────
  // leerMenuRolesPublico (sin login) la usa App al arrancar para armar el
  // sidebar de cualquier rol; guardar/cambiarPin están en Config
  // (protegido con el PIN propio de este panel, distinto del de
  // jefatura/admin).
  async function leerMenuRolesPublico() {
    const data = await _rpcPublico('api_menuRoles_leer');
    return data.config;
  }
  async function guardarMenuRoles(pin, config) {
    return rpc('api_menuRoles_guardar', [{ pin, config }]);
  }
  async function cambiarPinMenuRoles(pinActual, pinNuevo) {
    return rpc('api_menuRoles_cambiarPin', [{ pinActual, pinNuevo }]);
  }

  // ── Agendas especiales — llamadas públicas (sin login de Railway) ──
  // Las usan ncx.html/neurologia.html: páginas propias para coordinadores
  // externos que solo tienen el PIN de su especialidad, no una sesión de
  // la app. Van directo por fetch, sin pasar por _getToken()/rpc() (que
  // pedirían el PIN de servicio interno, algo que esta gente no debería
  // ni necesita conocer).
  async function _rpcPublico(fn, args = []) {
    const resp = await fetch(`${RAILWAY_URL}/api/rpc/${fn}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ args })
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const json = await resp.json();
    if (json.apagado) throw _avisarApagado(json);
    if (json.ok === false) throw new Error(json.error || 'Error desconocido de Railway');
    return json;
  }
  async function agendaEspecialConfigPublico() {
    const data = await _rpcPublico('api_agendaEspecial_leerConfig');
    return data.config;
  }
  async function agendaEspecialEstudiosPublico(tipo, pin) {
    const data = await _rpcPublico('api_agendaEspecial_leerEstudios', [{ tipo, pin }]);
    return data.estudios;
  }
  async function agendaEspecialPropiosPublico(tipo, pin) {
    const data = await _rpcPublico('api_agendaEspecial_leerPropios', [{ tipo, pin }]);
    return data.turnos;
  }
  async function agendaEspecialAsignarPublico(datos) {
    return _rpcPublico('api_turnos_asignarEspecialPublico', [datos]);
  }
  async function agendaEspecialAnularPublico(tipo, pin, id) {
    return _rpcPublico('api_turnos_anularEspecialPublico', [{ tipo, pin, id }]);
  }
  async function agendaEspecialModificarPublico(datos) {
    return _rpcPublico('api_turnos_modificarEspecialPublico', [datos]);
  }

  return {
    verificarApagado,
    rpc, leerRISRango, leerCardiologia, asignar, anular, noRealizado, presente,
    crearAvisoEspera, leerAvisosEspera, marcarAvisoEsperaVisto,
    modificar, turnos, buscar, agenda, slots,
    leerValidacionesAgenda, marcarValidacionReportada, leerReglasAgenda, guardarReglaAgenda, eliminarReglaAgenda,
    leerLimitesSobreturno, guardarLimiteSobreturno, eliminarLimiteSobreturno,
    leerLimitesTurnosFranja, guardarLimiteTurnosFranja, eliminarLimiteTurnosFranja,
    sugerirSobreturno,
    leerConfigSugerirSobreturno, guardarConfigSugerirSobreturno,
    leerReglasSugerirSobreturno, guardarReglaSugerirSobreturno, eliminarReglaSugerirSobreturno,
    obtenerAgendaConfig, estimarDuracionesPractica, leerAsignadoresTurno, guardarAsignadoresTurno,
    buscarEstudioPorDni, leerListaPrioridad, leerResueltosListaPrioridad, agregarAListaPrioridad,
    quitarDeListaPrioridad, reactivarListaPrioridad, verificarPelPorDni, leerEstadoPelItem,
    verificarPelTodos, leerEstadoPelTodos,
    marcarVerificadoManualListaPrioridad, limpiarNoEncontradoListaPrioridad, resolverYArchivarReclamoDesdeLista,
    reglasLicencias, tecnicosLicencias, misLicencias, solicitarLicencia, cancelarSolicitudLicencia,
    leerFranjasPreferidasSugerir, guardarFranjaPreferidaSugerir, eliminarFranjaPreferidaSugerir,
    leerCategoriasEstudio, guardarCategoriaEstudio, eliminarCategoriaEstudio,
    leerAgendaFeriados, guardarAgendaFeriado, eliminarAgendaFeriado,
    obtenerAgendaPreviewSemanal,
    leerAgendaFranjas, guardarAgendaFranja, eliminarAgendaFranja,
    leerAgendaBloqueos, guardarAgendaBloqueo, eliminarAgendaBloqueo,
    leerAgendaRestriccionesHorarias, guardarAgendaRestriccionHoraria, eliminarAgendaRestriccionHoraria,
    leerAgendaRestriccionesOrigen, guardarAgendaRestriccionOrigen, eliminarAgendaRestriccionOrigen,
    leerAgendaRestriccionesPropia, guardarAgendaRestriccionPropia, eliminarAgendaRestriccionPropia,
    leerAgendaEstudiosCatalogo, guardarAgendaEstudio, eliminarAgendaEstudio,
    validarPinRol, cambiarPinRol,
    verificarParteRIS, escribirParteRIS, actualizarEstadosParteRIS, actualizarPracticasParteRIS,
    leerAgendaEspecialConfig, guardarAgendaEspecialConfig, leerAgendaEspecialTurnos, marcarAgendaEspecialCargado,
    agendaEspecialConfigPublico, agendaEspecialEstudiosPublico, agendaEspecialPropiosPublico, agendaEspecialAsignarPublico,
    agendaEspecialAnularPublico, agendaEspecialModificarPublico,
    leerMenuRolesPublico, guardarMenuRoles, cambiarPinMenuRoles,
    leerAgendaRefrescarPublico, marcarAgendaRefrescar,
    leerPwaRecargarPublico, marcarPwaRecargar
  };
})();
