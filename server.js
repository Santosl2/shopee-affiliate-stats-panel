const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const ENDPOINT = process.env.SHOPEE_ENDPOINT || 'https://open-api.affiliate.shopee.com.br/graphql';
// As credenciais (App ID / Secret) vêm do navegador, nos headers de cada requisição.
// Sem credenciais, o painel usa o response.json (modo demonstração).

const PAGE_LIMIT = 500; // máximo permitido pela API
const MAX_PAGES = 200; // trava de segurança (100k conversões)
const CACHE_TTL_MS = 5 * 60 * 1000;

// Campos solicitados ao conversionReport (mesmo formato do response.json de exemplo)
const NODE_FIELDS = `
  clickTime purchaseTime conversionId
  shopeeCommissionCapped sellerCommission totalCommission netCommission
  mcnManagementFeeRate mcnManagementFee mcnContractId linkedMcnName
  buyerType utmContent device productType referrer
  orders {
    orderId shopType orderStatus
    items {
      shopId shopName completeTime itemId modelId itemName itemPrice
      displayItemStatus actualAmount refundAmount qty imageUrl
      itemTotalCommission itemSellerCommission itemSellerCommissionRate
      itemShopeeCommissionCapped itemShopeeCommissionRate itemNotes
      globalCategoryLv1Name fraudStatus attributionType channelType campaignType
    }
  }`;

/* ------------------------------------------------------------------ */
/* Cliente da API Shopee                                               */
/* ------------------------------------------------------------------ */

// Assinatura: SHA256(AppId + Timestamp + Payload + Secret)
async function shopeeGraphQL(query, { appId, secret }) {
  const payload = JSON.stringify({ query });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = crypto
    .createHash('sha256')
    .update(`${appId}${timestamp}${payload}${secret}`)
    .digest('hex');

  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}`,
    },
    body: payload,
  });

  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Resposta inválida da Shopee (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  if (json.errors?.length) {
    const e = json.errors[0];
    const code = e.extensions?.code ? ` [${e.extensions.code}]` : '';
    throw new Error(`Erro da API Shopee${code}: ${e.extensions?.message || e.message}`);
  }
  return json.data;
}

// Busca todas as páginas do conversionReport usando scrollId
async function fetchConversions(startTs, endTs, creds) {
  const nodes = [];
  let scrollId = '';
  for (let page = 0; page < MAX_PAGES; page++) {
    const args = [
      `purchaseTimeStart: ${startTs}`,
      `purchaseTimeEnd: ${endTs}`,
      `limit: ${PAGE_LIMIT}`,
    ];
    if (scrollId) args.push(`scrollId: ${JSON.stringify(scrollId)}`);

    const query = `{ conversionReport(${args.join(', ')}) {
      nodes { ${NODE_FIELDS} }
      pageInfo { limit hasNextPage scrollId }
    } }`;

    const data = await shopeeGraphQL(query, creds);
    const report = data.conversionReport;
    nodes.push(...report.nodes);
    if (!report.pageInfo?.hasNextPage || !report.pageInfo.scrollId) break;
    scrollId = report.pageInfo.scrollId; // válido por ~30s, por isso buscamos em sequência
  }
  return nodes;
}

function loadDemoNodes(startTs, endTs) {
  const file = path.join(__dirname, 'response.json');
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  return json.data.conversionReport.nodes.filter(
    (n) => n.purchaseTime >= startTs && n.purchaseTime <= endTs
  );
}

/* ------------------------------------------------------------------ */
/* Agregação                                                           */
/* ------------------------------------------------------------------ */

const num = (v) => Number.parseFloat(v) || 0;
const round = (v) => Math.round(v * 100) / 100;
// Só entram nas somas os itens pendentes ou concluídos (não pagos e cancelados ficam de fora)
const COUNTED = new Set(['PENDING', 'COMPLETED']);

function buildReport(nodes) {
  const sales = [];
  const byStatus = {};
  const byDay = {};
  const byHub = {};
  const byUtm = {};

  for (const n of nodes) {
    // A taxa do MCN é aplicada sobre a comissão total; replicamos por item
    const total = num(n.totalCommission);
    const netRatio = total > 0 ? num(n.netCommission) / total : 1 - num(n.mcnManagementFeeRate) / 100;
    const hubName = n.linkedMcnName || '';
    const hubFeeRate = n.mcnManagementFeeRate || '0%';
    // utmContent = sub_id1-sub_id2-sub_id3-sub_id4-sub_id5
    // posições preservadas: subIds[0] = sub_id1 … subIds[4] = sub_id5 (vazios = '')
    const subIds = (n.utmContent || '').split('-').slice(0, 5);
    const utm = subIds.some(Boolean) ? n.utmContent : '';

    for (const o of n.orders || []) {
      for (const i of o.items || []) {
        const status = i.displayItemStatus || o.orderStatus;
        const amount = num(i.actualAmount);
        const commission = num(i.itemTotalCommission);
        const net = commission * netRatio;

        sales.push({
          conversionId: String(n.conversionId),
          orderId: o.orderId,
          purchaseTime: n.purchaseTime,
          clickTime: n.clickTime,
          completeTime: i.completeTime,
          status,
          fraudStatus: i.fraudStatus,
          itemId: i.itemId,
          itemName: i.itemName,
          imageUrl: i.imageUrl,
          shopName: i.shopName,
          category: i.globalCategoryLv1Name,
          qty: i.qty,
          itemPrice: num(i.itemPrice),
          amount,
          refundAmount: num(i.refundAmount),
          commission: round(commission),
          netCommission: round(net),
          commissionRate: i.itemShopeeCommissionRate,
          sellerCommissionRate: i.itemSellerCommissionRate,
          buyerType: n.buyerType,
          device: n.device,
          utmContent: utm,
          subIds,
          hubName,
          hubFeeRate,
          hubContractId: n.mcnContractId || null,
          hubFee: round(commission - net),
          channel: i.channelType,
          notes: i.itemNotes,
        });

        const s = (byStatus[status] ||= { items: 0, amount: 0, commission: 0, netCommission: 0 });
        s.items += 1;
        s.amount += amount;
        s.commission += commission;
        s.netCommission += net;

        if (COUNTED.has(status)) {
          const day = new Date((n.purchaseTime - 3 * 3600) * 1000).toISOString().slice(0, 10); // BRT
          const d = (byDay[day] ||= { amount: 0, commission: 0, netCommission: 0, items: 0 });
          d.amount += amount;
          d.commission += commission;
          d.netCommission += net;
          d.items += 1;

          if (hubName) {
            const h = (byHub[hubName] ||= { name: hubName, contractId: n.mcnContractId || null, feeRates: new Set(), items: 0, commission: 0, fee: 0 });
            h.feeRates.add(hubFeeRate);
            h.items += 1;
            h.commission += commission;
            h.fee += commission - net;
          }

          const u = (byUtm[utm || '(sem UTM)'] ||= { utm: utm || '(sem UTM)', subIds, items: 0, orders: new Set(), amount: 0, commission: 0, netCommission: 0 });
          u.items += 1;
          u.orders.add(o.orderId);
          u.amount += amount;
          u.commission += commission;
          u.netCommission += net;
        }
      }
    }
  }

  for (const s of Object.values(byStatus)) {
    s.amount = round(s.amount);
    s.commission = round(s.commission);
    s.netCommission = round(s.netCommission);
  }
  for (const d of Object.values(byDay)) {
    d.amount = round(d.amount);
    d.commission = round(d.commission);
    d.netCommission = round(d.netCommission);
  }

  const valid = sales.filter((s) => COUNTED.has(s.status));
  const sum = (arr, k) => round(arr.reduce((a, s) => a + s[k], 0));
  const toReceive = valid.filter((s) => s.status === 'PENDING');
  const completed = valid.filter((s) => s.status === 'COMPLETED');

  sales.sort((a, b) => b.purchaseTime - a.purchaseTime);

  return {
    summary: {
      conversions: nodes.length,
      orders: new Set(valid.map((s) => s.orderId)).size,
      allOrders: new Set(sales.map((s) => s.orderId)).size,
      items: sales.length,
      validItems: valid.length,
      cancelledItems: sales.filter((s) => s.status === 'CANCELLED').length,
      unpaidItems: sales.filter((s) => s.status === 'UNPAID').length,
      totalSales: sum(valid, 'amount'),
      grossCommission: sum(valid, 'commission'),
      netCommission: sum(valid, 'netCommission'),
      netToReceive: sum(toReceive, 'netCommission'),
      netCompleted: sum(completed, 'netCommission'),
      // Quanto seria sem o hub (comissão bruta) e quanto o hub retém
      grossToReceive: sum(toReceive, 'commission'),
      grossCompleted: sum(completed, 'commission'),
      hubFee: sum(valid, 'hubFee'),
      hubFeeToReceive: sum(toReceive, 'hubFee'),
      convertedClicks: nodes.length, // cada conversão nasce de um clique rastreado
    },
    byStatus,
    hubs: Object.values(byHub)
      .map((h) => ({ ...h, feeRates: [...h.feeRates], commission: round(h.commission), fee: round(h.fee) }))
      .sort((a, b) => b.fee - a.fee),
    byUtm: Object.values(byUtm)
      .map((u) => ({ ...u, orders: u.orders.size, amount: round(u.amount), commission: round(u.commission), netCommission: round(u.netCommission) }))
      .sort((a, b) => b.netCommission - a.netCommission),
    byDay: Object.entries(byDay)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, v]) => ({ date, ...v })),
    sales,
  };
}

/* ------------------------------------------------------------------ */
/* HTTP                                                                */
/* ------------------------------------------------------------------ */

const app = express();
app.use(express.static(path.join(__dirname, 'public')));

const cache = new Map();

// Converte "YYYY-MM-DD" (horário de Brasília) em timestamp unix
function toTs(dateStr, endOfDay) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return null;
  const t = Date.parse(`${dateStr}T${endOfDay ? '23:59:59' : '00:00:00'}-03:00`);
  return Number.isNaN(t) ? null : Math.floor(t / 1000);
}

app.get('/api/report', async (req, res) => {
  const startTs = toTs(req.query.start, false);
  const endTs = toTs(req.query.end, true);
  if (startTs == null || endTs == null || startTs > endTs) {
    return res.status(400).json({ error: 'Período inválido. Use start=YYYY-MM-DD&end=YYYY-MM-DD.' });
  }

  const appId = String(req.get('x-shopee-app-id') || '').trim();
  const secret = String(req.get('x-shopee-secret') || '').trim();
  const demo = !appId || !secret;
  const credKey = demo ? 'demo' : crypto.createHash('sha256').update(`${appId}:${secret}`).digest('hex');

  const key = `${credKey}-${startTs}-${endTs}`;
  const hit = cache.get(key);
  if (hit && req.query.refresh !== '1' && Date.now() - hit.at < CACHE_TTL_MS) {
    return res.json({ ...hit.data, cached: true });
  }

  try {
    const nodes = demo ? loadDemoNodes(startTs, endTs) : await fetchConversions(startTs, endTs, { appId, secret });
    const data = { demo, generatedAt: new Date().toISOString(), ...buildReport(nodes) };
    cache.set(key, { at: Date.now(), data });
    res.json(data);
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Painel Shopee Afiliados em http://localhost:${PORT}`);
});
