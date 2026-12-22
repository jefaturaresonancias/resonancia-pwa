// js/app.js — Controlador principal de la PWA

const App = (() => {
  let _viewActual = "";
  let _toastTimer = null;

  // Botones del sidebar por rol (27/8/2026, editable desde Config) — estos
  // valores son el fallback si todavía no llegó la respuesta del servidor
  // (o falló), para que el sidebar no se rompa nunca; se pisan apenas
  // resuelve _cargarMenuRolesConfig() en init().
  let _menuRolesConfig = {
    administrativo: ["nav-agenda", "nav-turno", "nav-buscar", "nav-reclamos", "nav-turnos-informes", "nav-agenda-especial"],
    tecnico: ["nav-agenda", "nav-turno", "nav-reclamos", "nav-buscar", "nav-lista"]
  };
  async function _cargarMenuRolesConfig() {
    try {
      const cfg = await RailwayAPI.leerMenuRolesPublico();
      if (cfg && Array.isArray(cfg.administrativo) && Array.isArray(cfg.tecnico)) _menuRolesConfig = cfg;
    } catch (e) { /* se queda con el fallback de arriba */ }
  }

  // Actualizar agenda para todos (27/8/2026) — jefatura/admin marca el
  // disparador desde el topbar; cada ventana abierta hace polling liviano
  // (sin sesión) y se refresca sola apenas ve un timestamp más nuevo que
  // el que tenía. _ultimoRefrescoTs arranca con el valor que ya existía al
  // cargar la página para no disparar un refresh falso al abrir.
  let _ultimoRefrescoTs = 0;
  const POLL_REFRESCO_MS = 60 * 1000;
  const REFRESCO_PERIODICO_MS = 15 * 60 * 1000;

  async function _chequearRefrescoRemoto() {
    try {
      const { ts } = await RailwayAPI.leerAgendaRefrescarPublico();
      if (ts > _ultimoRefrescoTs) {
        const esPrimeraLectura = _ultimoRefrescoTs === 0;
        _ultimoRefrescoTs = ts;
        if (!esPrimeraLectura && _viewActual === "agenda") {
          AgendaView.cargar(true);
          toast("Agenda actualizada", "ok");
        }
      }
    } catch (e) { /* sin conexión momentánea, se reintenta en el próximo poll */ }
  }

  // Forzar recarga completa de la app (28/8/2026) — a diferencia de lo de
  // arriba, esto SIEMPRE hace location.reload() apenas ve un timestamp más
  // nuevo, sin importar en qué vista esté cada uno. Se usa tras un deploy
  // de resonancia-pwa para que los técnicos con la app ya abierta no se
  // queden con el HTML/JS viejo hasta acordarse de F5 a mano.
  let _ultimoRecargaTs = 0;
  async function _chequearRecargaRemota() {
    try {
      const { ts } = await RailwayAPI.leerPwaRecargarPublico();
      if (_ultimoRecargaTs === 0) { _ultimoRecargaTs = ts; return; } // baseline, no recargar al abrir
      if (ts > _ultimoRecargaTs) { location.reload(); }
    } catch (e) { /* sin conexión momentánea, se reintenta en el próximo poll */ }
  }

  // ── Toast global ──────────────────────────────────────────
  function toast(msg, tipo = "") {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.className = "toast" + (tipo ? " " + tipo : "");
    el.classList.remove("hidden");
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(() => el.classList.add("hidden"), 4000);
  }

  // ── Mostrar / ocultar views ───────────────────────────────
  function showView(id) {
    // Mis licencias: la sesión (nombre + DNI) se cierra al ir a cualquier otra vista.
    if (id !== "licencias") LicenciasView.cerrar();
    // Tooltips de la grilla de agenda (agenda.js, .tooltip-turno) se
    // agregan sueltos a document.body al pasar el mouse y se sacan recién
    // en mouseleave — si la celda que los abrió se destruye antes (un
    // re-render de la grilla, o cambiar de vista mientras el mouse seguía
    // encima), ese mouseleave nunca llega y el cuadrito queda pegado en
    // pantalla para siempre, incluso arriba de otras vistas (bug real
    // encontrado 11/9/2026). Barrida acá, en el único lugar por el que pasa
    // cualquier cambio de vista, así no importa cuál fue la causa puntual.
    document.querySelectorAll(".tooltip-turno").forEach(el => el.remove());
    document.querySelectorAll(".view").forEach(v => v.classList.add("hidden"));
    document.querySelectorAll(".nav-btn").forEach(b => b.classList.remove("active"));
    const view = document.getElementById("view-" + id);
    const btn  = document.getElementById("nav-" + id);
    if (view) view.classList.remove("hidden");
    if (btn)  btn.classList.add("active");
    _viewActual = id;
    // "Nuevo turno" es una acción/modal, no una vista real — si refrescan
    // estando ahí, que caiga en Agenda (no en lo que estaban viendo antes
    // de abrirla).
    try { sessionStorage.setItem("ultimaVista", id === "turno" ? "agenda" : id); } catch (e) {}

    // Cargar datos de la vista al activarla
    if (id === "agenda") AgendaView.cargar(true);
    if (id === "lista")  ListaView.cargar();
    if (id === "turno")  { TurnoView.abrirPanel(); return; }
    if (id === "pami")   PamiView.cargar();
    if (id === "config") ConfigView.cargar();
    if (id === "validaciones") ValidacionesView.cargar();
    if (id === "priorizacion") PriorizacionView.cargar();
    if (id === "licencias") LicenciasView.cargar();
    if (id === "agenda-especial") AgendaEspecialView.cargar();
  }

  // ── Abrir turno con fecha/hora prellenos (desde agenda) ───
  function abrirTurnoConFechaHora(fecha, hora) {
    TurnoView.abrirPanel(fecha, hora);
  }

  // ── Mostrar opciones de un turno (click en celda) ─────────
  let _turnoSeleccionado = null;

  function mostrarOpcionesTurno(fila, tooltipEncoded, fecha, mins, turnoId) {
    if (!fila) return;
    const tip = tooltipEncoded ? decodeURIComponent(tooltipEncoded) : "";
    _turnoSeleccionado = { fila: parseInt(fila), turnoId, tooltip: tip, fecha, mins };

    // "NO ASIGNADO EN RIS" viaja como texto plano dentro de tip (también se
    // usa tal cual en el confirm() nativo de "Anular", que no interpreta
    // HTML) — acá sí se renderiza como HTML, así que se resalta en rojo.
    const tipHtml = tip.replace("NO ASIGNADO EN RIS", '<span style="color:#c62828;font-weight:700">NO ASIGNADO EN RIS</span>')
      .replace("SIN SOLICITUD DIGITAL", '<span style="color:#c62828;font-weight:700">SIN SOLICITUD DIGITAL</span>');
    const tipHtmlPiso = ExcepcionPin.resaltar(PedidoPiso.resaltar(tipHtml));
    // "🚫 No se realizó" (2/10/2026, a pedido): solo turnos de internación
    // (línea 4 del tooltip = origen). Anula el turno con el motivo y cancela
    // el reclamo del internado en reclamos-rmn — el médico lo ve al buscarlo.
    const esInternacion = /INTERNACI/i.test(tip.split("\n")[3] || "");
    const MOTIVOS_NO_REALIZADO = ["Alta", "Paciente inestable / no apto", "No bajó de piso", "Sin preparación / ayuno", "Falla del equipo", "Otro"];
    const body = document.getElementById("panel-opciones-body");
    body.innerHTML = `
      <div style="background:var(--bg);border-radius:8px;padding:1rem;font-size:13px;white-space:pre-line;color:var(--text-2)">${tipHtmlPiso}</div>
      <button id="btn-op-modificar" class="btn-primary" style="padding:12px;font-size:14px">✏️ Modificar turno</button>
      <button id="btn-op-anular" style="padding:12px;font-size:14px;border-radius:6px;border:2px solid var(--danger);background:transparent;color:var(--danger);font-weight:700;cursor:pointer">🗑 Anular turno</button>
      ${esInternacion ? `
      <button id="btn-op-norealizado" style="padding:12px;font-size:14px;border-radius:6px;border:2px solid var(--warn);background:transparent;color:var(--warn);font-weight:700;cursor:pointer">🚫 No se realizó (internado)</button>
      <div id="op-nr-form" class="hidden" style="display:flex;flex-direction:column;gap:8px;padding:.85rem;border:1px solid var(--warn);border-radius:8px;background:var(--warn-bg)">
        <div style="font-size:12px;font-weight:700;color:var(--warn)">¿Por qué no se realizó? Se anula el turno y se cancela el reclamo del internado en reclamos.</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px">
          ${MOTIVOS_NO_REALIZADO.map(m => `<button type="button" class="btn-sm op-nr-motivo" data-motivo="${m}">${m}</button>`).join("")}
        </div>
        <textarea id="op-nr-detalle" rows="2" placeholder="Detalle (opcional)" style="padding:8px;border:1px solid var(--border);border-radius:6px;font:inherit;font-size:13px;resize:vertical"></textarea>
        <button id="btn-op-nr-confirmar" class="btn-primary" style="padding:10px;font-size:13px">Confirmar: no se realizó</button>
      </div>` : ""}
    `;

    if (esInternacion) {
      let motivoElegido = "";
      document.getElementById("btn-op-norealizado").addEventListener("click", () => {
        document.getElementById("op-nr-form").classList.toggle("hidden");
      });
      body.querySelectorAll(".op-nr-motivo").forEach(b => b.addEventListener("click", () => {
        motivoElegido = b.dataset.motivo;
        body.querySelectorAll(".op-nr-motivo").forEach(x => {
          const sel = x === b;
          x.style.background = sel ? "var(--warn)" : "";
          x.style.color = sel ? "#fff" : "";
          x.style.borderColor = sel ? "var(--warn)" : "";
        });
      }));
      document.getElementById("btn-op-nr-confirmar").addEventListener("click", async (ev) => {
        const detalle = document.getElementById("op-nr-detalle").value.trim();
        const motivo = [motivoElegido, detalle].filter(Boolean).join(" — ");
        if (!motivo) { toast("Elegí un motivo o escribí el detalle", "warn"); return; }
        if (!confirm(`¿Confirmar que NO se realizó?\n\n${tip}\n\nMotivo: ${motivo}\n\nSe anula el turno y se cancela el reclamo del internado en reclamos.`)) return;
        const turnoId = _turnoSeleccionado.turnoId;
        const btn = ev.currentTarget;
        body.querySelectorAll("button").forEach(x => { x.disabled = true; });
        btn.textContent = "Guardando…";
        try {
          const res = await RailwayAPI.noRealizado(turnoId, motivo);
          const r = res.reclamo || {};
          if (r.ok && r.encontrado) toast(`Turno anulado — reclamo #${r.nroReclamo} cancelado en reclamos`, "ok");
          else if (r.ok) toast("Turno anulado — no se encontró el reclamo del internado en reclamos (avisale al médico)", "warn");
          else toast("Turno anulado, pero no se pudo avisar a reclamos: " + (r.error || "error"), "error");
          cerrarOpcionesTurno();
          refrescarAgenda();
        } catch (e) {
          console.error("Error marcando no realizado:", e);
          toast("Error: " + e.message, "error");
          body.querySelectorAll("button").forEach(x => { x.disabled = false; });
          btn.textContent = "Confirmar: no se realizó";
        }
      });
    }

    document.getElementById("btn-op-anular").addEventListener("click", async (ev) => {
      if (!confirm(`¿Anular este turno?\n\n${tip}\n\nEsta acción no se puede deshacer.`)) return;
      // Fila capturada ahora, no leída de _turnoSeleccionado después del
      // await — y botones deshabilitados mientras está en curso, para que
      // un click doble (o un PIN de sesión vencido pidiéndose de nuevo por
      // detrás del confirm()) no deje todo en un estado raro sin avisar.
      const turnoIdAAnular = _turnoSeleccionado.turnoId;
      const btnAnular = ev.currentTarget;
      const btnModificar = document.getElementById("btn-op-modificar");
      btnAnular.disabled = true; btnModificar.disabled = true;
      btnAnular.textContent = "Anulando…";
      try {
        await RailwayAPI.anular(turnoIdAAnular);
        toast("Turno anulado", "ok");
        cerrarOpcionesTurno();
        refrescarAgenda();
      } catch(e) {
        console.error("Error anulando turno:", e);
        toast("Error al anular: " + e.message, "error");
        btnAnular.disabled = false; btnModificar.disabled = false;
        btnAnular.textContent = "🗑 Anular turno";
      }
    });

    document.getElementById("btn-op-modificar").addEventListener("click", () => {
      const turnoIdGuardado = _turnoSeleccionado.turnoId;
      const tipGuardado  = tip;
      const { fecha, mins } = _turnoSeleccionado;
      cerrarOpcionesTurno();
      TurnoView.abrirPanelModificar(turnoIdGuardado, tipGuardado, fecha, mins);
    });

    document.getElementById("panel-opciones-turno").style.display = "flex";
    document.getElementById("panel-overlay-turno").style.display = "block";
  }

  function cerrarOpcionesTurno() {
    document.getElementById("panel-opciones-turno").style.display = "none";
    document.getElementById("panel-overlay-turno").style.display = "none";
    _turnoSeleccionado = null;
  }

  // ── Refrescar agenda tras asignar/anular/modificar turno ──
  // forzar=true a propósito: aunque asignar/anular/modificar ya invalidan
  // la cache de sessionStorage antes de llamar al RPC, forzar acá es un
  // resguardo barato para no depender de ese orden si algo cambia.
  function refrescarAgenda() {
    if (_viewActual === "agenda") AgendaView.cargar(true);
  }

  // ── Actualizar label del rol en topbar ───────────────────
  function _actualizarRolUI(vistaRestaurar) {
    const rol = Config.getRol();
    const badge = document.getElementById("topbar-rol-label");
    badge.textContent = rol === "tecnico" ? "Técnico"
                      : rol === "jefatura" ? "Jefatura"
                      : rol === "admin"    ? "Admin"
                      : "Administrativo";

    // Mostrar/ocultar items según rol
    document.querySelectorAll(".admin-only").forEach(el => {
      el.style.display = (rol === "administrativo" || rol === "jefatura" || rol === "admin") ? "" : "none";
    });
    document.querySelectorAll(".tecnico-only").forEach(el => {
      el.style.display = rol === "tecnico" ? "" : "none";
    });
    document.querySelectorAll(".jefatura-only").forEach(el => {
      el.style.display = (rol === "jefatura" || rol === "admin") ? "" : "none";
    });
    // Solo jefatura (no admin): Jefatura y Estadísticas quedan afuera del rol admin.
    document.querySelectorAll(".jefatura-exclusivo").forEach(el => {
      el.style.display = (rol === "jefatura") ? "" : "none";
    });
    document.querySelectorAll(".admin-jefatura-only").forEach(el => {
      el.style.display = (rol === "admin" || rol === "jefatura") ? "" : "none";
    });

    // Reordenar nav: técnico ve Lista primero
    const navAgenda = document.getElementById("nav-agenda");
    const navLista  = document.getElementById("nav-lista");

    // "Lista del día" (26/8/2026, ver plan "Disparo manual de carga en
    // Suitestensa"): el botón solo tiene la clase .tecnico-only en el
    // HTML, así que hace falta este chequeo dedicado DESPUÉS del loop
    // genérico de arriba para que gane la decisión final (agregarle una
    // segunda clase genérica al mismo botón no sirve: los loops de las
    // distintas clases se pisarían entre sí según el orden en que corren).
    // Habilitado también para administrativo (pedido del usuario,
    // 17/9/2026) — esto solo lo hace ELEGIBLE; si se ve de verdad para
    // administrativo lo termina de decidir el panel "Botones del menú por
    // rol" de Config (_menuRolesConfig más abajo), igual que cualquier
    // otro botón de ese rol.
    navLista.style.display = (rol === "tecnico" || rol === "administrativo" || rol === "admin" || rol === "jefatura") ? "" : "none";

    if (rol === "tecnico") {
      navLista.style.order  = "1";
      navAgenda.style.order = "2";
    } else {
      navAgenda.style.order = "1";
      navLista.style.order  = "2";
    }
    document.getElementById("nav-cambiar-pin").style.order = "99";

    // Menú acotado por rol (25/8/2026, editable desde Config a partir del
    // 27/8/2026 — ver _menuRolesConfig arriba) para administrativo y
    // técnico: el resto de los botones queda oculto salvo que ese rol los
    // tenga en su lista. Solo se filtra contra ids que ya pasaron el
    // chequeo de clase (admin-only/tecnico-only/etc.) de arriba, así un
    // id guardado a mano nunca puede destapar algo reservado a otro nivel.
    if (_menuRolesConfig[rol]) {
      const visibles = _menuRolesConfig[rol].filter(id => {
        const el = document.getElementById(id);
        return el && el.style.display !== "none";
      });
      document.querySelectorAll("#sidebar .nav-btn").forEach(el => {
        if (!visibles.includes(el.id)) el.style.display = "none";
      });
      visibles.forEach((id, i) => { document.getElementById(id).style.display = ""; document.getElementById(id).style.order = String(i + 1); });
    }

    // Orden personalizado por el usuario (arrastrando) para este rol, si
    // guardó uno — pisa el orden por defecto de arriba.
    const ordenGuardado = _cargarOrdenSidebar(rol);
    if (ordenGuardado) _aplicarOrdenSidebar(ordenGuardado);

    // Vista a restaurar: la que se pide (última vista antes de refrescar),
    // pero solo si sigue siendo accesible para este rol — si no, a Agenda.
    let defaultView = vistaRestaurar || "agenda";
    const navBtn = document.getElementById("nav-" + defaultView);
    if (!navBtn || navBtn.style.display === "none") defaultView = "agenda";

    showView(defaultView);
    // Globo del asistente (21/12/2026): solo jefatura y admin.
    if (typeof Asistente !== "undefined") Asistente.actualizar(rol);
  }

  // ── PIN de jefatura ──────────────────────────────────────
  let _pinActual = "";
  let _pinRolObjetivo = "jefatura"; // qué rol se está desbloqueando

  function _initPin() {
    document.getElementById("btn-jefatura-acceso").addEventListener("click", () => {
      _pinRolObjetivo = "jefatura";
      _pinActual = "";
      _actualizarPuntos();
      document.getElementById("pin-titulo").textContent = "Acceso Jefatura";
      document.getElementById("screen-rol").classList.add("hidden");
      document.getElementById("screen-pin").classList.remove("hidden");
      document.getElementById("pin-error").textContent = "";
    });

    document.getElementById("btn-admin-acceso").addEventListener("click", () => {
      _pinRolObjetivo = "admin";
      _pinActual = "";
      _actualizarPuntos();
      document.getElementById("pin-titulo").textContent = "Acceso Admin";
      document.getElementById("screen-rol").classList.add("hidden");
      document.getElementById("screen-pin").classList.remove("hidden");
      document.getElementById("pin-error").textContent = "";
    });

    document.querySelectorAll(".pin-btn[data-n]").forEach(btn => {
      btn.addEventListener("click", () => {
        if (_pinActual.length >= 4) return;
        _pinActual += btn.dataset.n;
        _actualizarPuntos();
        if (_pinActual.length === 4) {
          const pinIngresado = _pinActual;
          _pinActual = "";
          document.getElementById("pin-error").textContent = "Verificando...";
          Config.validarPin(_pinRolObjetivo, pinIngresado).then(valido => {
            if (valido) {
              Config.setRol(_pinRolObjetivo);
              document.getElementById("pin-error").textContent = "";
              document.getElementById("screen-pin").classList.add("hidden");
              document.getElementById("app").classList.remove("hidden");
              _actualizarRolUI();
            } else {
              document.getElementById("pin-error").textContent = "PIN incorrecto";
              setTimeout(() => { _pinActual = ""; _actualizarPuntos(); document.getElementById("pin-error").textContent = ""; }, 800);
            }
          }).catch(err => {
            console.error("Error validando PIN:", err);
            document.getElementById("pin-error").textContent = "Error de conexión";
            setTimeout(() => { _pinActual = ""; _actualizarPuntos(); document.getElementById("pin-error").textContent = ""; }, 1500);
          });
        }
      });
    });

    document.getElementById("pin-cancel").addEventListener("click", () => {
      _pinActual = _pinActual.slice(0,-1);
      _actualizarPuntos();
    });
    document.getElementById("pin-clear").addEventListener("click", () => {
      _pinActual = "";
      _actualizarPuntos();
    });
    document.getElementById("btn-pin-volver").addEventListener("click", () => {
    document.getElementById("screen-pin").classList.add("hidden");
    document.getElementById("screen-rol").classList.remove("hidden");
    _pinActual = "";
    _actualizarPuntos();
    document.getElementById("pin-error").textContent = "";
    });
  }

  function _actualizarPuntos() {
    for (let i = 1; i <= 4; i++) {
      const d = document.getElementById("pin-d"+i);
      d.classList.toggle("pin-dot-active", i <= _pinActual.length);
    }
  }

  // ── Setup screen ──────────────────────────────────────────
  function _initSetup() {
    const input = document.getElementById("input-api-url");
    const btn   = document.getElementById("btn-setup-ok");

    // Pre-rellenar si ya hay URL guardada
    input.value = Config.getUrl();

    btn.addEventListener("click", async () => {
      const url = input.value.trim();
      if (!url || !url.startsWith("https://")) {
        toast("Ingresá una URL válida (debe comenzar con https://)", "error");
        return;
      }
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span> Verificando…';
      try {
        Config.setUrl(url);
        await API.ping();
        _irARol();
      } catch (err) {
        toast("No se pudo conectar. Verificá la URL. Error: " + err.message, "error");
        Config.clearUrl();
        btn.disabled = false;
        btn.textContent = "Conectar";
      }
    });

    // Enter en el input
    input.addEventListener("keydown", e => { if (e.key === "Enter") btn.click(); });
  }

  function _irARol() {
    document.getElementById("screen-setup").classList.add("hidden");
    document.getElementById("screen-rol").classList.remove("hidden");
  }

  function _irASetup() {
    document.getElementById("screen-setup").classList.remove("hidden");
    document.getElementById("screen-rol").classList.add("hidden");
    document.getElementById("app").classList.add("hidden");
  }

  // ── Role screen ───────────────────────────────────────────
  function _initRol() {
    document.querySelectorAll(".rol-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const rol = btn.dataset.rol;
        Config.setRol(rol);
        document.getElementById("screen-rol").classList.add("hidden");
        document.getElementById("app").classList.remove("hidden");
        _actualizarRolUI();
      });
    });
  }

  // ── Nav ───────────────────────────────────────────────────
  // ── Sidebar reordenable (arrastrar y soltar) ──────────────
  // Orden guardado por rol en localStorage — cada rol puede acomodar su
  // menú a su gusto sin afectar a los demás.
  function _sidebarOrderIds() {
    return [...document.querySelectorAll("#sidebar .nav-btn")]
      .sort((a, b) => (parseInt(a.style.order || "0", 10) - parseInt(b.style.order || "0", 10)))
      .map(b => b.id);
  }
  function _aplicarOrdenSidebar(ids) {
    ids.forEach((id, i) => { const el = document.getElementById(id); if (el) el.style.order = String(i + 1); });
  }
  function _guardarOrdenSidebar(rol, ids) {
    try { localStorage.setItem("navOrder_" + rol, JSON.stringify(ids)); } catch (e) {}
  }
  function _cargarOrdenSidebar(rol) {
    try { const raw = localStorage.getItem("navOrder_" + rol); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }

  function _initSidebarDragDrop() {
    document.querySelectorAll("#sidebar .nav-btn").forEach(btn => {
      btn.draggable = true;
      btn.addEventListener("dragstart", e => {
        e.dataTransfer.setData("text/plain", btn.id);
        e.dataTransfer.effectAllowed = "move";
        btn.classList.add("dragging");
      });
      btn.addEventListener("dragend", () => btn.classList.remove("dragging"));
      btn.addEventListener("dragover", e => { e.preventDefault(); btn.classList.add("drag-over"); });
      btn.addEventListener("dragleave", () => btn.classList.remove("drag-over"));
      btn.addEventListener("drop", e => {
        e.preventDefault();
        btn.classList.remove("drag-over");
        const draggedId = e.dataTransfer.getData("text/plain");
        if (!draggedId || draggedId === btn.id) return;
        const ids  = _sidebarOrderIds();
        const from = ids.indexOf(draggedId);
        const to   = ids.indexOf(btn.id);
        if (from === -1 || to === -1) return;
        ids.splice(from, 1);
        ids.splice(to, 0, draggedId);
        _aplicarOrdenSidebar(ids);
        _guardarOrdenSidebar(Config.getRol(), ids);
      });
    });
  }

  function _initNav() {
    document.querySelectorAll(".nav-btn[data-view]").forEach(btn => {
      btn.addEventListener("click", () => showView(btn.dataset.view));
    });
    _initSidebarDragDrop();

    document.getElementById("nav-cambiar-pin").addEventListener("click", async () => {
      const rol = Config.getRol();
      const pinActual = prompt(`Ingresá el PIN actual de ${rol === "admin" ? "Admin" : "Jefatura"}:`);
      if (!pinActual) return;
      const valido = await Config.validarPin(rol, pinActual);
      if (!valido) { App.toast("PIN actual incorrecto", "error"); return; }
      const nuevo = prompt("Ingresá el nuevo PIN (4 dígitos):");
      if (!nuevo) return;
      if (!/^\d{4}$/.test(nuevo)) { App.toast("El PIN debe tener exactamente 4 dígitos", "error"); return; }
      const confirmar = prompt("Repetí el nuevo PIN:");
      if (nuevo !== confirmar) { App.toast("Los PINs no coinciden", "error"); return; }
      try {
        const data = await RailwayAPI.cambiarPinRol(rol, pinActual, nuevo);
        if (data && data.ok) {
          App.toast("PIN actualizado correctamente", "ok");
        } else {
          App.toast(data && data.error ? data.error : "Error al actualizar el PIN", "error");
        }
      } catch {
        App.toast("Error de conexión", "error");
      }
    });

    document.getElementById("btn-cambiar-rol").addEventListener("click", () => {
      Config.setRol("");
      if (typeof Asistente !== "undefined") Asistente.actualizar("");
      document.getElementById("screen-rol").classList.remove("hidden");
      document.getElementById("screen-pin").classList.add("hidden");
      document.getElementById("app").classList.add("hidden");
    });

    document.getElementById("btn-refresh").addEventListener("click", () => {
      if (_viewActual === "agenda") AgendaView.cargar(true);
      else if (_viewActual === "lista")  ListaView.cargar();
      else if (_viewActual === "pami")   PamiView.cargar();
      else if (_viewActual === "config") ConfigView.cargar();
      else if (_viewActual === "agenda-especial") AgendaEspecialView.cargar();
      else if (_viewActual === "bot") {
        const iframe = document.getElementById("iframe-bot");
        if (iframe) iframe.src = iframe.src;
      }
    });

    document.getElementById("btn-refresh-todos").addEventListener("click", async () => {
      try {
        const r = await RailwayAPI.marcarAgendaRefrescar();
        _ultimoRefrescoTs = r.ts;
        toast("Aviso enviado — las ventanas abiertas van a actualizarse solas en menos de un minuto", "ok");
      } catch (e) { toast("Error: " + e.message, "error"); }
    });

    document.getElementById("btn-recargar-todos").addEventListener("click", async () => {
      if (!confirm("¿Forzar recarga completa en TODAS las ventanas abiertas?\n\nUsar solo tras un deploy de la app — cualquier cosa sin guardar en esas ventanas se pierde.")) return;
      try {
        const r = await RailwayAPI.marcarPwaRecargar();
        _ultimoRecargaTs = r.ts;
        toast("Recarga enviada — las ventanas abiertas se van a recargar solas en menos de un minuto", "ok");
      } catch (e) { toast("Error: " + e.message, "error"); }
    });
  }

  // ── Topbar fecha ──────────────────────────────────────────
  function _actualizarFecha() {
    const DIAS  = ["Domingo","Lunes","Martes","Miércoles","Jueves","Viernes","Sábado"];
    const MESES = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
    const d = new Date();
    document.getElementById("topbar-fecha").textContent =
      `${DIAS[d.getDay()]} ${d.getDate()} de ${MESES[d.getMonth()]} de ${d.getFullYear()}`;
  }

  // ── INIT ──────────────────────────────────────────────────
  async function init() {
    // Sistema apagado (30/11/2026): si sistema2 está en modo apagado, tapa
    // la app con el aviso (js/sistema-apagado.js). En paralelo — en uso
    // normal no demora el arranque.
    RailwayAPI.verificarApagado();
    _actualizarFecha();
    _initSetup();
    _initRol();
    _initNav();
    AgendaView.init();
    PanoramaSemanal.initModal();
    ListaView.init();
    TurnoView.init();
    BuscarView.init();
    ParteView.init();
    PamiView.init();
    ConfigView.init();
    ValidacionesView.init();
    PriorizacionView.init();
    LicenciasView.init();
    AgendaEspecialView.init();
    _initPin();
    // Antes de mostrar/restaurar cualquier rol hay que tener la config real
    // de botones por rol — si no, el primer render usaría el fallback
    // hardcodeado y recién se corregiría en el siguiente refresh.
    await _cargarMenuRolesConfig();

    // Actualizar agenda para todos + refresco periódico (27/8/2026) — la
    // primera llamada solo fija la base (no dispara un refresh falso al
    // abrir la página), después sí cada vez que cambie el disparador.
    _chequearRefrescoRemoto();
    setInterval(_chequearRefrescoRemoto, POLL_REFRESCO_MS);
    setInterval(() => { if (_viewActual === "agenda") AgendaView.cargar(true); }, REFRESCO_PERIODICO_MS);

    _chequearRecargaRemota();
    setInterval(_chequearRecargaRemota, POLL_REFRESCO_MS);

    // Si ya tiene URL guardada, saltar el setup
    if (Config.isReady()) {
      document.getElementById("screen-loading").classList.add("hidden");
      // Verificar conexión en segundo plano
      API.ping().catch(() => {
        toast("⚠️ No se pudo conectar con el servidor. Verificá la conexión.", "error");
      });

      // Si tiene rol guardado, ir directo a la app — restaurando la vista
      // en la que estaba antes de refrescar, en vez de mandar siempre a Agenda.
      if (Config.getRol()) {
        document.getElementById("screen-setup").classList.add("hidden");
        document.getElementById("screen-rol").classList.add("hidden");
        document.getElementById("app").classList.remove("hidden");
        let ultimaVista = null;
        try { ultimaVista = sessionStorage.getItem("ultimaVista"); } catch (e) {}
        _actualizarRolUI(ultimaVista);
      } else {
        _irARol();
      }
    }
  }

  // ── Service Worker ────────────────────────────────────────
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(err => {
      console.warn("SW no registrado:", err);
    });
  }

  function irAListaDia(fechaStr) {
    ListaView.setFecha(fechaStr);
    showView("lista");
  }

  function abrirTurnoConCondicion(fecha, hora, condicion) {
    TurnoView.abrirPanel(fecha, hora, condicion);
  }

  return { init, toast, showView, abrirTurnoConFechaHora, abrirTurnoConCondicion, mostrarOpcionesTurno, cerrarOpcionesTurno, refrescarAgenda, irAListaDia };
})();

// Arrancar cuando el DOM esté listo
document.addEventListener("DOMContentLoaded", () => App.init());