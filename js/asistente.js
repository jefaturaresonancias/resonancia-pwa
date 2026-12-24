// js/asistente.js — Globo del asistente de agenda (21/12/2026).
// Botón redondo abajo a la derecha, solo para los roles jefatura y admin
// (a pedido: "por ahora"). Abre un chat que le pregunta al asistente de
// sistema2 (api_asistente_preguntar, Gemini): cantidades de estudios de la
// agenda + RIS, primer turno libre de un estudio y pedidos de Piso. Desde el
// 23/12/2026 también preparaciones de los estudios, bioseguridad y uso de
// los sistemas, y registra fallas o recomendaciones (tarjeta "Registrar").
// Las respuestas no traen nombres ni DNI.
const Asistente = (() => {
  const ROLES = ["jefatura", "admin"];
  const EJEMPLOS = [
    "¿Cuántas pelvis hay esta semana?",
    "¿Primer turno libre para cerebro con contraste?",
    "¿Qué preparación lleva abdomen con contraste?",
    "¿Qué objetos no pueden entrar a la sala del resonador?",
  ];
  let _historial = [];
  let _enviando = false;
  let _armado = false;

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function _armar() {
    if (_armado) return;
    _armado = true;
    const raiz = document.createElement("div");
    raiz.id = "asistente";
    raiz.innerHTML = `
      <style>
        #asistente-boton{position:fixed;right:1.25rem;bottom:1.25rem;z-index:900;width:56px;height:56px;border-radius:50%;
          border:none;background:var(--navy,#1a3a5c);color:#fff;font-size:1.6rem;line-height:1;cursor:pointer;
          box-shadow:0 6px 18px rgba(15,36,64,.35);display:flex;align-items:center;justify-content:center;}
        #asistente-boton:hover{background:var(--navy-mid,#2a5080);}
        #asistente-boton:focus-visible{outline:3px solid var(--accent,#4a86c8);outline-offset:3px;}
        #asistente-panel{position:fixed;right:1.25rem;bottom:calc(1.25rem + 66px);z-index:900;width:370px;max-width:calc(100vw - 2rem);
          height:min(520px,calc(100vh - 120px));background:var(--surface,#fff);border:1px solid var(--border,#d0d7e2);
          border-radius:14px;box-shadow:0 12px 32px rgba(15,36,64,.25);display:flex;flex-direction:column;overflow:hidden;}
        #asistente-panel.hidden,#asistente-boton.hidden{display:none;}
        .as-cab{background:var(--navy,#1a3a5c);color:#fff;padding:.7rem .9rem;display:flex;align-items:center;gap:.5rem;}
        .as-cab strong{flex:1;font-size:.95rem;}
        .as-cab button{background:transparent;border:none;color:#fff;font-size:1.1rem;cursor:pointer;padding:.15rem .35rem;border-radius:6px;}
        .as-cab button:hover{background:rgba(255,255,255,.15);}
        .as-msgs{flex:1;overflow-y:auto;padding:.8rem;display:flex;flex-direction:column;gap:.55rem;background:var(--bg,#f4f6f9);}
        .as-msg{max-width:88%;padding:.55rem .75rem;border-radius:12px;font-size:.88rem;line-height:1.45;white-space:pre-wrap;word-wrap:break-word;}
        .as-yo{align-self:flex-end;background:var(--navy,#1a3a5c);color:#fff;border-bottom-right-radius:4px;}
        .as-el{align-self:flex-start;background:var(--surface,#fff);color:var(--text,#1a2332);border:1px solid var(--border,#d0d7e2);border-bottom-left-radius:4px;}
        .as-error{color:var(--danger,#c62828);}
        .as-pensando{color:var(--text-3,#8a96a8);font-style:italic;}
        .as-ayuda{font-size:.78rem;color:var(--text-2,#4a5568);line-height:1.45;}
        .as-ejemplos{display:flex;flex-direction:column;gap:.35rem;}
        .as-ejemplos button{text-align:left;background:var(--surface,#fff);border:1px solid var(--border,#d0d7e2);border-radius:8px;
          padding:.45rem .6rem;font-size:.82rem;color:var(--navy,#1a3a5c);cursor:pointer;}
        .as-ejemplos button:hover{border-color:var(--accent,#4a86c8);}
        .as-accion{border-color:var(--warn,#e65100);background:var(--warn-bg,#fff3e0);}
        .as-botones{display:flex;gap:.4rem;margin-top:.55rem;flex-wrap:wrap;}
        .as-botones button{border:none;border-radius:7px;padding:.45rem .7rem;font-weight:700;font-size:.82rem;cursor:pointer;}
        .as-botones .as-si{background:var(--navy,#1a3a5c);color:#fff;}
        .as-botones .as-no{background:var(--surface,#fff);color:var(--text-2,#4a5568);border:1px solid var(--border,#d0d7e2);}
        .as-botones button:disabled{opacity:.5;cursor:default;}
        .as-pie{display:flex;gap:.4rem;padding:.6rem;border-top:1px solid var(--border,#d0d7e2);background:var(--surface,#fff);}
        .as-pie textarea{flex:1;resize:none;border:1px solid var(--border,#d0d7e2);border-radius:8px;padding:.5rem .6rem;
          font:inherit;font-size:.88rem;max-height:90px;}
        .as-pie textarea:focus{outline:none;border-color:var(--accent,#4a86c8);}
        .as-pie button{border:none;border-radius:8px;background:var(--navy,#1a3a5c);color:#fff;padding:0 .85rem;font-weight:600;cursor:pointer;}
        .as-pie button:disabled{opacity:.5;cursor:default;}
      </style>
      <button id="asistente-boton" class="hidden" type="button" aria-label="Abrir el asistente" title="Asistente del servicio">💬</button>
      <div id="asistente-panel" class="hidden" role="dialog" aria-label="Asistente del servicio">
        <div class="as-cab">
          <strong>Asistente del servicio</strong>
          <button type="button" id="asistente-nueva" title="Empezar una charla nueva" aria-label="Charla nueva">🧹</button>
          <button type="button" id="asistente-cerrar" title="Cerrar" aria-label="Cerrar">✕</button>
        </div>
        <div class="as-msgs" id="asistente-msgs" aria-live="polite"></div>
        <form class="as-pie" id="asistente-form">
          <textarea id="asistente-texto" rows="1" maxlength="500" placeholder="Escribí tu pregunta…" aria-label="Pregunta"></textarea>
          <button type="submit" id="asistente-enviar">Enviar</button>
        </form>
      </div>`;
    document.body.appendChild(raiz);

    document.getElementById("asistente-boton").addEventListener("click", _alternar);
    document.getElementById("asistente-cerrar").addEventListener("click", () => _panel().classList.add("hidden"));
    document.getElementById("asistente-nueva").addEventListener("click", () => { _historial = []; _bienvenida(); });
    document.getElementById("asistente-form").addEventListener("submit", (e) => { e.preventDefault(); _enviar(); });
    document.getElementById("asistente-texto").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); _enviar(); }
    });
    _bienvenida();
  }

  const _panel = () => document.getElementById("asistente-panel");
  const _msgs = () => document.getElementById("asistente-msgs");

  function _bienvenida() {
    _msgs().innerHTML = `
      <div class="as-msg as-el">Hola. Te contesto sobre la agenda y el RIS (cantidades de estudios, internados, turnos libres, pedidos de Piso), las preparaciones de los estudios, bioseguridad y cómo se usan los sistemas.</div>
      <div class="as-ayuda">También puedo preparar un bloqueo de agenda ("bloqueá el 25/12 por mantenimiento") o registrar una falla o una recomendación ("el sobre no imprime"); se guardan recién cuando lo confirmás. No escribas nombres ni DNI de pacientes.</div>
      <div class="as-ejemplos">${EJEMPLOS.map((t) => `<button type="button">${esc(t)}</button>`).join("")}</div>`;
    _msgs().querySelectorAll(".as-ejemplos button").forEach((b) => b.addEventListener("click", () => {
      document.getElementById("asistente-texto").value = b.textContent;
      _enviar();
    }));
  }

  function _alternar() {
    const p = _panel();
    p.classList.toggle("hidden");
    if (!p.classList.contains("hidden")) document.getElementById("asistente-texto").focus();
  }

  function _agregar(texto, clase) {
    const div = document.createElement("div");
    div.className = "as-msg " + clase;
    div.innerHTML = esc(texto);
    _msgs().appendChild(div);
    _msgs().scrollTop = _msgs().scrollHeight;
    return div;
  }

  async function _enviar() {
    const campo = document.getElementById("asistente-texto");
    const pregunta = campo.value.trim();
    if (!pregunta || _enviando) return;
    const ejemplos = _msgs().querySelector(".as-ejemplos");
    if (ejemplos) ejemplos.remove();
    campo.value = "";
    _enviando = true;
    document.getElementById("asistente-enviar").disabled = true;
    _agregar(pregunta, "as-yo");
    const pensando = _agregar("Buscando…", "as-el as-pensando");
    try {
      const r = await RailwayAPI.rpc("api_asistente_preguntar", [{ pregunta, historial: _historial }]);
      pensando.remove();
      _agregar(r.respuesta, "as-el");
      (r.acciones || []).forEach((a) => {
        if (a && a.tipo === "bloqueo") _tarjetaBloqueo(a);
        else if (a && a.tipo === "reporte") _tarjetaReporte(a);
      });
      _historial = [..._historial, { rol: "usuario", texto: pregunta }, { rol: "asistente", texto: r.respuesta }].slice(-6);
    } catch (err) {
      pensando.remove();
      _agregar("No pude responder: " + err.message, "as-el as-error");
    } finally {
      _enviando = false;
      document.getElementById("asistente-enviar").disabled = false;
      campo.focus();
    }
  }

  // Tarjeta con "confirmar / cancelar" para lo que el asistente propone:
  // nada se guarda hasta que tocan el botón. cuerpoHtml ya viene escapado;
  // confirmar() devuelve el texto que queda en lugar de los botones.
  function _tarjeta({ cuerpoHtml, textoSi, textoCancelado, errorTitulo, confirmar }) {
    const div = document.createElement("div");
    div.className = "as-msg as-el as-accion";
    div.innerHTML = cuerpoHtml +
      `<div class="as-botones"><button type="button" class="as-si">${esc(textoSi)}</button><button type="button" class="as-no">Cancelar</button></div>`;
    _msgs().appendChild(div);
    _msgs().scrollTop = _msgs().scrollHeight;
    const botones = div.querySelector(".as-botones");
    const si = div.querySelector(".as-si");
    const no = div.querySelector(".as-no");
    no.addEventListener("click", () => { botones.textContent = textoCancelado; });
    si.addEventListener("click", async () => {
      si.disabled = true; no.disabled = true; si.textContent = "Guardando…";
      try {
        botones.textContent = await confirmar();
      } catch (err) {
        si.disabled = false; no.disabled = false; si.textContent = textoSi;
        _agregar(errorTitulo + ": " + err.message, "as-el as-error");
      }
    });
  }

  // Bloqueo propuesto por el asistente (21/12/2026): se guarda recién con
  // "Confirmar bloqueo", con la misma función de Config → Bloqueos.
  function _tarjetaBloqueo(a) {
    _tarjeta({
      cuerpoHtml: `<strong>🔒 Bloquear la agenda</strong>
${esc(a.dia || "")} ${esc(a.fecha)}, de ${esc(a.horaDesde)} a ${esc(a.horaHasta)}
Motivo: ${esc(a.concepto)}${a.pacientesYaCitados ? `
⚠️ Ya hay ${Number(a.pacientesYaCitados)} paciente(s) citado(s) en ese horario: el bloqueo no cancela sus turnos.` : ""}`,
      textoSi: "Confirmar bloqueo",
      textoCancelado: "Cancelado: no se bloqueó nada.",
      errorTitulo: "No se pudo guardar el bloqueo",
      confirmar: async () => {
        await RailwayAPI.guardarAgendaBloqueo({ fecha: a.fecha, horaDesde: a.horaDesde, horaHasta: a.horaHasta, concepto: a.concepto });
        if (typeof App !== "undefined" && App.refrescarAgenda) App.refrescarAgenda();
        return "✅ Bloqueo guardado. Lo ves en Config → Bloqueos.";
      },
    });
  }

  // Falla o recomendación (23/12/2026): se guarda recién con "Registrar"
  // (api_asistente_registrarReporte) y ahí le llega el aviso a jefatura.
  function _tarjetaReporte(a) {
    const esRecomendacion = a.clase === "recomendacion";
    _tarjeta({
      cuerpoHtml: `<strong>${esRecomendacion ? "💡 Registrar recomendación" : "🛠️ Registrar falla"}</strong>
Sistema: ${esc(a.sistema)}
${esc(a.descripcion)}`,
      textoSi: "Registrar",
      textoCancelado: "Cancelado: no se registró nada.",
      errorTitulo: "No se pudo registrar",
      confirmar: async () => {
        const rol = typeof Config !== "undefined" && Config.getRol ? Config.getRol() : "";
        const r = await RailwayAPI.rpc("api_asistente_registrarReporte", [{ tipo: a.clase, sistema: a.sistema, descripcion: a.descripcion, rol }]);
        return `✅ Registrado (#${Number(r.id)}).` + (r.avisado ? " Jefatura ya recibió el aviso." : "");
      },
    });
  }

  // App lo llama cada vez que cambia el rol (o al volver a elegir rol, con "").
  function actualizar(rol) {
    const habilitado = ROLES.includes(rol);
    if (habilitado) _armar();
    if (!_armado) return;
    document.getElementById("asistente-boton").classList.toggle("hidden", !habilitado);
    if (!habilitado) _panel().classList.add("hidden");
  }

  return { actualizar };
})();
