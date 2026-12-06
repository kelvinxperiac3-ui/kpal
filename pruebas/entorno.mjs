import fs from 'node:fs';
import vm from 'node:vm';

const APP_URL = new URL('../app.js', import.meta.url);
const SW_URL = new URL('../sw.js', import.meta.url);

function decodificarHtml(s) {
  return String(s ?? '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function leerAttr(attrs, nombre) {
  const re = new RegExp(`(?:^|\\s)${nombre}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = attrs.match(re);
  if (!m) return '';
  return decodificarHtml(m[1] ?? m[2] ?? m[3] ?? '');
}

function crearElementoBase(id = '', tag = 'div') {
  return {
    id,
    tagName: tag.toUpperCase(),
    name: '',
    type: '',
    value: '',
    innerHTML: '',
    textContent: '',
    hidden: false,
    disabled: false,
    required: false,
    max: '',
    min: '',
    options: [],
    elements: new Proxy({}, { get: () => crearElementoBase() }),
    dataset: {},
    style: {},
    _fields: [],
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains() { return false; },
    },
    addEventListener() {},
    dispatchEvent() {},
    setCustomValidity() {},
    reportValidity() { return true; },
    querySelector() { return crearElementoBase(); },
    querySelectorAll() { return []; },
    setAttribute() {},
    after() {},
    select() {},
    focus() {},
    blur() {},
    click() {},
    appendChild() {},
    remove() {},
  };
}

function parsearControles(html, registroPorId) {
  const forms = new Map();
  const crearCampo = (attrs, valorInicial, tag) => {
    const id = leerAttr(attrs, 'id');
    const name = leerAttr(attrs, 'name');
    const el = crearElementoBase(id, tag);
    el.name = name;
    el.type = leerAttr(attrs, 'type');
    el.value = valorInicial;
    if (id) registroPorId.set(id, el);
    return el;
  };

  const formRegex = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let fm;
  while ((fm = formRegex.exec(html))) {
    const formId = leerAttr(fm[1], 'id') || 'form';
    const body = fm[2];
    const formEl = crearElementoBase(formId, 'form');
    const fields = [];
    const byName = new Map();

    // Capturar inputs, selects y textareas en orden de aparición
    const ctrlRegex = /<(input|select|textarea)\b([^>]*)>(?:([\s\S]*?)<\/\1>)?/gi;
    let cm;
    while ((cm = ctrlRegex.exec(body))) {
      const tag = cm[1].toLowerCase();
      const attrs = cm[2];
      const inner = cm[3] || '';
      let el;
      if (tag === 'input') {
        el = crearCampo(attrs, leerAttr(attrs, 'value'), 'input');
      } else if (tag === 'textarea') {
        el = crearCampo(attrs, decodificarHtml(inner), 'textarea');
      } else {
        const opciones = [];
        const optRegex = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
        let om;
        let selectedVal = null;
        while ((om = optRegex.exec(inner))) {
          const oAttrs = om[1];
          const valAttr = /(?:^|\s)value\s*=/i.test(oAttrs)
            ? leerAttr(oAttrs, 'value')
            : decodificarHtml(om[2]).trim();
          const isSel = /(?:^|\s)selected(?:\s|=|$)/i.test(oAttrs);
          opciones.push({ value: valAttr, textContent: decodificarHtml(om[2]), selected: isSel });
          if (isSel && selectedVal === null) selectedVal = valAttr;
        }
        const initialVal = selectedVal !== null ? selectedVal : (opciones[0]?.value ?? '');
        el = crearCampo(attrs, initialVal, 'select');
        el.options = opciones;
      }
      fields.push(el);
      if (el.name && !byName.has(el.name)) byName.set(el.name, el);
    }

    formEl._fields = fields;
    formEl.elements = new Proxy({}, {
      get(_, prop) {
        if (typeof prop === 'string' && byName.has(prop)) return byName.get(prop);
        return crearElementoBase();
      },
    });
    formEl.querySelector = (sel) => {
      const nm = sel.match(/^\[name=['"]?([^'"\]]+)['"]?\]$/);
      if (nm && byName.has(nm[1])) return byName.get(nm[1]);
      if (sel.startsWith('#') && registroPorId.has(sel.slice(1))) return registroPorId.get(sel.slice(1));
      return crearElementoBase();
    };
    formEl.querySelectorAll = (sel) => {
      if (sel.includes('checkbox')) return fields.filter(f => f.type === 'checkbox');
      return [];
    };
    forms.set(formId, formEl);
    registroPorId.set(formId, formEl);
  }

  // También registrar otros elementos con id (p.ej. #e-nota, #v-deuda) que no sean controles
  const anyIdRegex = /<[a-z0-9]+\b[^>]*\bid\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  let im;
  while ((im = anyIdRegex.exec(html))) {
    const id = decodificarHtml(im[1] ?? im[2] ?? '');
    if (id && !registroPorId.has(id)) {
      registroPorId.set(id, crearElementoBase(id));
    }
  }

  return forms;
}

class FormDataSimulada {
  constructor(form) {
    this._entries = [];
    if (form && Array.isArray(form._fields)) {
      for (const f of form._fields) {
        if (!f.name) continue;
        if (f.type === 'checkbox' && !f.checked) continue;
        this._entries.push([f.name, String(f.value ?? '')]);
      }
    }
  }
  get(name) {
    const entry = this._entries.find(([k]) => k === name);
    return entry ? entry[1] : null;
  }
  getAll(name) {
    return this._entries.filter(([k]) => k === name).map(([, v]) => v);
  }
  [Symbol.iterator]() {
    return this._entries[Symbol.iterator]();
  }
}

export function crearEntorno(datosIniciales = null, { failSave = false, quotaLimit = Infinity } = {}) {
  const code = fs.readFileSync(APP_URL, 'utf8');
  const store = new Map();
  if (datosIniciales !== null) {
    store.set('kpal-v1', typeof datosIniciales === 'string' ? datosIniciales : JSON.stringify(datosIniciales));
  }

  const alertas = [];
  const confirmaciones = [];
  let respuestaConfirm = true;
  let modalOpen = false;
  let lastModalHtml = '';
  let contentHtml = '';
  const domDinamico = new Map();
  let formsActivos = new Map();

  const modalEl = crearElementoBase('modal', 'dialog');
  modalEl.showModal = () => {
    if (modalOpen) {
      const err = new Error("Failed to execute 'showModal' on 'HTMLDialogElement': The dialog is already open.");
      err.name = 'InvalidStateError';
      throw err;
    }
    modalOpen = true;
  };
  modalEl.close = () => { modalOpen = false; };
  Object.defineProperty(modalEl, 'open', {
    get() { return modalOpen; },
    set(v) { modalOpen = !!v; },
  });

  const modalContentEl = crearElementoBase('modal-content');
  Object.defineProperty(modalContentEl, 'innerHTML', {
    get() { return lastModalHtml; },
    set(v) {
      lastModalHtml = String(v ?? '');
      formsActivos = parsearControles(lastModalHtml, domDinamico);
    },
  });

  const contentEl = crearElementoBase('content');
  Object.defineProperty(contentEl, 'innerHTML', {
    get() { return contentHtml; },
    set(v) {
      contentHtml = String(v ?? '');
      parsearControles(contentHtml, domDinamico);
    },
  });

  const fijos = {
    '#modal': modalEl,
    '#modal-content': modalContentEl,
    '#content': contentEl,
    '#nav': crearElementoBase('nav'),
    '#hero': crearElementoBase('hero'),
    '#hola-nombre': crearElementoBase('hola-nombre'),
    '#menu-btn': crearElementoBase('menu-btn'),
    '#menu-close': crearElementoBase('menu-close'),
    '#drawer-bg': crearElementoBase('drawer-bg'),
    '#export': crearElementoBase('export'),
  };

  const buscarSelector = (sel) => {
    if (fijos[sel]) return fijos[sel];
    const formField = sel.match(/^#([a-zA-Z0-9_-]+)\s+\[name=['"]?([^'"\]]+)['"]?\]$/);
    if (formField) {
      const f = formsActivos.get(formField[1]) || domDinamico.get(formField[1]);
      if (f) return f.querySelector(`[name=${formField[2]}]`);
    }
    if (sel.startsWith('#') && domDinamico.has(sel.slice(1))) {
      return domDinamico.get(sel.slice(1));
    }
    return crearElementoBase(sel);
  };

  const sandbox = {
    console,
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    JSON,
    RegExp,
    Error,
    Promise,
    URL,
    Blob,
    FormData: FormDataSimulada,
    Event: class Event { constructor(t) { this.type = t; } },
    setTimeout: () => 0,
    clearTimeout: () => {},
    scrollTo: () => {},
    matchMedia: () => ({ matches: false }),
    alert: (m) => { alertas.push(m); },
    confirm: (m) => { confirmaciones.push(m); return respuestaConfirm; },
    location: { protocol: 'http:', hostname: 'localhost', href: 'http://localhost/' },
    navigator: { userAgent: 'node' },
    localStorage: {
      getItem(k) { return store.has(k) ? store.get(k) : null; },
      setItem(k, v) {
        if (failSave || String(v).length > quotaLimit) {
          const e = new Error('QuotaExceededError');
          e.name = 'QuotaExceededError';
          throw e;
        }
        store.set(k, String(v));
      },
    },
    document: {
      body: crearElementoBase('body'),
      activeElement: null,
      querySelector: buscarSelector,
      querySelectorAll: () => [],
      addEventListener: () => {},
      createElement: (tag) => crearElementoBase('', tag),
      execCommand: () => true,
    },
    addEventListener: () => {},
    FileReader: class FileReader {
      readAsText(f) {
        this.result = f.content;
        this.onload();
      }
    },
  };
  sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(code, ctx, { filename: 'app.js' });

  const evalCtx = (expr) => vm.runInContext(expr, ctx);
  const db = () => evalCtx('db');
  const hoy = () => evalCtx('today()');

  function llamar(nombre, ...args) {
    sandbox.__callArgs = args;
    try {
      return evalCtx(`${nombre}(...globalThis.__callArgs)`);
    } finally {
      delete sandbox.__callArgs;
    }
  }

  function enviarFormulario(selector = '#form', campos = {}) {
    const form = buscarSelector(selector);
    if (!form || typeof form.onsubmit !== 'function') {
      throw new Error(`No hay onsubmit activo para ${selector}`);
    }
    for (const [nombre, valor] of Object.entries(campos)) {
      const campo = form._fields.find(f => f.name === nombre || f.id === nombre);
      if (!campo) throw new Error(`Campo "${nombre}" no encontrado en ${selector}`);
      campo.value = String(valor);
      if (typeof campo.oninput === 'function') campo.oninput({ target: campo });
    }
    form.onsubmit({ preventDefault() {}, target: form });
  }

  function crearCliente(extra = {}) {
    const lista = db().clients;
    const c = {
      id: extra.id || `c_${lista.length + 1}`,
      name: 'Cliente Prueba',
      sector: 'Punta Mira',
      ...extra,
    };
    lista.push(c);
    return c;
  }

  function crearCompra(extra = {}) {
    const lista = db().purchases;
    const p = {
      id: extra.id || `p_${lista.length + 1}`,
      date: hoy(),
      name: 'Proveedor Prueba',
      kg: 10,
      price: 2000,
      extra: 0,
      notes: '',
      createdAt: new Date().toISOString(),
      ...extra,
    };
    lista.push(p);
    return p;
  }

  function crearOrden(extra = {}) {
    const lista = db().orders;
    const isDelivered = (extra.status ?? 'Entregado') === 'Entregado';
    const d = extra.date ?? hoy();
    const o = {
      id: extra.id || `o_${lista.length + 1}`,
      clientId: 'c1',
      kg: 1,
      price: 3000,
      date: d,
      status: isDelivered ? 'Entregado' : 'Pendiente',
      paid: 0,
      notes: '',
      ...(isDelivered ? { deliveredDate: extra.deliveredDate ?? d, deliveredAt: extra.deliveredAt ?? `${d}T12:00:00Z` } : {}),
      ...extra,
    };
    lista.push(o);
    return o;
  }

  function crearMerma(extra = {}) {
    const lista = db().losses;
    const l = {
      id: extra.id || `l_${lista.length + 1}`,
      date: hoy(),
      kg: 1,
      cause: 'Daño',
      notes: '',
      createdAt: new Date().toISOString(),
      ...extra,
    };
    lista.push(l);
    return l;
  }

  function crearPago(extra = {}) {
    const lista = db().payments;
    const p = {
      id: extra.id || `pay_${lista.length + 1}`,
      clientId: 'c1',
      orderId: 'o1',
      amount: 1000,
      date: hoy(),
      ...extra,
    };
    lista.push(p);
    return p;
  }

  return {
    ctx,
    store,
    alertas,
    confirmaciones,
    setConfirm: (v) => { respuestaConfirm = v; },
    eval: evalCtx,
    llamar,
    datos: db,
    modalHtml: () => lastModalHtml,
    contenidoHtml: () => contentHtml,
    modalAbierto: () => modalOpen,
    enviarFormulario,
    crearCliente,
    crearCompra,
    crearVenta: (extra = {}) => crearOrden({ status: 'Entregado', ...extra }),
    crearPedido: (extra = {}) => crearOrden({ status: 'Pendiente', ...extra }),
    crearMerma,
    crearPago,
  };
}

export async function simularFetchSw({ fetchImpl, cacheMatchImpl }) {
  const swCode = fs.readFileSync(SW_URL, 'utf8');
  const listeners = {};
  const sandbox = {
    URL,
    Promise,
    Response: class Response {
      static error() { return { ok: false, status: 0, type: 'error' }; }
    },
    Request: class Request {
      constructor(u) { this.url = u; }
    },
    setTimeout: (fn, ms, ...args) => {
      const t = globalThis.setTimeout(fn, ms, ...args);
      if (t && typeof t.unref === 'function') t.unref();
      return t;
    },
    clearTimeout: globalThis.clearTimeout,
    self: {
      location: { origin: 'https://kelvinxperiac3-ui.github.io' },
      addEventListener: (ev, fn) => { listeners[ev] = fn; },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
    },
    caches: {
      open: async () => ({ put: async () => {}, addAll: async () => {} }),
      keys: async () => [],
      match: cacheMatchImpl,
    },
    fetch: fetchImpl,
  };

  vm.runInNewContext(swCode, sandbox, { filename: 'sw.js' });

  let respuestaPromise;
  listeners.fetch({
    request: {
      method: 'GET',
      url: 'https://kelvinxperiac3-ui.github.io/kpal/app.js',
      mode: 'cors',
    },
    respondWith: (p) => { respuestaPromise = p; },
  });
  return await respuestaPromise;
}
