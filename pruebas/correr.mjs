import assert from 'node:assert/strict';
import { crearEntorno, simularFetchSw } from './entorno.mjs';

const pruebas = [];

function prueba(nombre, fn) {
  pruebas.push({ nombre, fn });
}

// --- A) Reglas de la ficha ---

prueba('1. total() redondea a pesos enteros y respeta totalOverride', () => {
  const e = crearEntorno();
  assert.equal(e.llamar('total', { kg: 3.33, price: 3000 }), 9990);
  assert.equal(e.llamar('total', { kg: 2.5, price: 3 }), 8);
  assert.equal(e.llamar('total', { kg: '3.33', price: '3000', totalOverride: 10000 }), 10000);
});

prueba('2. balance() = total - pagado, nunca negativo', () => {
  const e = crearEntorno();
  assert.equal(e.llamar('balance', { kg: 4, price: 2500, paid: 4000 }), 6000);
  assert.equal(e.llamar('balance', { kg: 4, price: 2500, paid: 10000 }), 0);
  assert.equal(e.llamar('balance', { kg: 4, price: 2500, paid: 15000 }), 0);
});

prueba('3. owed(cliente) suma solo ventas Entregado; Pendiente no cuenta', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1', name: 'Cliente Prueba 1' });
  e.crearCliente({ id: 'c2', name: 'Cliente Prueba 2' });
  e.crearPedido({ id: 'p1', clientId: 'c1', kg: 5, price: 3000, paid: 0 });
  e.crearVenta({ id: 'v1', clientId: 'c1', kg: 4, price: 3000, paid: 2000 });
  e.crearVenta({ id: 'v2', clientId: 'c1', kg: 2, price: 3000, paid: 6000 });
  e.crearPedido({ id: 'p2', clientId: 'c2', kg: 3, price: 3000, paid: 0 });
  e.crearVenta({ id: 'v3', clientId: 'c2', kg: 1, price: 3000, paid: 500 });

  assert.equal(e.llamar('owed', 'c1'), 10000);
  assert.equal(e.llamar('owed', 'c2'), 2500);
  assert.equal(e.llamar('owed'), 12500);
});

prueba('4. FIFO: tanda mas antigua primero, misma fecha compra antes, mermas FIFO', () => {
  // 4a: dos tandas en fechas distintas y mermas FIFO
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  e.crearCompra({ id: 'p1', date: '2026-12-01', kg: 10, price: 2000, extra: 0 });
  e.crearCompra({ id: 'p2', date: '2026-12-03', kg: 10, price: 2500, extra: 0 });
  e.crearVenta({ id: 'o1', clientId: 'c1', date: '2026-12-04', kg: 12, price: 3500 });
  e.crearMerma({ id: 'l1', date: '2026-12-05', kg: 3 });

  const lg = e.llamar('ledger');
  const b1 = lg.batches.find(b => b.id === 'p1');
  const b2 = lg.batches.find(b => b.id === 'p2');
  assert.equal(b1.left, 0);
  assert.equal(b1.soldKg, 10);
  assert.equal(b2.soldKg, 2);
  assert.equal(b2.lossKg, 3);
  assert.equal(b2.left, 5);
  assert.equal(lg.orderCost['o1'], 10 * 2000 + 2 * 2500);
  assert.equal(lg.lossCost['l1'], 3 * 2500);

  // 4b: misma fecha (venta y merma antes en los arreglos que la compra)
  const e2 = crearEntorno();
  e2.crearCliente({ id: 'c1' });
  e2.crearVenta({ id: 'o2', clientId: 'c1', date: '2026-12-01', kg: 4, price: 3000 });
  e2.crearMerma({ id: 'l2', date: '2026-12-01', kg: 1 });
  e2.crearCompra({ id: 'p3', date: '2026-12-01', kg: 10, price: 2000, extra: 0 });

  const lg2 = e2.llamar('ledger');
  assert.equal(lg2.unassignedKg, 0);
  assert.equal(lg2.batches[0].soldKg, 4);
  assert.equal(lg2.batches[0].lossKg, 1);
  assert.equal(lg2.batches[0].left, 5);
});

prueba('5. Costo por kilo de tanda = (kg * precio + gastos) / kg', () => {
  const e = crearEntorno();
  e.crearCompra({ id: 'p1', date: '2026-12-01', kg: 100, price: 2000, extra: 25000 });
  const lg = e.llamar('ledger');
  assert.equal(lg.batches[0].cost, 225000);
  assert.equal(lg.batches[0].costKg, 2250);
});

prueba('6. Ganancia de reporte() = ventas - costo vendido - costo mermas', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  e.crearCompra({ id: 'p1', date: '2026-12-01', kg: 20, price: 2000, extra: 10000 }); // 2500/kg
  e.crearVenta({ id: 'o1', clientId: 'c1', date: '2026-12-02', kg: 10, price: 4000 }); // 40000, costo 25000
  e.crearMerma({ id: 'l1', date: '2026-12-03', kg: 2 }); // costo 5000

  const rep = e.llamar('reporte', '2026-12-01', '2026-12-31');
  assert.equal(rep.ventas, 40000);
  assert.equal(rep.costo, 25000);
  assert.equal(rep.costoMerma, 5000);
  assert.equal(rep.ganancia, 10000);
});

prueba('7. Stock con 3 decimales como maximo (r3)', () => {
  const e = crearEntorno();
  assert.equal(e.llamar('r3', 1.23456), 1.235);
  assert.equal(e.llamar('r3', 0.1 + 0.2), 0.3);

  e.crearCliente({ id: 'c1' });
  e.crearCompra({ id: 'p1', date: '2026-12-01', kg: 10, price: 2000 });
  e.crearVenta({ id: 'o1', clientId: 'c1', date: '2026-12-02', kg: 3.333, price: 3000 });
  e.crearVenta({ id: 'o2', clientId: 'c1', date: '2026-12-03', kg: 1.111, price: 3000 });
  assert.equal(e.llamar('stock'), 5.556);
});

prueba('8. Vender mas kilos de los que hay no pierde la venta y deja stock negativo', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  e.crearCompra({ id: 'p1', date: '2026-12-01', kg: 5, price: 2000 });
  e.crearVenta({ id: 'o1', clientId: 'c1', date: '2026-12-02', kg: 8, price: 3000 });

  const lg = e.llamar('ledger');
  assert.equal(e.datos().orders.length, 1);
  assert.equal(e.llamar('total', e.datos().orders[0]), 24000);
  assert.equal(lg.batches[0].left, 0);
  assert.equal(lg.unassignedKg, 3);
  assert.equal(e.llamar('stock'), -3);
});

prueba('9. Un abono (payment / allocate) paga primero la entrega mas antigua', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  const o1 = e.crearVenta({ id: 'o1', clientId: 'c1', date: '2026-11-10', kg: 4, price: 2500, paid: 0 });
  const o2 = e.crearVenta({ id: 'o2', clientId: 'c1', date: '2026-11-20', kg: 4, price: 2500, paid: 0 });

  e.llamar('payment', 'c1');
  e.enviarFormulario('#form', { amount: '12000', date: '2026-12-01' });

  assert.equal(o1.paid, 10000);
  assert.equal(e.llamar('balance', o1), 0);
  assert.equal(o2.paid, 2000);
  assert.equal(e.llamar('balance', o2), 8000);
  assert.equal(e.llamar('owed', 'c1'), 8000);
  const pagos = e.datos().payments;
  assert.equal(pagos.length, 2);
  assert.equal(pagos[0].orderId, 'o1');
  assert.equal(pagos[0].amount, 10000);
  assert.equal(pagos[0].date, '2026-12-01');
  assert.equal(pagos[1].orderId, 'o2');
  assert.equal(pagos[1].amount, 2000);
  assert.equal(pagos[1].date, '2026-12-01');
});

prueba('10. normalize() de datos vacios o viejos no rompe y devuelve colecciones como arrays', () => {
  const e = crearEntorno();
  const cols = ['clients', 'orders', 'purchases', 'losses', 'payments', 'batches'];
  for (const entrada of [undefined, null, {}, { clients: 'corrupto', settings: null, stockBase: 12 }]) {
    const res = e.llamar('normalize', entrada);
    for (const k of cols) {
      assert.equal(Array.isArray(res[k]), true, `Se esperaba array en ${k}`);
    }
    assert.equal(typeof res.settings, 'object');
    assert.ok(res.settings.inactiveDays > 0);
    assert.equal(Array.isArray(res.settings.routeOrder), true);
  }
});

// --- B) Fallos de la auditoria ---

prueba('11. H-03: abrir movimientosCliente("c1") y luego editSale("o1") no lanza error', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  e.crearVenta({ id: 'o1', clientId: 'c1', kg: 2, price: 3000, date: '2026-12-05' });

  e.llamar('movimientosCliente', 'c1');
  assert.equal(e.modalAbierto(), true);
  e.llamar('editSale', 'o1');
  assert.equal(e.modalAbierto(), true);
  assert.ok(e.modalHtml().includes('Editar venta'));
});

prueba('12. H-04: venta con total 1000 y paid 999.6 -> balance 0 y owed 0', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  const o = e.crearVenta({ id: 'o1', clientId: 'c1', kg: 1, price: 1000, paid: 999.6 });

  assert.equal(e.llamar('balance', o), 0);
  assert.equal(e.llamar('owed', 'c1'), 0);
});

prueba('13. H-05: editar paid en editSale con un unico abono mantiene la fecha real del pago', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  const o = e.crearVenta({
    id: 'o1',
    clientId: 'c1',
    kg: 4,
    price: 2500,
    date: '2026-11-20',
    deliveredDate: '2026-11-20',
    paid: 5000,
  });
  e.crearPago({ id: 'pay1', clientId: 'c1', orderId: 'o1', amount: 5000, date: '2026-12-02' });

  e.llamar('editSale', 'o1');
  e.enviarFormulario('#form', { paid: '6000' });

  assert.equal(o.paid, 6000);
  assert.equal(e.datos().payments.length, 1);
  assert.equal(e.datos().payments[0].amount, 6000);
  assert.equal(e.datos().payments[0].date, '2026-12-02');
  assert.equal(e.llamar('reporte', '2026-12-01', '2026-12-31').cobrado, 6000);
});

prueba('14. H-06: editOrder cambiando solo la nota conserva totalOverride', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  const o = e.crearPedido({
    id: 'o1',
    clientId: 'c1',
    kg: '3.33',
    price: '3000',
    totalOverride: 10000,
    date: '2026-12-05',
    notes: '',
  });
  assert.equal(e.llamar('total', o), 10000);

  e.llamar('editOrder', 'o1');
  e.enviarFormulario('#form', { notes: 'Entregar en porton' });

  assert.equal(o.notes, 'Entregar en porton');
  assert.equal(e.llamar('total', o), 10000);
});

prueba('15. H-02: ventas sin tanda se descuentan de compra siguiente y setStock(0) no regala costo $0', () => {
  // Caso A: venta antes que la compra
  const e1 = crearEntorno();
  e1.crearCliente({ id: 'c1' });
  e1.crearVenta({ id: 'o1', clientId: 'c1', date: '2026-12-01', kg: 10, price: 3000 });
  e1.crearCompra({ id: 'p1', date: '2026-12-02', kg: 20, price: 2000, extra: 0 });

  const lg1 = e1.llamar('ledger');
  assert.equal(e1.llamar('stock'), 10);
  assert.equal(lg1.batches[0].left, 10);
  assert.equal(lg1.orderCost['o1'], 20000);

  // Caso B: stock -10 -> conteo a 0 con setStock -> compra 20 kg a 2000 -> venta 5 kg a 3000
  const e2 = crearEntorno();
  e2.crearCliente({ id: 'c1' });
  e2.crearVenta({ id: 'o1', clientId: 'c1', date: '2026-12-01', kg: 10, price: 3000 });
  assert.equal(e2.llamar('stock'), -10);

  e2.llamar('setStock');
  e2.enviarFormulario('#form', { kg: '0' });

  const hoy = e2.eval('today()');
  e2.crearCompra({
    id: 'p2',
    date: hoy,
    kg: 20,
    price: 2000,
    extra: 0,
    createdAt: new Date(Date.now() + 1000).toISOString(),
  });
  e2.crearVenta({
    id: 'o2',
    clientId: 'c1',
    date: hoy,
    deliveredDate: hoy,
    kg: 5,
    price: 3000,
    deliveredAt: new Date(Date.now() + 2000).toISOString(),
  });

  const lg2 = e2.llamar('ledger');
  assert.equal(lg2.orderCost['o2'], 10000);
});

prueba('16. H-07: gananciasPage() con merma y sin ventas muestra la perdida', () => {
  const e = crearEntorno();
  const hoy = e.eval('today()');
  const inicioMes = hoy.slice(0, 7) + '-01';
  e.crearCompra({ id: 'p1', date: inicioMes, kg: 10, price: 2000, extra: 0 });
  e.crearMerma({ id: 'l1', date: hoy, kg: 5, cause: 'Pudricion' });

  e.eval("periodo = 'Este mes'");
  const html = e.llamar('gananciasPage');
  assert.equal(html.includes('Sin entregas en este periodo'), false);
  assert.equal(html.includes('10.000'), true);
});

prueba('17. H-10 (sw.js): ante fetch 500 devuelve la copia guardada en cache', async () => {
  const res = await simularFetchSw({
    fetchImpl: async () => ({ ok: false, status: 500, type: 'basic', clone() { return this; } }),
    cacheMatchImpl: async () => ({ ok: true, status: 200, cached: true, body: 'cached-ok' }),
  });

  assert.equal(res.status, 200);
  assert.equal(res.cached, true);
});

prueba('18. Ruta del dia: la tarjeta del pedido tiene Editar y Quitar', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  const o = e.crearPedido({ id: 'r1', clientId: 'c1', kg: 2, price: 3000, paid: 0 });
  const html = e.llamar('rutaCard', o, 1);
  assert.ok(html.includes("editOrder('r1')"), 'falta Editar');
  assert.ok(html.includes("cancelOrder('r1')"), 'falta Quitar');
});

prueba('19. Tandas: dias, % de merma, precio medio, aviso de tanda vieja y Ver ventas', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  e.crearCompra({ id: 'p1', date: '2026-01-01', kg: 10, price: 2000, extra: 0 });
  e.crearVenta({ id: 'o1', clientId: 'c1', date: '2026-01-03', kg: 8, price: 3000 });
  e.crearMerma({ id: 'l1', date: '2026-01-05', kg: 2 });
  e.crearCompra({ id: 'p2', date: '2026-01-10', kg: 10, price: 2000, extra: 0 });
  const lg = e.llamar('ledger');
  const b1 = lg.batches.find(b => b.id === 'p1');
  const b2 = lg.batches.find(b => b.id === 'p2');
  assert.equal(b1.lastDate, '2026-01-05');
  const h1 = e.llamar('tandaCard', b1);
  assert.ok(h1.includes('Duró 4 días'), 'falta la duracion de la tanda terminada');
  assert.ok(h1.includes('20,0 % de merma'), 'falta el % de merma');
  assert.ok(h1.includes('Precio medio de venta'), 'falta el precio medio');
  assert.ok(h1.includes("verVentasTanda('p1')"), 'falta Ver ventas');
  assert.ok(!h1.includes('véndelas primero'), 'una tanda terminada no debe avisar');
  const h2 = e.llamar('tandaCard', b2);
  assert.ok(h2.includes('véndelas primero'), 'falta el aviso de tanda vieja');
  assert.ok(!h2.includes('verVentasTanda'), 'sin ventas no debe haber Ver ventas');
  e.llamar('verVentasTanda', 'p1');
  assert.equal(e.eval('histVista'), 'tanda');
  assert.equal(e.eval('histTanda'), 1, 'p1 es la segunda tanda mas reciente');
});

prueba('20. Tanda abierta: primero se recupera la compra; tanda cerrada: ganancia final', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  // Compra 10 kg a 2000 + 2000 de gastos = 22000
  e.crearCompra({ id: 'p1', date: '2026-01-01', kg: 10, price: 2000, extra: 2000 });
  e.crearVenta({ id: 'o1', clientId: 'c1', date: '2026-01-02', kg: 4, price: 3000 });
  let b = e.llamar('ledger').batches[0];
  let r = e.llamar('resultadoTanda', b);
  assert.equal(r.txt, 'Falta recuperar');
  assert.equal(r.val, 22000 - 12000);
  const html = e.llamar('tandaCard', b);
  assert.ok(html.includes('Falta recuperar'), 'la tarjeta debe decir Falta recuperar');
  assert.ok(html.includes("verVentasTanda('p1')") && html.includes('Ver tanda'), 'falta Ver tanda');
  // Vende 4 kg mas: 24000 > 22000 -> ganancia 2000 aunque queden kilos
  e.crearVenta({ id: 'o2', clientId: 'c1', date: '2026-01-03', kg: 4, price: 3000 });
  b = e.llamar('ledger').batches[0];
  r = e.llamar('resultadoTanda', b);
  assert.equal(r.txt, 'Ganancia hasta ahora');
  assert.equal(r.val, 2000);
  // Merma de los 2 kg que quedan -> tanda cerrada con ganancia 2000
  e.crearMerma({ id: 'l1', date: '2026-01-04', kg: 2 });
  b = e.llamar('ledger').batches[0];
  r = e.llamar('resultadoTanda', b);
  assert.equal(b.left, 0);
  assert.equal(r.txt, 'Ganaste');
  assert.equal(Math.round(r.val), 2000);
});

prueba('21. Graficos: barras con negativos, ultimas 8 semanas y recuperacion de la tanda', () => {
  const e = crearEntorno();
  const svg = e.llamar('grafBarras', [{ et: 'A', v: [100, -50] }], [{ nombre: 'Ventas', cls: 'ventas' }, { nombre: 'Ganancia', cls: 'ganancia' }]);
  assert.ok(svg.includes('<svg') && svg.includes('g-neg'), 'la barra negativa debe ir en rojo');
  e.crearCliente({ id: 'c1' });
  const hoy = e.eval('today()');
  e.crearCompra({ id: 'p1', date: hoy, kg: 10, price: 1000, extra: 0 });
  e.crearVenta({ id: 'o1', clientId: 'c1', date: hoy, kg: 4, price: 3000 });
  const s8 = e.llamar('ultimasSemanas');
  assert.equal(s8.length, 8);
  assert.equal(s8[7].ventas, 12000, 'la semana actual va al final');
  assert.equal(s8.slice(0, 7).reduce((a, w) => a + w.ventas, 0), 0);
  assert.ok(e.llamar('gananciasPage').includes('Últimas 8 semanas'), 'falta el grafico en Ganancias');
  e.llamar('verVentasTanda', 'p1');
  assert.ok(e.llamar('histTandaHtml').includes('g-linea'), 'falta el grafico de recuperacion');
});

prueba('22. Respaldo: el boton ofrece Guardar en el celular o Enviar, y guardar marca la copia', () => {
  const e = crearEntorno();
  e.llamar('menuRespaldo');
  const html = e.modalHtml();
  assert.ok(html.includes('guardarRespaldo()'), 'falta Guardar en el celular');
  assert.ok(html.includes('enviarRespaldo()'), 'falta Enviar');
  e.llamar('guardarRespaldo');
  assert.equal(e.eval('db.settings.ultimoRespaldo'), e.eval('today()'), 'guardar no marco la copia');
});

prueba('23. Venta de otra tanda: sale de la elegida y si no alcanza sigue la mas antigua', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  e.crearCompra({ id: 'p1', date: '2026-12-01', kg: 10, price: 2000, extra: 0 });
  e.crearCompra({ id: 'p2', date: '2026-12-03', kg: 10, price: 2500, extra: 0 });
  e.crearVenta({ id: 'o1', clientId: 'c1', date: '2026-12-04', kg: 4, price: 3500, batchId: 'p2' });
  e.crearVenta({ id: 'o2', clientId: 'c1', date: '2026-12-04', kg: 3, price: 3500 });
  e.crearVenta({ id: 'o3', clientId: 'c1', date: '2026-12-05', kg: 8, price: 3500, batchId: 'p2' });
  const lg = e.llamar('ledger');
  const b1 = lg.batches.find(b => b.id === 'p1');
  const b2 = lg.batches.find(b => b.id === 'p2');
  assert.equal(lg.orderCost['o1'], 4 * 2500, 'o1 debe salir de la tanda 2');
  assert.equal(lg.orderCost['o2'], 3 * 2000, 'o2 sin tanda sale de la mas antigua');
  assert.equal(lg.orderCost['o3'], 6 * 2500 + 2 * 2000, 'o3: 6 de la tanda 2 y 2 de la tanda 1');
  assert.equal(b1.left, 5);
  assert.equal(b2.left, 0);
  assert.equal(lg.stock, 5);
  assert.equal(e.llamar('campoTanda', ''), '', 'con una sola tanda abierta no hay nada que elegir');
  const html = e.llamar('campoTanda', '', true);
  assert.ok(html.includes('value="p1"'), 'falta la tanda abierta');
  assert.ok(!html.includes('value="p2"'), 'una tanda sin kilos no se ofrece');
  assert.ok(e.llamar('campoTanda', 'p2').includes('value="p2" selected'), 'al editar se ve la tanda elegida');
  e.crearCompra({ id: 'p3', date: '2026-12-06', kg: 10, price: 2600, extra: 0 });
  const h2 = e.llamar('campoTanda', '');
  assert.ok(h2.includes('value="p1"') && h2.includes('value="p3"'), 'con dos tandas abiertas se puede elegir');
});

// --- v2.39: tomates ---

const compraT = (e, datos) => e.enviarFormulario('#form', { date: '2026-12-10', name: 'Proveedor Prueba', calibre: '1', extra: '0', ...datos });

prueba('24. Tomate: comprar y perder gamelas no cambia el stock ni las ganancias de paltas', () => {
  const e = crearEntorno();
  e.crearCompra({ id: 'p1', date: '2026-12-01', kg: 10, price: 2000, extra: 0 });
  e.llamar('compraTomate');
  compraT(e, { kg: '12', price: '8000', extra: '6000' });
  e.llamar('mermaTomate');
  e.enviarFormulario('#form', { date: '2026-12-11', calibre: '1', kg: '2', cause: 'Otra' });
  assert.equal(e.llamar('stock'), 10);
  assert.equal(e.llamar('stockTomate', '1'), 10);
  const rep = e.llamar('reporte', '2026-12-01', '2026-12-31', 'palta');
  assert.equal(rep.mermaKg, 0);
  assert.equal(rep.costoMerma, 0);
  const lg = e.llamar('ledger', 't1');
  assert.equal(lg.batches[0].costKg, 8500);
  assert.equal(lg.batches[0].lossCost, 17000);
});

prueba('25. Tomate: cada calibre tiene su stock y su costo; sale primero la tanda mas antigua', () => {
  const e = crearEntorno();
  e.llamar('compraTomate');
  compraT(e, { kg: '5', price: '9000' });
  e.llamar('compraTomate');
  compraT(e, { date: '2026-12-11', kg: '5', price: '10000' });
  e.llamar('compraTomate');
  compraT(e, { calibre: '3', kg: '4', price: '4000' });
  e.llamar('mermaTomate');
  e.enviarFormulario('#form', { date: '2026-12-12', calibre: '1', kg: '7', cause: 'Otra' });
  assert.equal(e.llamar('stockTomate', '1'), 3);
  assert.equal(e.llamar('stockTomate', '2'), 0);
  assert.equal(e.llamar('stockTomate', '3'), 4);
  const merma = e.datos().losses[0];
  assert.equal(e.llamar('ledger', 't1').lossCost[merma.id], 5 * 9000 + 2 * 10000);
});

prueba('26. Tomate: editar y eliminar una compra; cerrar la tanda anota la merma del calibre', () => {
  const e = crearEntorno();
  e.llamar('compraTomate');
  compraT(e, { calibre: '2', kg: '6', price: '7000' });
  const id = e.datos().purchases[0].id;
  e.llamar('editPurchase', id);
  compraT(e, { calibre: '2', kg: '8', price: '7000' });
  assert.equal(e.datos().purchases.length, 1);
  assert.equal(e.datos().purchases[0].prod, 'tomate');
  assert.equal(e.llamar('stockTomate', '2'), 8);
  e.llamar('cerrarTomate', id, '2');
  assert.equal(e.llamar('stockTomate', '2'), 0);
  assert.equal(e.datos().losses[0].calibre, '2');
  e.llamar('deleteMove', 'Compra', id);
  assert.equal(e.datos().purchases.length, 0);
});

prueba('27. Tomate: las pantallas muestran gamelas y no se mezclan con paltas', () => {
  const e = crearEntorno();
  e.llamar('compraTomate');
  compraT(e, { kg: '12', price: '8000' });
  e.llamar('go', 'inicio');
  assert.ok(e.eval("document.querySelector('#content').innerHTML").includes('Tomate primera'));
  e.llamar('go', 'tandas');
  assert.ok(!e.eval("document.querySelector('#content').innerHTML").includes('Proveedor Prueba'), 'la vista de paltas no lista tomates');
  e.llamar('setProducto', 'tomate');
  const html = e.eval("document.querySelector('#content').innerHTML");
  assert.ok(html.includes('Proveedor Prueba') && html.includes('12 gamelas'));
});

prueba('28. Venta de tomate: descuenta gamelas, suma a la deuda del cliente y usa su costo', () => {
  const e = crearEntorno();
  const c = e.crearCliente({ id: 'c1', defaultPrice: 3000 });
  e.crearCompra({ kg: 10, price: 2000 });
  e.llamar('compraTomate');
  compraT(e, { kg: '12', price: '8000' });
  e.llamar('go', 'venta');
  e.enviarFormulario('#venta-form', { clientId: c.id, que: 't1', kg: '2', price: '12000', total: '24000', amount: '4000' });
  const o = e.datos().orders[0];
  assert.equal(o.prod, 'tomate');
  assert.equal(o.calibre, '1');
  assert.equal(e.llamar('stockTomate', '1'), 10);
  assert.equal(e.llamar('stock'), 10, 'las paltas no cambian');
  assert.equal(e.eval("owed('c1')"), 20000);
  const r = e.llamar('reporte', '2000-01-01', '2999-12-31');
  assert.equal(r.ventas, 24000);
  assert.equal(r.costo, 16000);
  assert.equal(r.ganancia, 8000);
  assert.equal(r.kgV, 0);
  assert.ok(e.modalHtml().includes('gamelas de tomate'));
});

prueba('29. Venta de tomate: no acepta medias gamelas', () => {
  const e = crearEntorno();
  const c = e.crearCliente({ id: 'c1' });
  e.llamar('go', 'venta');
  e.enviarFormulario('#venta-form', { clientId: c.id, que: 't2', kg: '1.5', price: '6000', total: '9000', amount: '0' });
  assert.equal(e.datos().orders.length, 0);
});

prueba('30. Pedido de tomate: se guarda y al entregar sale de su calibre; mensajes de palta no lo usan', () => {
  const e = crearEntorno();
  const c = e.crearCliente({ id: 'c1' });
  e.llamar('compraTomate');
  compraT(e, { kg: '5', price: '6000', calibre: '2' });
  e.llamar('newOrder', c.id);
  e.enviarFormulario('#form', { clientId: c.id, que: 't2', kg: '3', price: '9000' });
  const o = e.datos().orders[0];
  assert.equal(o.status, 'Pendiente');
  assert.equal(o.calibre, '2');
  assert.equal(o.que, undefined);
  assert.equal(e.llamar('stockTomate', '2'), 5);
  e.llamar('deliver', o.id);
  e.enviarFormulario('#form', { amount: '0' });
  assert.equal(e.llamar('stockTomate', '2'), 2);
  assert.equal(e.eval("owed('c1')"), 27000);
  assert.equal(e.llamar('waUltima', c.id), null);
  assert.equal(e.llamar('kgSugerido', c.id), 0);
  e.llamar('go', 'historial');
  assert.ok(e.contenidoHtml().includes('3 gamelas de tomate segunda'));
});

prueba('31. Ganancias: paltas, tomates y total cuadran (ventas, mermas y cobros)', () => {
  const e = crearEntorno();
  const c = e.crearCliente({ id: 'c1' });
  e.crearCompra({ date: '2026-12-01', kg: 10, price: 2000 });
  e.llamar('compraTomate');
  compraT(e, { kg: '10', price: '8000' });
  e.llamar('mermaTomate');
  e.enviarFormulario('#form', { date: '2026-12-11', calibre: '1', kg: '1', cause: 'Otra' });
  e.crearVenta({ id: 'op', clientId: c.id, kg: 2, price: 3000, date: '2026-12-12', paid: 0 });
  e.crearVenta({ id: 'ot', clientId: c.id, prod: 'tomate', calibre: '1', kg: 2, price: 12000, date: '2026-12-12', paid: 0 });
  e.crearPago({ orderId: 'ot', amount: 5000, date: '2026-12-12' });
  const rep = (p) => e.llamar('reporte', '2026-12-01', '2026-12-31', p);
  assert.equal(rep('palta').ganancia, 2000);
  assert.equal(rep('tomate').ganancia, 24000 - 16000 - 8000);
  assert.equal(rep('todo').ganancia, rep('palta').ganancia + rep('tomate').ganancia);
  assert.equal(rep('palta').cobrado, 0);
  assert.equal(rep('tomate').cobrado, 5000);
  assert.equal(rep('tomate').mermaGam, 1);
  e.llamar('setFiltro', 'tomate');
  e.llamar('go', 'ganancias');
  assert.ok(e.contenidoHtml().includes('Gamelas vendidas'));
  e.llamar('go', 'historial');
});

// --- v2.42: WhatsApp con números de otros países ---

prueba('32. telefonoWA acepta Chile y números de otros países con su código', () => {
  const e = crearEntorno();
  const wa = p => e.llamar('telefonoWA', { phone: p });
  assert.equal(wa('+56 9 1234 5678'), '56912345678');
  assert.equal(wa('912345678'), '56912345678');
  assert.equal(wa('+51 987 654 321'), '51987654321');
  assert.equal(wa('0051987654321'), '51987654321');
  assert.equal(wa('51987654321'), '51987654321');
  assert.equal(wa('+56 2 2123 4567'), '');
  assert.equal(wa('1234'), '');
  assert.equal(wa(''), '');
});

prueba('33. Tandas de tomate: misma tarjeta, Ver tanda, historial y conteo que las de paltas', () => {
  const e = crearEntorno();
  const c = e.crearCliente({ id: 'c1' });
  e.llamar('compraTomate');
  compraT(e, { kg: '10', price: '8000', extra: '5000' });
  e.crearVenta({ id: 'ot', clientId: c.id, prod: 'tomate', calibre: '1', kg: 4, price: 12000, date: '2026-12-12', paid: 0 });
  const b = e.llamar('tandasDe', 'tomate')[0];
  const h = e.llamar('tandaCard', b);
  assert.ok(h.includes('tanda-barra') && h.includes('Ver tanda') && h.includes('Precio medio de venta') && h.includes('gamelas'), 'falta algo en la tarjeta');
  assert.ok(!h.includes('/kg') || h.includes('por gamela'), 'unidad equivocada');
  e.llamar('verVentasTanda', b.id);
  const hist = e.llamar('histTandaHtml');
  assert.ok(hist.includes('Gamelas vendidas') && hist.includes('g-linea'), 'falta el historial de la tanda de tomate');
  e.llamar('setStockTomate');
  e.enviarFormulario('#form', { calibre: '1', kg: '4' });
  assert.equal(e.llamar('stockTomate', '1'), 4);
  assert.ok(e.llamar('tomatePage').includes('Nuevo conteo'));
});

prueba('34. Ninguna funcion de la app tapa history del navegador (si no, el boton atras saca de la app)', () => {
  const e = crearEntorno();
  assert.notEqual(e.eval('typeof history'), 'function');
  assert.equal(e.eval('typeof navAtras'), 'function');
});

prueba('35. Editar una venta con varios abonos conserva el historial de cobros', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  e.crearCliente({ id: 'c2' });
  const o = e.crearVenta({ id: 'o1', clientId: 'c1', kg: 10, price: 1000, date: '2026-11-20', deliveredDate: '2026-11-20', paid: 7000 });
  e.crearPago({ id: 'p1', clientId: 'c1', orderId: 'o1', amount: 3000, date: '2026-11-25' });
  e.crearPago({ id: 'p2', clientId: 'c1', orderId: 'o1', amount: 4000, date: '2026-12-02' });
  // sube lo pagado: se suma al ultimo abono, el primero no se toca
  e.llamar('editSale', 'o1');
  e.enviarFormulario('#form', { paid: '8000' });
  let ps = e.datos().payments;
  assert.equal(ps.length, 2);
  assert.equal(ps.find((p) => p.id === 'p1').amount, 3000);
  assert.equal(ps.find((p) => p.id === 'p2').amount, 5000);
  // baja lo pagado: se descuenta del ultimo abono y los anteriores quedan
  e.llamar('editSale', 'o1');
  e.enviarFormulario('#form', { paid: '4000' });
  ps = e.datos().payments;
  assert.equal(ps.find((p) => p.id === 'p1').amount, 3000);
  assert.equal(ps.find((p) => p.id === 'p2').amount, 1000);
  assert.equal(o.paid, 4000);
  // cambia de cliente: los abonos se van con la venta y mantienen sus fechas
  e.llamar('editSale', 'o1');
  e.enviarFormulario('#form', { clientId: 'c2' });
  ps = e.datos().payments;
  assert.equal(ps.length, 2);
  assert.ok(ps.every((p) => p.clientId === 'c2'));
  assert.equal(ps.find((p) => p.id === 'p1').date, '2026-11-25');
});

prueba('36. Restaurar un respaldo: filas malas fuera, ids limpios, copia previa y aviso si no cabe', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1', name: 'Original' });
  const malo = { clients: [null, 5, { id: "x');alert(1)//", name: 'Ana' }], orders: [[], { id: 'o1', clientId: "x');alert(1)//", date: '2026-12-01<img>' }], version: 1 };
  e.llamar('importData', { files: [{ content: JSON.stringify(malo) }], value: 'x' });
  const d = e.datos();
  assert.equal(d.clients.length, 1);
  assert.ok(!/['"();<>]/.test(d.clients[0].id));
  assert.equal(d.orders.length, 1);
  assert.equal(d.orders[0].clientId, d.clients[0].id);
  assert.ok(!/[<>]/.test(d.orders[0].date));
  assert.ok(JSON.parse(e.store.get('kpal-v1-antes-restaurar')).clients.some((c) => c.name === 'Original'));
  // si no cabe, los datos de antes no se tocan
  const e2 = crearEntorno(null, { quotaLimit: 3000 });
  e2.crearCliente({ id: 'c1', name: 'Original' });
  const grande = { clients: Array.from({ length: 200 }, (_, i) => ({ id: 'z' + i, name: 'Cliente numero ' + i })), orders: [] };
  e2.llamar('importData', { files: [{ content: JSON.stringify(grande) }], value: 'x' });
  assert.equal(e2.datos().clients.length, 1);
  assert.equal(e2.datos().clients[0].name, 'Original');
  assert.ok(e2.alertas.some((a) => a.includes('No se pudo restaurar')));
});

prueba('37. Datos dañados al abrir: se guarda una copia aparte y no se pierde el texto', () => {
  const e = crearEntorno('{esto no es json');
  assert.equal(e.store.get('kpal-v1-danado'), '{esto no es json');
  assert.equal(e.datos().clients.length, 0);
});

prueba('38. Ganancias sin compras avisa en vez de mostrar margen 100%', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  e.crearVenta({ id: 'o1', clientId: 'c1', kg: 10, price: 1000, paid: 10000 });
  e.llamar('go', 'ganancias');
  const html = e.contenidoHtml();
  assert.ok(html.includes('Faltan compras'));
  assert.ok(!html.includes('100%'));
});

prueba('39. Lista de clientes: muestra 30, Ver mas, filtro con deuda, orden y sector', () => {
  const e = crearEntorno();
  for (let i = 0; i < 45; i++) e.crearCliente({ id: 'c' + i, name: 'Cliente ' + String(i).padStart(2, '0'), sector: i % 2 ? 'Centro' : 'Norte' });
  e.crearVenta({ id: 'o1', clientId: 'c5', kg: 10, price: 1000, paid: 0 });
  e.llamar('go', 'clientes');
  let html = e.contenidoHtml();
  assert.equal((html.match(/<article class="item">/g) || []).length, 30);
  assert.ok(html.includes('Ver 15 más'));
  e.llamar('verMasClientes');
  html = e.llamar('clientesLista');
  assert.equal((html.match(/<article class="item">/g) || []).length, 45);
  e.llamar('setCliF', 'f', 'deuda');
  html = e.contenidoHtml();
  assert.equal((html.match(/<article class="item">/g) || []).length, 1);
  assert.ok(html.includes('Cliente 05'));
  e.llamar('setCliF', 'f', 'todos');
  e.llamar('setCliF', 's', 'Centro');
  html = e.contenidoHtml();
  assert.ok(!html.includes('Cliente 00'));
  assert.ok(html.includes('Cliente 01'));
  e.llamar('setCliF', 's', '');
  e.llamar('setCliF', 'o', 'nombre');
  html = e.contenidoHtml();
  assert.ok(html.indexOf('Cliente 00') < html.indexOf('Cliente 01'));
});


prueba('40. Contabilidad: resultados, compras y flujo de caja, y CSV', () => {
  const e = crearEntorno({ clients: [{ id: 'c1', name: 'Ana' }], orders: [], payments: [], purchases: [], losses: [], batches: [] });
  const hoy = e.eval('today()');
  e.crearCompra({ date: hoy, name: 'Lote', kg: 100, price: 1000, extra: 5000 });
  const v = e.crearVenta({ clientId: 'c1', kg: 40, price: 2500, date: hoy });
  const c = e.eval("contab('0000-01-01','9999-12-31','todo')");
  assert.strictEqual(c.comprado, 105000);
  assert.strictEqual(c.rep.ventas, 100000);
  assert.strictEqual(c.bruta, c.rep.ventas - c.rep.costo);
  assert.strictEqual(c.caja, c.rep.cobrado - 105000);
  const csv = e.eval("contabilidadCSV('0000-01-01','9999-12-31','todo')");
  assert.ok(csv.includes('Venta;') && csv.includes('Compra;') && csv.includes('Ana'));
  assert.ok(e.eval("contabilidadHtml('0000-01-01','9999-12-31','todo')").includes('Dinero que quedó'));
});

prueba('41. Buscador de pedidos y mermas por causa', () => {
  const e = crearEntorno({ clients: [{ id: 'c1', name: 'Ana' }, { id: 'c2', name: 'Beto' }], orders: [], payments: [], purchases: [], losses: [], batches: [] });
  const hoy = e.eval('today()');
  e.crearCompra({ date: hoy, name: 'Lote', kg: 100, price: 1000 });
  e.crearVenta({ clientId: 'c1', kg: 10, price: 2000, date: hoy });
  e.crearVenta({ clientId: 'c2', kg: 10, price: 2000, date: hoy });
  e.crearMerma({ kg: 5, reason: 'Golpeadas', date: hoy });
  e.crearMerma({ kg: 3, reason: 'Golpeadas', date: hoy });
  assert.strictEqual((e.llamar('pedidosLista').match(/<article/g) || []).length, 2);
  e.eval("pedQ='beto'");
  const h = e.llamar('pedidosLista');
  assert.strictEqual((h.match(/<article/g) || []).length, 1);
  assert.ok(h.includes('Beto') && !h.includes('Ana'));
  e.eval("pedQ='zzz'");
  assert.ok(e.llamar('pedidosLista').includes('Sin resultados'));
  const m = e.eval("mermasPorCausa(reporte('0000-01-01','9999-12-31','todo'))");
  assert.strictEqual(m.length, 1);
  assert.strictEqual(m[0].k, 'Golpeadas');
  assert.strictEqual(m[0].n, 2);
});

prueba('42. Cierre del dia, barra inferior y menu con boton atras', () => {
  const e = crearEntorno({ clients: [{ id: 'c1', name: 'Ana' }], orders: [], payments: [], purchases: [], losses: [], batches: [] });
  assert.strictEqual(e.llamar('cierreDiaHtml'), '');
  const hoy = e.eval('today()');
  e.crearCompra({ date: hoy, name: 'Lote', kg: 100, price: 1000 });
  e.crearVenta({ clientId: 'c1', kg: 10, price: 2000, date: hoy });
  const h = e.llamar('cierreDiaHtml');
  assert.ok(h.includes('Cierre de hoy') && h.includes('Ventas (1)'));
  assert.ok(h.includes('$20.000'));
  assert.ok(e.eval("typeof menuVolviendo") === 'boolean');
});

prueba('43. El selector de producto solo muestra tomates con stock', () => {
  const e = crearEntorno({ clients: [], orders: [], payments: [], purchases: [], losses: [], batches: [] });
  let h = e.llamar('opcionesItem', '');
  assert.ok(!h.includes('value="t1"') && !h.includes('value="t2"') && !h.includes('value="t3"'));
  assert.ok(h.includes('Paltas'));
  e.eval("db.purchases.push({id:'pt1',prod:'tomate',calibre:'1',date:today(),name:'Lote',kg:10,price:1000,extra:0,createdAt:new Date().toISOString()})");
  h = e.llamar('opcionesItem', '');
  assert.ok(h.includes('value="t1"') && !h.includes('value="t2"'));
  h = e.llamar('opcionesItem', 't3');
  assert.ok(h.includes('value="t3"'));
});
prueba('44. Limon por malla: compra, pedido, entrega, merma, cierre y ganancias por producto', () => {
  const e = crearEntorno();
  const c = e.crearCliente({ id: 'c1' });
  e.llamar('compraTomate', null, 'limon');
  e.enviarFormulario('#form', { date: '2026-12-10', name: 'Proveedor Prueba', kg: '10', price: '3000', extra: '2000' });
  const d0 = e.datos();
  assert.equal(d0.purchases[0].prod, 'limon');
  assert.equal(d0.purchases[0].calibre, undefined);
  assert.equal(e.llamar('ledger', 'limon').stock, 10);
  assert.equal(e.llamar('stock'), null);
  e.llamar('newOrder', c.id);
  e.enviarFormulario('#form', { clientId: c.id, que: 'limon', kg: '4', price: '5000' });
  const o = e.datos().orders[0];
  assert.equal(o.prod, 'limon');
  assert.equal(o.que, undefined);
  e.llamar('deliver', o.id);
  e.enviarFormulario('#form', { amount: '0' });
  assert.equal(e.llamar('ledger', 'limon').stock, 6);
  assert.equal(e.eval("owed('c1')"), 20000);
  e.llamar('mermaTomate', 'limon');
  e.enviarFormulario('#form', { date: '2026-12-11', kg: '2', cause: 'Otra' });
  assert.equal(e.llamar('ledger', 'limon').stock, 4);
  const tr = e.llamar('reporte', '2026-12-01', '2026-12-31', 'todo');
  assert.equal(tr.ventas, 20000);
  assert.equal(tr.ganancia, 800);
  assert.equal(e.llamar('reporte', '2026-12-01', '2026-12-31', 'limon').ventas, 20000);
  assert.equal(e.llamar('reporte', '2026-12-01', '2026-12-31', 'tomate').ventas, 0);
  assert.equal(e.llamar('reporte', '2026-12-01', '2026-12-31', 'palta').ventas, 0);
  const lote = e.llamar('ledger', 'limon').batches[0];
  e.llamar('cerrarTomate', lote.id, 'limon');
  assert.equal(e.llamar('ledger', 'limon').stock, 0);
});

prueba('45. Mallas: selector con stock, texto de cantidades y conteo de cebolla', () => {
  const e = crearEntorno({ clients: [], orders: [], payments: [], purchases: [], losses: [], batches: [] });
  let h = e.llamar('opcionesItem', '');
  assert.ok(!h.includes('value="limon"') && !h.includes('value="cebolla"'));
  e.eval("db.purchases.push({id:'pl1',prod:'limon',date:today(),name:'Lote',kg:5,price:2000,extra:0,createdAt:new Date().toISOString()})");
  h = e.llamar('opcionesItem', '');
  assert.ok(h.includes('value="limon"') && !h.includes('value="cebolla"'));
  assert.ok(e.llamar('opcionesItem', 'cebolla').includes('value="cebolla"'));
  const t = e.llamar('sumaCant', [{ prod: 'limon', kg: 3 }, { prod: 'cebolla', kg: 1 }, { kg: 2 }]);
  assert.ok(t.includes('3 mallas de limón') && t.includes('1 malla de cebolla'));
  e.llamar('setStockTomate', 'cebolla');
  e.enviarFormulario('#form', { kg: '7' });
  assert.equal(e.llamar('ledger', 'cebolla').stock, 7);
  const ult = e.datos().purchases.at(-1);
  assert.equal(ult.prod, 'cebolla');
  assert.equal(ult.calibre, undefined);
});

prueba('46. Tandas: pestanas de Limones y Cebollas y su pagina de mallas', () => {
  const e = crearEntorno({ clients: [], orders: [], payments: [], purchases: [], losses: [], batches: [] });
  const s = e.llamar('selectorProducto');
  assert.ok(s.includes('Limones') && s.includes('Cebollas') && s.includes('Tomates') && s.includes('Paltas'));
  const pg = e.llamar('tomatePage', 'limon');
  assert.ok(pg.includes('Mallas disponibles') && pg.includes('Nuevo conteo'));
  e.eval("prodVista='cebolla'");
  assert.ok(e.llamar('tandasPage').includes('Mallas disponibles'));
});

prueba('47. Gastos sueltos: registrar, no aceptar cero, editar, borrar con permiso y cuentas del balance', () => {
  const e = crearEntorno({ clients: [], orders: [], payments: [], purchases: [], losses: [], batches: [] });
  e.crearCompra({ id: 'pb1', date: '2026-12-05', kg: 10, price: 1000, extra: 0 });
  e.eval("db.orders.push({id:'ob1',clientId:'c1',kg:4,price:3000,status:'Entregado',date:'2026-12-10',deliveredDate:'2026-12-10',paid:12000});db.payments.push({id:'pg1',orderId:'ob1',amount:12000,date:'2026-12-10'})");
  e.llamar('gasto');
  e.enviarFormulario('#form', { date: '2026-12-12', cat: 'Bencina', amount: '0', concept: '' });
  assert.equal(e.datos().expenses.length, 0);
  assert.ok(e.alertas.some((a) => a.includes('monto mayor a cero')));
  e.llamar('gasto');
  e.enviarFormulario('#form', { date: '2026-12-12', cat: 'Bencina', amount: '8000', concept: 'viaje' });
  const g = e.datos().expenses;
  assert.equal(g.length, 1);
  assert.equal(g[0].amount, 8000);
  const b = e.llamar('balanceDatos', '2026-12-01', '2026-12-31');
  assert.equal(b.r.ventas, 12000);
  assert.equal(b.r.ganancia, 8000);
  assert.equal(b.gasto, 8000);
  assert.equal(b.neto, 0);
  assert.equal(b.caja, 12000 - 10000 - 8000);
  e.llamar('gasto', g[0].id);
  e.enviarFormulario('#form', { date: '2026-12-12', cat: 'Sueldos', amount: '5000', concept: '' });
  assert.equal(e.datos().expenses[0].amount, 5000);
  assert.equal(e.datos().expenses[0].cat, 'Sueldos');
  assert.equal(e.llamar('balanceDatos', '2026-12-01', '2026-12-31').neto, 3000);
  assert.equal(e.llamar('balanceDatos', '2026-11-01', '2026-11-30').gasto, 0);
  e.setConfirm(false);
  e.llamar('borrarGasto', g[0].id);
  assert.equal(e.datos().expenses.length, 1);
  e.setConfirm(true);
  e.llamar('borrarGasto', g[0].id);
  assert.equal(e.datos().expenses.length, 0);
});

prueba('48. Balance total: pantalla, mercaderia al costo y respaldo con gastos', () => {
  const e = crearEntorno({ clients: [], orders: [], payments: [], purchases: [], losses: [], batches: [] });
  e.crearCompra({ id: 'pb1', date: '2026-12-05', kg: 10, price: 1000, extra: 0 });
  e.eval("db.orders.push({id:'ob1',clientId:'c1',kg:4,price:3000,status:'Entregado',date:'2026-12-10',deliveredDate:'2026-12-10',paid:5000});db.purchases.push({id:'pl1',prod:'limon',date:'2026-12-06',name:'Lote',kg:5,price:2000,extra:0,createdAt:new Date().toISOString()});db.expenses.push({id:'gx1',date:'2026-12-12',cat:'Bencina',amount:3000,concept:'',createdAt:new Date().toISOString()})");
  assert.equal(e.llamar('inventarioCosto'), 6000 + 10000);
  e.eval("periodo='Todo'");
  const h = e.llamar('balancePage');
  assert.ok(h.includes('Balance total') && h.includes('Resultado neto') && h.includes('Lo que tienes hoy'));
  assert.ok(h.includes('Bencina') && h.includes('Gastos sueltos'));
  assert.ok(h.includes('Paltas') && !h.includes('Cebollas'));
  assert.ok(e.llamar('gananciasPage').includes('balance total'));
  const copia = JSON.parse(e.llamar('respaldoJSON'));
  assert.equal(copia.expenses.length, 1);
  const viejo = e.llamar('normalize', { clients: [], orders: [] });
  assert.ok(Array.isArray(viejo.expenses) && viejo.expenses.length === 0);
  const nuevo = e.llamar('normalize', copia);
  assert.equal(nuevo.expenses[0].amount, 3000);
});

prueba('49. Cuenta con varios productos: palta + tomate + cebolla, un solo abono y deuda correcta', () => {
  const e = crearEntorno();
  const c = e.crearCliente({ id: 'c1' });
  e.crearCompra({ kg: 50, price: 1000 });
  e.llamar('compraTomate');
  compraT(e, { kg: '12', price: '8000' });
  e.eval("db.purchases.push({id:'pc',prod:'cebolla',kg:5,price:3000,date:'2026-12-10',supplier:'X'});save()");
  e.llamar('go', 'venta');
  // 1.er producto: palta, se agrega a la cuenta
  const f = e.eval("document.querySelector('#venta-form')");
  e.eval("ventaLineas.push({que:'',kg:'10',price:'2000',total:20000})");
  e.eval("ventaLineas.push({que:'t1',kg:'1',price:'12000',total:12000})");
  e.enviarFormulario('#venta-form', { clientId: c.id, que: 'cebolla', kg: '1', price: '6000', total: '6000', amount: '10000' });
  const os = e.datos().orders;
  assert.equal(os.length, 3);
  assert.ok(os.every(o => o.cuentaId && o.cuentaId === os[0].cuentaId), 'comparten cuenta');
  assert.equal(os.map(o => o.prod || 'palta').sort().join(','), 'cebolla,palta,tomate');
  assert.equal(e.eval("owed('c1')"), 28000);
  assert.equal(os.reduce((s, o) => s + o.paid, 0), 10000);
  assert.equal(e.eval('ventaLineas.length'), 0, 'la cuenta se limpia');
  const r = e.llamar('reporte', '2000-01-01', '2999-12-31');
  assert.equal(r.ventas, 38000);
  const t = e.llamar('cuentaTexto', { prev: 0, total: 38000, abono: 10000, items: [{ kg: 10, price: 2000, total: 20000 }, { prod: 'tomate', calibre: '1', kg: 1, price: 12000, total: 12000 }, { prod: 'cebolla', kg: 1, price: 6000, total: 6000 }] }, 'corto');
  assert.ok(t.includes('+20.000') && t.includes('+12.000') && t.includes('+6.000') && t.includes('28.000'));
});

prueba('50. Cuenta con varios productos: no deja gamelas con decimales y una venta sola se ve igual', () => {
  const e = crearEntorno();
  const c = e.crearCliente({ id: 'c1' });
  e.crearCompra({ kg: 50, price: 1000 });
  e.llamar('go', 'venta');
  e.eval("ventaLineas.push({que:'t1',kg:'1.5',price:'12000',total:18000})");
  e.enviarFormulario('#venta-form', { clientId: c.id, que: '', kg: '5', price: '2000', total: '10000', amount: '0' });
  assert.equal(e.datos().orders.length, 0, 'no registra');
  assert.ok(e.alertas.length > 0);
  e.eval('ventaLineas.length=0');
  e.enviarFormulario('#venta-form', { clientId: c.id, que: '', kg: '5', price: '2000', total: '10000', amount: '0' });
  const os = e.datos().orders;
  assert.equal(os.length, 1);
  assert.equal(os[0].cuentaId, undefined);
  assert.equal(e.eval("owed('c1')"), 10000);
});

// --- Ejecucion ---

prueba('51. Entregar en 2 toques: «pagó todo» salda deuda anterior y entrega; «paga después» deja deuda', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  e.crearCompra({ kg: 100, price: 1000 });
  e.eval("db.orders.push({id:'v0',clientId:'c1',kg:5,price:2000,date:'2026-12-01',status:'Entregado',deliveredDate:'2026-12-01',paid:0},{id:'p1',clientId:'c1',kg:10,price:2000,date:today(),status:'Pendiente',paid:0},{id:'p2',clientId:'c1',kg:3,price:2000,date:today(),status:'Pendiente',paid:0});save()");
  e.llamar('deliver', 'p1');
  assert.ok(e.modalHtml().includes('pagó todo') && e.modalHtml().includes('paga después'));
  e.llamar('entregarPedido', 'p1', 'todo');
  assert.equal(e.eval("db.orders.find(o=>o.id==='p1').status"), 'Entregado');
  assert.equal(e.eval("owed('c1')"), 0);
  e.llamar('deliver', 'p2');
  e.llamar('entregarPedido', 'p2', 'nada');
  assert.equal(e.eval("db.orders.find(o=>o.id==='p2').status"), 'Entregado');
  assert.equal(e.eval("owed('c1')"), 6000);
});

prueba('52. Nueva venta: ultimos clientes y «lo mismo de la ultima vez» (cuenta completa)', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1', name: 'Ana' });
  e.crearCliente({ id: 'c2', name: 'Boris' });
  e.crearCompra({ kg: 100, price: 1000 });
  e.eval("db.orders.push({id:'a1',clientId:'c1',kg:7,price:1900,date:'2026-12-20',status:'Entregado',deliveredAt:'2026-12-20T10:00:00Z',deliveredDate:'2026-12-20',paid:0},{id:'a2',clientId:'c1',prod:'cebolla',kg:2,price:6000,cuentaId:'x',date:'2026-12-21',status:'Entregado',deliveredAt:'2026-12-21T10:00:00Z',deliveredDate:'2026-12-21',paid:0},{id:'a3',clientId:'c1',kg:4,price:2000,cuentaId:'x',date:'2026-12-21',status:'Entregado',deliveredAt:'2026-12-21T10:00:01Z',deliveredDate:'2026-12-21',paid:0});save()");
  const html = e.llamar('recientesHtml');
  assert.ok(html.includes('Ana') && !html.includes('Boris'), 'solo clientes con ventas');
  assert.equal(e.llamar('ultimasVentas', 'c1').length, 2, 'la ultima cuenta tenia 2 productos');
  assert.equal(e.llamar('ultimasVentas', 'c2').length, 0);
});

prueba('53. Entregar un pedido de Ruta con otro producto: una cuenta, un cobro, deuda correcta', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1', phone: '+56912345678', sector: 'San Juan' });
  e.crearCompra({ kg: 100, price: 1000 });
  e.eval("db.purchases.push({id:'pc',prod:'cebolla',kg:5,price:3000,date:'2026-12-10',supplier:'X'});db.orders.push({id:'p1',clientId:'c1',kg:10,price:2000,date:today(),status:'Pendiente',paid:0});save()");
  e.llamar('deliver', 'p1');
  e.eval("entregaExtras.push({que:'cebolla',kg:2,price:6000,total:12000})");
  e.llamar('entregarPedido', 'p1', 20000);
  const os = e.datos().orders;
  assert.equal(os.length, 2);
  assert.ok(os[0].cuentaId && os[0].cuentaId === os[1].cuentaId, 'comparten cuenta');
  assert.ok(os.every(o => o.status === 'Entregado'));
  assert.equal(e.eval("owed('c1')"), 12000);
  assert.equal(e.eval('entregaExtras.length'), 0);
  // pagó todo con extras
  e.eval("db.orders.push({id:'p2',clientId:'c1',kg:1,price:1000,date:today(),status:'Pendiente',paid:0});save()");
  e.llamar('deliver', 'p2');
  e.eval("entregaExtras.push({que:'cebolla',kg:1,price:6000,total:6000})");
  e.llamar('entregarPedido', 'p2', 'todo');
  assert.equal(e.eval("owed('c1')"), 0);
});

prueba('54. Ruta: la tarjeta muestra sector, WhatsApp y Como llegar; Inicio tiene accesos rapidos', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1', phone: '+56912345678', sector: 'San Juan' });
  e.eval("db.orders.push({id:'p1',clientId:'c1',kg:10,price:2000,date:today(),status:'Pendiente',paid:0});save()");
  const h = e.llamar('rutaCard', e.eval("db.orders[0]"), 1);
  assert.ok(h.includes('San Juan') && h.includes('WhatsApp') && h.includes('Cómo llegar') && h.includes('Llamar'));
  e.llamar('go', 'inicio');
  const inicio = e.eval("document.querySelector('#content').innerHTML");
  assert.ok(inicio.includes('+ Compra') && inicio.includes('+ Merma') && inicio.includes('+ Gasto'));
});


prueba('55. Historial: varios productos del mismo cliente salen en una sola fila', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  e.eval("db.orders.push({id:'a',clientId:'c1',kg:10,price:2000,date:today(),status:'Entregado',paid:0,cuentaId:'k1',deliveredAt:'2026-12-23T10:00:00Z',deliveredDate:today()},{id:'b',clientId:'c1',prod:'cebolla',kg:2,price:6000,date:today(),status:'Entregado',paid:0,cuentaId:'k1',deliveredAt:'2026-12-23T10:00:00Z',deliveredDate:today()},{id:'c',clientId:'c1',kg:3,price:2000,date:today(),status:'Entregado',paid:0,deliveredAt:'2026-12-23T11:00:00Z',deliveredDate:today()});save()");
  const h = e.eval("histFilas(db.orders)");
  assert.equal((h.match(/<article/g) || []).length, 2);
  assert.ok(h.includes('$32.000'), 'suma de la cuenta');
});


prueba('56. Historial por cliente y semana: una fila por cliente y pasada', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  e.eval("db.orders.push({id:'a',clientId:'c1',kg:10,price:2000,date:today(),status:'Entregado',paid:0,cuentaId:'k1',deliveredAt:'2026-12-23T10:00:00Z',deliveredDate:today()},{id:'b',clientId:'c1',prod:'cebolla',kg:2,price:6000,date:today(),status:'Entregado',paid:0,cuentaId:'k1',deliveredAt:'2026-12-23T10:00:00Z',deliveredDate:today()});save();histVista='cliente';histCliente='c1'");
  const h = e.eval("histClienteHtml()");
  assert.equal((h.match(/<article/g) || []).length, 1);
  e.eval("histVista='semana';histFecha=null");
  const sem = e.eval("historialPage()");
  assert.ok(sem.includes('1 venta '), 'cuenta una venta, no dos');
});

prueba('57. Respaldo diario: guarda una copia por dia, maximo 7, y se puede leer', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  e.eval("localStorage.setItem(KEY+'-diarios','[]');respaldoAuto();respaldoAuto()");
  assert.equal(e.eval("respaldosAuto().length"), 1);
  e.eval("localStorage.setItem(KEY+'-diarios',JSON.stringify(['1','2','3','4','5','6','7','8'].map((n,i)=>({f:'2026-12-0'+n,d:'{}'}))));respaldoAuto()");
  assert.equal(e.eval("respaldosAuto().length"), 7);
  assert.equal(e.eval("respaldosAuto().pop().f"), e.eval("today()"));
});


prueba('58. Papa por saco: compra, venta, deuda, stock y textos en masculino', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1' });
  e.eval("db.purchases.push({id:'pp',prod:'papa',date:today(),name:'X',kg:15,price:17500,extra:0,createdAt:new Date().toISOString()});db.orders.push({id:'o1',prod:'papa',clientId:'c1',kg:2,price:20000,date:today(),status:'Entregado',deliveredDate:today(),paid:0})");
  assert.equal(e.llamar('ledger', 'papa').stock, 13);
  assert.equal(e.llamar('reporte', '2000-01-01', '2999-01-01', 'papa').ganancia, 5000);
  assert.equal(e.llamar('owed', 'c1'), 40000);
  assert.ok(e.llamar('opcionesItem', '').includes('value="papa"'));
  assert.equal(e.llamar('sumaCant', [{ prod: 'papa', kg: 2 }]), '2 sacos de papa');
  const pg = e.llamar('tomatePage', 'papa');
  assert.ok(pg.includes('los sacos que quedan') && pg.includes('cada uno') && !pg.includes('las sacos'));
});

prueba('59. Respaldo: la version y la fecha son las actuales aunque vengan viejas de una restauracion', () => {
  const e = crearEntorno();
  e.eval("db.version='2.14';db.exported='2026-11-21'");
  const r = JSON.parse(e.llamar('respaldoJSON'));
  assert.equal(r.version, e.eval('VERSION'));
  assert.equal(r.exported, e.eval('today()'));
});

prueba('60. Ganancias y tandas: ranking por kilos, ganancia por producto y comparacion', () => {
  const e = crearEntorno();
  e.crearCliente({ id: 'c1', name: 'Ana' });
  e.eval("for(const [i,f] of [['a','2026-01-05'],['b','2026-01-12']]){db.purchases.push({id:i,date:f,name:'X',kg:10,price:1000,extra:0,createdAt:f});db.orders.push({id:'o'+i,clientId:'c1',kg:10,price:2000,date:f,status:'Entregado',deliveredDate:f,paid:0})}");
  e.eval("rankPor='kilos'");
  assert.ok(e.eval("rankingHtml(reporte('2000-01-01','2999-01-01','todo'))").includes('20'));
  assert.ok(e.llamar('porProductoHtml', '2000-01-01', '2999-01-01').includes('por kilo'));
  const c = e.eval('compararTandas(ledger().batches)');
  assert.ok(c.includes('/kg') && c.includes('0,0 %'));
});

let pasaron = 0;
let fallaron = 0;

for (const { nombre, fn } of pruebas) {
  try {
    await fn();
    pasaron++;
    console.log(`OK    ${nombre}`);
  } catch (err) {
    fallaron++;
    const detalle = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FALLO ${nombre}`);
    console.log(`      ${detalle}`);
  }
}

console.log(`\nResumen: ${pasaron} OK, ${fallaron} FALLO (total ${pruebas.length})`);
if (fallaron > 0) process.exitCode = 1;
