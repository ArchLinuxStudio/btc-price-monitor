import test from "node:test";
import assert from "node:assert/strict";
import { parseOkxSpotCatalog, parseOkxSwapCatalog, mergeOkxCatalog, DEFAULT_PRODUCTS, saveWatchlist, loadWatchlist, refreshProductsFromCatalog, getOkxSymbol, searchProducts, applyBackupSourceMappings } from "./reference/watchlist.js";
import { parseOkxMessage, parseOkxRestTicker, parseOkxUtcOpen, PriceFeed, createExactPriceSocket, selectQuote } from "./reference/price-feed.js";
import { createChartSelection, parseChartSelection, serializeChartSelection } from "../src/chart-selection.js";
import { fetchCandleHistoryPage, fetchRecentCandleHistory, createCandleHistoryLoader, CandleHistoryError } from "./reference/candle-history.js";
import { ChartCurrentPrice } from "./reference/chart-current-price.js";

const DAY = Date.UTC(2026, 10, 17), NOW = DAY + 3600000;
const spotRow = {instId:"BTC-USDT", instType:"SPOT", instCategory:"1", state:"live", ruleType:"normal", baseCcy:"BTC", quoteCcy:"USDT"};
const swapRow = (ticker: string, category: string) => ({instId:`${ticker}-USDT-SWAP`, instType:"SWAP", instCategory:category, state:"live", ruleType:"normal", ctType:"linear", settleCcy:"USDT", instFamily:`${ticker}-USDT`, uly:`${ticker}-USDT`});
const envelope = (data: unknown[]) => ({code:"0",data});
const spot = parseOkxSpotCatalog(envelope([spotRow]))[0];
const swaps = parseOkxSwapCatalog(envelope([swapRow("BTC","1"),swapRow("AAPL","3"),swapRow("XAU","4"),swapRow("EURUSD","5"),swapRow("US10Y","6")]));
const candle = (time = DAY, price = "100") => [String(time),price,"120","90","110","1","100","100","0"];
const ticker = (instId = "BTC-USDT", time = NOW) => ({instId,last:"110",ts:String(time),open24h:"999",sodUtc0:"100"});
const response = (payload: unknown) => ({ok:true,status:200,json:async()=>payload});
const settle = () => new Promise<void>(resolve => setImmediate(resolve));
const socketPayload = (payload: unknown) => JSON.stringify(payload);

class Socket {
  static all: Socket[] = [];
  readyState = 0; sent: string[] = [];
  listeners: Record<string, Array<(event:{data?:unknown})=>void>> = {};
  readonly url: string;
  constructor(url:string) { this.url = url; Socket.all.push(this); }
  addEventListener(type:string, listener:(event:{data?:unknown})=>void) { (this.listeners[type] ??= []).push(listener); }
  send(value:string) { this.sent.push(value); }
  emit(type:string,data?:unknown) { for (const listener of this.listeners[type] ?? []) listener({data}); }
  open() { this.readyState=1; this.emit("open"); }
  close() { this.readyState=3; this.emit("close"); }
}

test("OKX directories keep crypto spot and TradFi/crypto swaps distinct and reject unapproved markets", () => {
  assert.equal(spot.id,"BTC-USDT"); assert.equal(spot.symbol,"BTC/USDT");
  assert.deepEqual(new Set(swaps.map(p=>p.assetClass)), new Set(["crypto","equity","commodity","forex","bond"]));
  assert.equal(swaps.find(p=>p.assetClass==="crypto")?.id,"BTC-USDT-CRYPTO-PERP");
  assert.equal(swaps.find(p=>p.assetClass==="equity")?.id,"AAPL-USDT-PERP");
  for (const patch of [{instCategory:"3"},{quoteCcy:"USDC"},{instId:"BTC-USD"},{state:"preopen"},{ruleType:"pre_market"},{baseCcy:"ETH"}]) {
    assert.deepEqual(parseOkxSpotCatalog(envelope([{...spotRow,...patch}])),[]);
  }
  for (const patch of [{instCategory:""},{instType:"FUTURES"},{settleCcy:"USD"},{ctType:"inverse"},{instFamily:"OTHER-USDT"}]) {
    assert.deepEqual(parseOkxSwapCatalog(envelope([{...swapRow("BTC","1"),...patch}])),[]);
  }
  assert.deepEqual(parseOkxSwapCatalog({code:"50011",data:[swapRow("BTC","1")]}),[]);
  const catalog = mergeOkxCatalog(DEFAULT_PRODUCTS, [spot,...swaps]);
  assert.equal(searchProducts(catalog,"BTC").length,3);
  assert.equal(applyBackupSourceMappings([spot], {bitstamp:new Map([["BTC","btcusd"]]),bitfinex:null})[0].bitstampSymbol,null);
});

test("OKX persistence, source failures and confirmed delisting retain identity and order", () => {
  const values = new Map<string,string>();
  const storage = {getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  const saved = saveWatchlist([...DEFAULT_PRODUCTS,spot,...swaps],storage);
  assert.deepEqual(loadWatchlist(storage), saved);
  const availability = {coinbase:false,bybit:false,gate:false,okxSpot:false,okxSwap:false};
  assert.deepEqual(refreshProductsFromCatalog(saved,{products:[],availability}),saved);
  const delisted = refreshProductsFromCatalog(saved,{products:[],availability:{...availability,okxSpot:true,okxSwap:true}});
  assert.equal(delisted[2].okxSymbol,null);
  assert.deepEqual(saveWatchlist(delisted,storage).map(p=>p.id),saved.map(p=>p.id));
  assert.equal(getOkxSymbol({...spot,okxSymbol:"ETH-USDT"}),null);
  const feed = new PriceFeed({products:[delisted[2]],WebSocketImpl:Socket,fetchImpl:null});
  assert.equal(feed.products.length,1); assert.equal(feed.connections.length,0);
});

test("OKX and merged Bybit aliases round-trip through strict chart selection", async () => {
  for (const product of [spot,...swaps]) {
    assert.deepEqual(parseChartSelection(serializeChartSelection(createChartSelection(product,"okx")))?.product,product);
    assert.throws(()=>createChartSelection({...product,okxSymbol:"WRONG-USDT-SWAP"},"okx"));
  }
  const amd = {...swaps.find(p=>p.assetClass==="equity")!,id:"AMD-USDT-PERP",symbol:"AMD.P",okxSymbol:"AMD-USDT-SWAP",bybitSymbol:"AMDSTOCKUSDT",gateSymbol:"AMD_USDT"};
  assert.equal(parseChartSelection(serializeChartSelection(createChartSelection(amd,"gate")))?.product.bybitSymbol,"AMDSTOCKUSDT");
  const selection = parseChartSelection(serializeChartSelection(createChartSelection(amd,"bybit")))!;
  await fetchCandleHistoryPage({...selection,interval:"1d",now:()=>NOW,fetchImpl:async url=>{
    assert.equal(new URL(url).searchParams.get("symbol"),"AMDSTOCKUSDT");
    return response({retCode:0,result:{symbol:"AMDSTOCKUSDT",category:"linear",list:[]}});
  }});
  assert.throws(()=>createChartSelection({...spot,assetClass:"equity"},"okx"));
  assert.throws(()=>createChartSelection({...DEFAULT_PRODUCTS[0],okxSymbol:"BTC-USDT"},"okx"));
});

test("OKX parser validates exact subscription, event time, ACK, errors and raw pong", () => {
  const mapping = new Map([[spot.okxSymbol!,spot.id]]);
  const arg = {channel:"tickers",instId:spot.okxSymbol};
  const quotes = parseOkxMessage(socketPayload({arg,data:[ticker()]}),NOW,mapping);
  assert.equal(quotes.length,1); assert.equal(quotes[0].kind,undefined);
  assert.deepEqual(parseOkxMessage(socketPayload({arg,data:[ticker("ETH-USDT")]}),NOW,mapping),[]);
  assert.deepEqual(parseOkxMessage(socketPayload({arg,data:[{...ticker(),ts:"bad"}]}),NOW,mapping),[]);
  assert.equal(parseOkxMessage(socketPayload({event:"subscribe",arg}),NOW,mapping)[0].kind,"subscriptionAck");
  assert.equal(parseOkxMessage(socketPayload({event:"error",code:"60012"}),NOW,mapping)[0].kind,"subscriptionError");
  assert.deepEqual(parseOkxMessage("pong",NOW,mapping),[]);
  assert.equal(parseOkxRestTicker(spot.id,envelope([ticker("ETH-USDT")]),NOW,spot.okxSymbol!),null);
  assert.equal(parseOkxUtcOpen(envelope([candle(DAY-86400000)]),DAY),null);
  assert.equal(parseOkxUtcOpen(envelope([candle()]),DAY),100);
});

test("OKX feed uses its exact ticker and UTC day candle, rollover clears prior open", async () => {
  let now=NOW; const urls:string[]=[];
  const feed = new PriceFeed({products:[spot],WebSocketImpl:Socket,now:()=>now,fetchImpl:async url=>{
    urls.push(url); return response(url.includes('/ticker?') ? envelope([ticker()]) : envelope([candle()]));
  }});
  try {
    feed.start(); await settle(); await settle();
    assert.equal(feed.getState().prices[spot.id]?.price,110);
    assert.ok(Math.abs(feed.getState().prices[spot.id]!.changeUtc! - 10)<1e-8);
    assert.ok(urls.every(url=>url.startsWith('https://www.okx.com/')));
    assert.ok(urls.some(url=>url.includes('instId=BTC-USDT&bar=1Dutc')));
    now=DAY+86400000+1000;
    assert.equal(feed.getState().prices[spot.id]?.changeUtc,null);
  } finally { feed.stop(); }
});

test("OKX socket sends text ping, confirms subscription and restores all products without connection bursts", context => {
  context.mock.timers.enable({apis:["setTimeout","setInterval"]});
  const products = Array.from({length:205},(_,i)=>({...spot,id:`T${i}-USDT`,symbol:`T${i}/USDT`,okxSymbol:`T${i}-USDT`}));
  const feed = new PriceFeed({products,WebSocketImpl:Socket,fetchImpl:null,now:()=>NOW});
  try {
    assert.equal(feed.connections.length,1); feed.start(); const socket=Socket.all.at(-1)!; socket.open();
    assert.equal(socket.url,'wss://ws.okx.com/ws/v5/public');
    assert.equal(socket.sent.length,3);
    for (const product of products) socket.emit('message',JSON.stringify({event:'subscribe',arg:{channel:'tickers',instId:product.okxSymbol}}));
    context.mock.timers.tick(5000); assert.equal(socket.sent.at(-1),'ping');
    context.mock.timers.tick(5000); assert.equal(socket.readyState,1);
  } finally { feed.stop(); }
  assert.throws(()=>createExactPriceSocket({product:spot,marketSource:'coinbase',WebSocketImpl:Socket,onQuotes:()=>{}}));
});

test("OKX missing ACK and server rejection close sockets for reconnect", context => {
  context.mock.timers.enable({apis:["setTimeout","setInterval"]});
  for (const reject of [false,true]) {
    const connection=createExactPriceSocket({product:spot,marketSource:'okx',WebSocketImpl:Socket,onQuotes:()=>{},now:()=>NOW});
    try {
      connection.start(); const socket=Socket.all.at(-1)!;socket.open();
      if (reject) socket.emit('message',JSON.stringify({event:'error',code:'60012'}));
      else context.mock.timers.tick(10000);
      assert.equal(socket.readyState,3);
    } finally { connection.stop(); }
  }
});

test("OKX history uses UTC bars, exclusive older cursors and distinct recent endpoint", async () => {
  for (const [interval,bar] of [['1m','1m'],['5m','5m'],['15m','15m'],['1h','1H'],['1d','1Dutc']] as const) {
    const urls:string[]=[]; const fetchImpl = async (url:string)=>{urls.push(url);return response(envelope([candle(DAY)]));};
    const options={product:spot,marketSource:'okx' as const,interval,now:()=>NOW,fetchImpl};
    const page=await fetchCandleHistoryPage(options);
    assert.equal(page.candles[0].open,100); assert.equal(page.nextBefore,DAY);
    assert.equal(page.candles[0].volume, 1);
    assert.equal(new URL(urls[0]).searchParams.get('bar'),bar);
    await fetchCandleHistoryPage({...options,before:DAY,fetchImpl:async url=>{urls.push(url);return response(envelope([]));}});
    assert.equal(new URL(urls[1]).searchParams.get('after'),String(DAY));
    await fetchRecentCandleHistory(options); assert.ok(urls[2].includes('/market/candles?'));
    assert.ok(urls.every(url=>!url.includes('adjust=')));
  }
  const options={product:swaps[0],marketSource:'okx' as const,interval:'1d' as const,now:()=>NOW};
  const loader=createCandleHistoryLoader({...options,fetchImpl:async()=>response(envelope([]))});
  assert.equal((await loader()).historyComplete,true);
  for (const payload of [envelope([candle(),['broken']]),{code:'50011',data:[]}]) {
    await assert.rejects(fetchRecentCandleHistory({...options,fetchImpl:async()=>response(payload)}),CandleHistoryError);
  }
});

test("OKX chart current-price fallback stays on the selected exact product", async () => {
  const urls:string[]=[];
  const prices=new ChartCurrentPrice({product:spot,marketSource:'okx',WebSocketImpl:Socket,now:()=>NOW,onChange:()=>{},
    fetchImpl:async url=>{urls.push(url);return response(envelope([ticker()]));}});
  try { prices.start();await settle();assert.equal(prices.state.quote?.marketSource,'okx');assert.equal(prices.state.quote?.price,110);assert.deepEqual(urls,['https://www.okx.com/api/v5/market/ticker?instId=BTC-USDT']); }
  finally { prices.stop(); }
  const ws=parseOkxMessage(socketPayload({arg:{channel:'tickers',instId:'BTC-USDT'},data:[ticker()]}),NOW,new Map([['BTC-USDT',spot.id]]))[0];
  const rest=parseOkxRestTicker(spot.id,envelope([ticker()]),NOW+1,'BTC-USDT');
  assert.ok(ws && ws.kind===undefined && rest);
  assert.equal(selectQuote({okx:ws,okxRest:rest},NOW+1)?.source,'okx');
});
