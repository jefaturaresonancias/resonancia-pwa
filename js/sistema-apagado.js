// js/sistema-apagado.js — Pantalla "Sistema fuera de servicio" (30/11/2026).
// Aparece cuando sistema2 está en modo apagado (MODO_APAGADO en Railway, ver
// lib/modoApagado.js en jefatura-rmn-sistema2): al abrir la app (railway-api.js
// consulta api_estadoSistema_leer antes de pedir el PIN) o apenas cualquier
// llamado vuelve con `apagado: true`. Tapa toda la página y no se cierra;
// cuando el sistema se vuelve a prender, alcanza con recargar.
const SistemaApagado = (() => {
  const TURNOS_INFORMES_URL = "https://turnos-informes-backend-production.up.railway.app/";
  let _mostrada = false;

  function _pintar() {
    if (document.getElementById("sistema-apagado")) return;
    // El link a Turnos e Informes es para el personal administrativo; en las
    // páginas de NCX/Neurología (coordinadores externos) no va.
    const conLinkTurnos = !/\/(ncx|neurologia)\.html$/i.test(location.pathname);
    const div = document.createElement("div");
    div.id = "sistema-apagado";
    div.setAttribute("role", "alert");
    div.innerHTML = `
      <style>
        #sistema-apagado{position:fixed;inset:0;z-index:100000;display:flex;align-items:center;
          justify-content:center;padding:16px;background:var(--bg,#f4f6f9);
          font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;}
        #sistema-apagado .sa-caja{background:var(--surface,#fff);border:1px solid var(--border,#d0d7e2);
          border-radius:14px;box-shadow:0 2px 8px rgba(0,0,0,.08);padding:32px 28px;width:380px;
          max-width:100%;text-align:center;display:flex;flex-direction:column;gap:12px;}
        #sistema-apagado .sa-icono{font-size:2.2rem;line-height:1;}
        #sistema-apagado h1{margin:0;font-size:1.25rem;color:var(--navy,#1a3a5c);text-wrap:balance;}
        #sistema-apagado p{margin:0;font-size:.95rem;line-height:1.5;color:var(--text-2,#4a5568);}
        #sistema-apagado a{display:inline-block;margin-top:8px;padding:11px 18px;border-radius:8px;
          background:var(--navy,#1a3a5c);color:#fff;text-decoration:none;font-weight:600;font-size:.95rem;}
        #sistema-apagado a:hover{background:var(--navy-mid,#2a5080);}
        #sistema-apagado a:focus-visible{outline:3px solid var(--accent,#4a86c8);outline-offset:2px;}
      </style>
      <div class="sa-caja">
        <div class="sa-icono" aria-hidden="true">🔒</div>
        <h1>Sistema fuera de servicio</h1>
        <p>La agenda no está disponible por el momento.</p>
        ${conLinkTurnos ? `<p>Turnos e Informes sigue funcionando:</p>
        <a href="${TURNOS_INFORMES_URL}">Ir a Turnos e Informes</a>` : ""}
      </div>`;
    document.body.appendChild(div);
  }

  function mostrar() {
    if (_mostrada) return;
    _mostrada = true;
    if (document.body) _pintar();
    else document.addEventListener("DOMContentLoaded", _pintar);
  }

  return { mostrar, estaMostrada: () => _mostrada };
})();
