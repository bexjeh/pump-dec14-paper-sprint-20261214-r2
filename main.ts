// Breadth dip pyramid with a small momentum sleeve.
// Paper replay bot: hello, then one reply of orders per batch of slot events.
// Measured on the dev window: enter a young coin's dip once it bounces 5%
// off the low since its peak with buy flow behind it, pyramid toward a
// 9.5 SOL target while the marked gain is no worse than -10%, take profit
// at +22%, stop at -8%, and recycle stalled capital into the next dip.
// A capped sleeve (at most three filled entries) buys crowded near-peak
// coins with the same exits and adds. Every order stays under the harness
// per-order cap of 100 bps of real reserves, exits included.
const DIP_MIN_REAL = 13;
const DIP_BOUNCE = 1.05;
const DIP_LOW_MAX_OF_PEAK = 0.8;
const DIP_CUR_MAX_OF_PEAK = 0.82;
const DIP_CUR_MIN_OF_PEAK = 0.22;
const TARGET_SOL = 9.5;
const ADD_MIN_GAIN = -0.1;
const TAKE_PROFIT = 0.22;
const STOP_LOSS = -0.08;
const STALL_SLOTS = 700;
const STALL_MAX_GAIN = 0.03;
const STALL_MAX_PEAK_GAIN = 0.1;
const MAX_HOLD_SLOTS = 6000;
const COOLDOWN_SLOTS = 600;
const ADD_SPACING_SLOTS = 0;
const MAX_ENTRIES_PER_MINT = 3;
const SLEEVE_MAX_FILLED = 3;
const ORDER_CAP_FRACTION = 0.99;
const FEE_HAIRCUT = 0.9875;
const LAMPORTS = 1e9;

type Trade = { user: string; buy: boolean; sol: number; slot: number };
type Coin = {
  peak: number;
  low: number;
  price: number;
  realQuote: number;
  virtQuote: number;
  virtToken: number;
  firstSlot: number;
  lastSlot: number;
  complete: boolean;
  trades: Trade[];
  entries: number;
  cooldownUntil: number;
  sleeve: boolean;
  peakSlot: number;
  lowSlot: number;
};
type Held = {
  tokens: number;
  cost: number;
  sinceSlot: number;
  peakGain: number;
  sleeve: boolean;
  lastBuySlot: number;
  exiting: boolean;
  harvested: boolean;
};

const coins = new Map<string, Coin>();
const held = new Map<string, Held>();
const pendingBuy = new Map<string, number>();
const pendingSell = new Map<string, number>();
let cashSol = 10;
let sleeveFilled = 0;
let clientSeq = 0;
let lastSlot = 0;
const deadMints = new Set<string>();

function coinOf(mint: string, slot: number): Coin {
  let c = coins.get(mint);
  if (!c) {
    c = {
      peak: 0, low: 0, price: 0, realQuote: 0, virtQuote: 0, virtToken: 0,
      firstSlot: slot, lastSlot: slot, complete: false, trades: [],
      entries: 0, cooldownUntil: 0, sleeve: false, peakSlot: slot, lowSlot: slot,
    };
    coins.set(mint, c);
  }
  return c;
}

function notePrice(c: Coin, price: number, slot: number): void {
  if (!(price > 0)) return;
  c.price = price;
  if (price > c.peak) {
    c.peak = price;
    c.low = price;
    c.peakSlot = slot;
    c.lowSlot = slot;
  } else if (c.low === 0 || price < c.low) {
    c.low = price;
    c.lowSlot = slot;
  }
}

function liquidationOutSol(mint: string): number {
  const h = held.get(mint);
  const c = coins.get(mint);
  if (!h || !c) return 0;
  const markOut = h.tokens * c.price;
  return Math.min(c.realQuote, markOut) * FEE_HAIRCUT;
}

function liquidationGain(mint: string): number {
  const h = held.get(mint);
  if (!h || h.cost <= 0) return 0;
  return liquidationOutSol(mint) / h.cost - 1;
}

function orderCapSol(c: Coin): number {
  // Harness cap is 100 bps of real reserves; stay just under it.
  return ORDER_CAP_FRACTION * 0.01 * c.realQuote;
}

type Order = Record<string, unknown>;

function buyOrder(mint: string, sol: number): Order {
  clientSeq += 1;
  return {
    side: "buy",
    client_id: `b${clientSeq}`,
    mint,
    quote_lamports: String(Math.max(1, Math.floor(sol * LAMPORTS))),
    max_slippage_bps: 10000,
  };
}

function sellOrder(mint: string, tokens: number): Order {
  clientSeq += 1;
  return {
    side: "sell",
    client_id: `s${clientSeq}`,
    mint,
    token_amount: String(Math.max(1, Math.floor(tokens))),
    max_slippage_bps: 10000,
  };
}

function sleeveScore(c: Coin, slot: number): number {
  if (c.realQuote < DIP_MIN_REAL) return -1;
  if (slot - c.firstSlot < 50) return -1;
  if (!(c.peak > 0) || c.price < 0.85 * c.peak) return -1;
  const last12 = c.trades.slice(-12);
  const buyers = new Set<string>();
  for (const t of last12) if (t.buy) buyers.add(t.user);
  if (buyers.size < 8) return -1;
  const last6 = c.trades.slice(-6);
  let buys = 0;
  let net = 0;
  for (const t of last6) {
    if (t.buy) buys += 1;
    net += t.buy ? t.sol : -t.sol;
  }
  if (buys < 4 || net <= 0) return -1;
  const last = c.trades[c.trades.length - 1];
  if (!last || !last.buy) return -1;
  return buyers.size * 10 + net;
}

function dipScore(
  c: Coin,
  slot: number,
  lowMax: number = DIP_LOW_MAX_OF_PEAK,
  curMax: number = DIP_CUR_MAX_OF_PEAK,
  ageMax: number = 4000,
): number {
  if (c.realQuote < DIP_MIN_REAL) return -1;
  if (!(c.peak > 0) || !(c.low > 0)) return -1;
  if (c.low > lowMax * c.peak) return -1;
  if (c.price < DIP_BOUNCE * c.low) return -1;
  if (c.price > 1.2 * c.low) return -1;
  if (c.price > curMax * c.peak) return -1;
  if (c.price < DIP_CUR_MIN_OF_PEAK * c.peak) return -1;
  if (slot - c.peakSlot > 3000) return -1;
  if (slot - c.lowSlot > 1000) return -1;
  if (slot - c.firstSlot >= ageMax) return -1;
  let netFlow = 0;
  let buyCount = 0;
  let sellCount = 0;
  const buyers = new Set<string>();
  for (const t of c.trades) {
    if (slot - t.slot > 180) continue;
    netFlow += t.buy ? t.sol : -t.sol;
    if (t.buy) {
      buyCount += 1;
      buyers.add(t.user);
    } else sellCount += 1;
  }
  if (netFlow < 0.3) return -1;
  if (buyers.size < 4) return -1;
  if (buyCount < 1.4 * Math.max(1, sellCount)) return -1;
  return c.realQuote * (1 - c.price / c.peak);
}

function decide(slot: number, touched: Set<string>): Order[] {
  const orders: Order[] = [];
  // Exits first: take profit, stop, stall recycler, max hold.
  for (const [mint, h] of held) {
    if (deadMints.has(mint)) continue;
    if (pendingSell.has(mint)) continue;
    const gain = liquidationGain(mint);
    if (gain > h.peakGain) h.peakGain = gain;
    const age = slot - h.sinceSlot;
    const stalled =
      age > STALL_SLOTS && gain < STALL_MAX_GAIN && h.peakGain < STALL_MAX_PEAK_GAIN;
    if (gain >= TAKE_PROFIT || gain <= STOP_LOSS || stalled || age > MAX_HOLD_SLOTS) {
      h.exiting = true;
    }
    if (h.exiting) {
      // The per-order cap binds sells too: chunk the exit under 1% of real
      // reserves, several orders per batch, until the position is flat.
      const c = coins.get(mint);
      const out = liquidationOutSol(mint);
      const cap = c ? orderCapSol(c) : 0;
      const fraction = out > 0 && cap > 0 ? Math.min(1, cap / out) : 1;
      let remaining = Math.floor(h.tokens);
      const chunkTokens = Math.max(1, Math.floor(h.tokens * fraction));
      while (remaining > 0 && orders.length < 16) {
        const chunk = Math.min(remaining, chunkTokens);
        orders.push(sellOrder(mint, chunk));
        remaining -= chunk;
      }
      pendingSell.set(mint, slot);
      if (c) c.cooldownUntil = slot + COOLDOWN_SLOTS;
    }
  }
  // Pyramid adds toward the target while the dip is still alive.
  let cashLeft = cashSol;
  let equity = cashSol;
  for (const mint of held.keys()) equity += liquidationOutSol(mint);
  const targetSol = Math.min(20, Math.max(TARGET_SOL, 0.4 * equity));
  const heldByGain = [...held.entries()].sort(
    (a, b) => liquidationGain(b[0]) - liquidationGain(a[0]),
  );
  for (const [mint, h] of heldByGain) {
    if (orders.length >= 16) break;
    if (deadMints.has(mint)) continue;
    if (pendingBuy.has(mint) || pendingSell.has(mint) || h.exiting) continue;
    const c = coins.get(mint);
    if (!c || c.complete) continue;
    if (h.cost >= targetSol) continue;
    if (slot - h.lastBuySlot < ADD_SPACING_SLOTS) continue;
    if (liquidationGain(mint) < ADD_MIN_GAIN) continue;
    const size = Math.min(orderCapSol(c), targetSol - h.cost, cashLeft);
    if (size < 0.01) continue;
    orders.push(buyOrder(mint, size));
    pendingBuy.set(mint, slot);
    h.lastBuySlot = slot;
    cashLeft -= size;
  }
  // Fresh entries from coins that traded in this batch.
  const openCount =
    [...held.keys()].filter((m) => !deadMints.has(m)).length +
    [...pendingBuy.keys()].filter((m) => !held.has(m)).length -
    [...pendingSell.keys()].filter((m) => held.has(m)).length;
  let slotsFree = 5 - openCount;
  if (slotsFree > 0 && cashLeft > 0.05 && orders.length < 16) {
    const dips: Array<[number, string]> = [];
    const sleeves: Array<[number, string]> = [];
    for (const mint of touched) {
      if (held.has(mint) || pendingBuy.has(mint)) continue;
      const c = coins.get(mint);
      if (!c || c.complete) continue;
      if (slot < c.cooldownUntil) continue;
      if (c.entries >= MAX_ENTRIES_PER_MINT) continue;
      const d = dipScore(c, slot);
      if (d >= 0) dips.push([d, mint]);
      else if (sleeveFilled < SLEEVE_MAX_FILLED) {
        const s = sleeveScore(c, slot);
        if (s >= 0) sleeves.push([s, mint]);
      }
    }
    dips.sort((a, b) => b[0] - a[0]);
    sleeves.sort((a, b) => b[0] - a[0]);
    for (const [, mint] of dips) {
      if (slotsFree <= 0 || orders.length >= 16) break;
      const c = coins.get(mint) as Coin;
      const size = Math.min(orderCapSol(c), cashLeft);
      if (size < 0.01) continue;
      orders.push(buyOrder(mint, size));
      pendingBuy.set(mint, slot);
      c.sleeve = false;
      cashLeft -= size;
      slotsFree -= 1;
    }
    for (const [, mint] of sleeves) {
      if (slotsFree <= 0 || orders.length >= 16) break;
      if (sleeveFilled >= SLEEVE_MAX_FILLED) break;
      const c = coins.get(mint) as Coin;
      const size = Math.min(orderCapSol(c), cashLeft);
      if (size < 0.01) continue;
      orders.push(buyOrder(mint, size));
      pendingBuy.set(mint, slot);
      c.sleeve = true;
      cashLeft -= size;
      slotsFree -= 1;
    }
  }
  return orders.slice(0, 16);
}

function handleBatch(msg: Record<string, any>): void {
  const slot = Number(msg.slot ?? lastSlot);
  lastSlot = slot;
  const touched = new Set<string>();
  for (const ev of msg.events ?? []) {
    if (ev.event === "TradeEvent") {
      const c = coinOf(ev.mint, slot);
      c.lastSlot = slot;
      c.virtQuote = Number(ev.virtual_sol_reserves) / LAMPORTS;
      c.virtToken = Number(ev.virtual_token_reserves);
      c.realQuote = Number(ev.real_sol_reserves) / LAMPORTS;
      if (c.virtToken > 0) notePrice(c, c.virtQuote / c.virtToken, slot);
      c.trades.push({
        user: String(ev.user),
        buy: Boolean(ev.is_buy),
        sol: Number(ev.sol_amount) / LAMPORTS,
        slot,
      });
      if (c.trades.length > 256) c.trades.splice(0, c.trades.length - 256);
      touched.add(ev.mint);
    } else if (ev.event === "CreateEvent") {
      const c = coinOf(ev.mint, slot);
      c.firstSlot = slot;
      c.virtQuote = Number(ev.virtual_sol_reserves) / LAMPORTS;
      c.virtToken = Number(ev.virtual_token_reserves);
      if (c.virtToken > 0) notePrice(c, c.virtQuote / c.virtToken, slot);
    } else if (ev.event === "CompleteEvent") {
      coinOf(ev.mint, slot).complete = true;
    }
  }
  for (const mark of msg.marks ?? []) {
    const c = coinOf(mark.mint, slot);
    c.virtQuote = Number(mark.virtual_quote_reserves) / LAMPORTS;
    c.virtToken = Number(mark.virtual_token_reserves);
    c.realQuote = Number(mark.real_quote_reserves) / LAMPORTS;
    if (c.virtToken > 0) notePrice(c, c.virtQuote / c.virtToken, slot);
  }
  for (const fill of msg.fills ?? []) {
    if (fill.side === "buy") {
      const wasPending = pendingBuy.delete(fill.mint);
      if (fill.status === "filled" && wasPending && !held.has(fill.mint)) {
        const c = coins.get(fill.mint);
        if (c) {
          c.entries += 1;
          if (c.sleeve) sleeveFilled += 1;
        }
      }
    } else {
      pendingSell.delete(fill.mint);
    }
  }
  // Pending orders that never report back expire so the bot cannot wedge.
  for (const [mint, at] of pendingBuy) if (slot - at > 12) pendingBuy.delete(mint);
  for (const [mint, at] of pendingSell) if (slot - at > 12) pendingSell.delete(mint);
  const account = msg.account ?? {};
  cashSol = Number(account.cash_lamports ?? cashSol * LAMPORTS) / LAMPORTS;
  const seen = new Set<string>();
  for (const pos of account.positions ?? []) {
    seen.add(pos.mint);
    const prev = held.get(pos.mint);
    held.set(pos.mint, {
      tokens: Number(pos.token_amount),
      cost: Number(pos.cost_lamports) / LAMPORTS,
      sinceSlot: prev ? prev.sinceSlot : slot,
      peakGain: prev ? prev.peakGain : 0,
      sleeve: prev ? prev.sleeve : Boolean(coins.get(pos.mint)?.sleeve),
      lastBuySlot: prev ? prev.lastBuySlot : slot,
      exiting: prev ? prev.exiting : false,
      harvested: prev ? prev.harvested : false,
    });
  }
  for (const mint of [...held.keys()]) if (!seen.has(mint)) held.delete(mint);
  const orders = decide(slot, touched);
  process.stdout.write(
    JSON.stringify({ type: "reply", seq: msg.seq, orders }) + "\n",
  );
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  buffer += chunk;
  let idx = buffer.indexOf("\n");
  while (idx >= 0) {
    const line = buffer.slice(0, idx);
    buffer = buffer.slice(idx + 1);
    idx = buffer.indexOf("\n");
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.type === "batch") handleBatch(msg);
    else if (msg.type === "hello") {
      cashSol = Number(msg.capital?.lamports ?? 10 * LAMPORTS) / LAMPORTS;
    }
  }
});
